"""Durable project-scoped analysis, snapshot validation and notification APIs."""
from datetime import datetime, timedelta, timezone
import json
import re
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from .database import session
from .models import AnalysisJob, Notification, Project, Record, Tracking, WorkerState, WORKSPACE_ID
from .services import begin_write, fingerprint, get_owned, now, view

router = APIRouter()
EVIDENCE_FIELDS = ("title", "plain_text", "conditions", "results", "thoughts", "next_steps")


def later(seconds):
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).isoformat()


def invalidate_project(db, project_id, cancel_pending=True):
    if not project_id:
        return
    db.execute(update(Notification).where(Notification.project_id == project_id, Notification.validity == "valid")
               .values(validity="stale"))
    statuses = ["queued", "running", "succeeded"] if cancel_pending else ["succeeded"]
    db.execute(update(AnalysisJob).where(AnalysisJob.project_id == project_id,
               AnalysisJob.status.in_(statuses))
               .values(status="stale", updated_at=now()))


def enqueue(db, row):
    if row.status != "submitted" or not row.project_id:
        return None
    tracking = db.get(Tracking, row.project_id)
    if not tracking or not tracking.enabled:
        return None
    previous = db.scalar(select(AnalysisJob).where(AnalysisJob.record_id == row.id,
                         AnalysisJob.record_version == row.version, AnalysisJob.tracking_version == tracking.version,
                         AnalysisJob.flow_version == 1))
    if previous:
        return previous
    stamp = now()
    job = AnalysisJob(id=str(uuid4()), workspace_id=WORKSPACE_ID, project_id=row.project_id, record_id=row.id,
                      record_version=row.version, tracking_version=tracking.version, flow_version=1,
                      status="queued", attempts=0, token="", lease_until="", available_at=stamp,
                      scope_hash="", inputs={}, result={}, error="", created_at=stamp, updated_at=stamp)
    db.add(job)
    return job


def scope_hash(db, project_id):
    project = db.get(Project, project_id)
    tracking = db.get(Tracking, project_id)
    records = list(db.execute(select(Record.id, Record.version).where(Record.project_id == project_id,
                           Record.workspace_id == WORKSPACE_ID, Record.status == "submitted").order_by(Record.id)))
    return fingerprint("research-scope", {"project": project.version, "tracking": tracking.version,
                       "enabled": tracking.enabled, "records": [list(row) for row in records]})


def current_job(db, job):
    tracking = db.get(Tracking, job.project_id)
    record = db.get(Record, job.record_id)
    return bool(tracking and tracking.enabled and tracking.version == job.tracking_version and record
                and record.project_id == job.project_id and record.version == job.record_version and record.status == "submitted")


def terms(text):
    words = set(re.findall(r"[A-Za-z]+[-_]?\d+[A-Za-z0-9_-]*", text.lower()))
    for block in re.findall(r"[\u4e00-\u9fff]{2,}", text):
        words.update(block[index:index + 2] for index in range(len(block) - 1))
    return words


def build_inputs(db, job):
    project = db.get(Project, job.project_id)
    tracking = db.get(Tracking, job.project_id)
    current = db.get(Record, job.record_id)
    records = list(db.scalars(select(Record).where(Record.project_id == job.project_id,
                   Record.workspace_id == WORKSPACE_ID, Record.status == "submitted", Record.id != current.id)
                   .order_by(Record.updated_at.desc(), Record.id)))
    target_terms = terms(" ".join(str(getattr(current, field)) for field in EVIDENCE_FIELDS))
    def score(row):
        text = " ".join(str(getattr(row, field)) for field in EVIDENCE_FIELDS)
        shared = terms(text) & target_terms
        return sum(10 if re.search(r"[a-z]\d|[a-z]-\d", term) else 1 for term in shared)
    records.sort(key=score, reverse=True)
    snapshots = []
    model_records = []
    remaining = 48000
    for row in [current, *records]:
        if len(snapshots) >= 8 or remaining < 1500:
            break
        alias = "R" + str(len(snapshots) + 1)
        full = view(row)
        full["source_id"] = alias
        snapshots.append(full)
        entry = {"source_id": alias, "title": row.title, "experiment_date": row.experiment_date,
                 "version": row.version, "current": row.id == current.id}
        for field in EVIDENCE_FIELDS[1:]:
            limit = min(12000 if row.id == current.id else 4000, remaining // 2)
            text = getattr(row, field)
            entry[field] = text[:limit]
            remaining -= len(entry[field])
        model_records.append(entry)
    return {"project": {"id": project.id, "name": project.name, "goal": project.goal, "criteria": project.criteria,
                        "version": project.version, "focus": tracking.focus},
            "records": snapshots, "model_records": model_records,
            "available_records": len(records) + 1}


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str
    field: Literal["title", "plain_text", "conditions", "results", "thoughts", "next_steps"]
    quote: str = Field(min_length=1, max_length=800)


class Finding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["goal_gap", "decision_review", "comparability", "missing_evidence"]
    title: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=1800)
    limitations: str = Field(min_length=1, max_length=1800)
    suggestion: str = Field(min_length=1, max_length=1800)
    evidence: list[Evidence] = Field(min_length=1, max_length=8)


class AnalysisResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    summary: str = Field(min_length=1, max_length=1800)
    findings: list[Finding] = Field(default_factory=list, max_length=3)


def validate_findings(raw, inputs):
    result = AnalysisResult.model_validate(raw)
    records = {row["source_id"]: row for row in inputs["records"]}
    allowed_numbers = set(re.findall(r"\d+(?:\.\d+)?", json.dumps(inputs["model_records"], ensure_ascii=False)
                                   + json.dumps(inputs["project"], ensure_ascii=False)))
    for finding in result.findings:
        sources = set()
        for evidence in finding.evidence:
            source = records.get(evidence.source_id)
            if not source or evidence.quote not in source[evidence.field]:
                raise ValueError("模型引用未通过原文核对")
            # Quotes must also be present in the bounded material actually sent to the model.
            sent = next(row for row in inputs["model_records"] if row["source_id"] == evidence.source_id)
            if evidence.quote not in sent.get(evidence.field, ""):
                raise ValueError("模型引用超出本次可见资料")
            sources.add(evidence.source_id)
        if "R1" not in sources or (finding.kind == "decision_review" and len(sources) < 2):
            raise ValueError("提醒缺少当前记录或历史依据")
        narrative = " ".join([finding.title, finding.reason, finding.limitations, finding.suggestion])
        if not set(re.findall(r"\d+(?:\.\d+)?", narrative)) <= allowed_numbers:
            raise ValueError("提醒中出现没有来源的数值")
    return result


class TrackingEdit(BaseModel):
    enabled: bool
    focus: str = Field(default="", max_length=4000)
    expected_version: int = Field(ge=0)


@router.get("/projects/{identifier}/tracking")
def tracking_view(identifier: str, db: Session = Depends(session)):
    get_owned(db, Project, identifier)
    row = db.get(Tracking, identifier)
    return view(row) if row else {"project_id": identifier, "enabled": False, "focus": "", "version": 0}


@router.patch("/projects/{identifier}/tracking")
def edit_tracking(identifier: str, body: TrackingEdit, db: Session = Depends(session)):
    begin_write(db)
    project = get_owned(db, Project, identifier)
    row = db.get(Tracking, identifier)
    version = row.version if row else 0
    if body.expected_version != version:
        if row and row.enabled == body.enabled and row.focus == body.focus.strip():
            return view(row)
        raise HTTPException(409, "跟进设置已有更新，请刷新后核对。")
    focus = body.focus.strip() or project.goal.strip()
    if body.enabled and not (focus or project.criteria.strip()):
        raise HTTPException(422, "请先填写研究目标或本次跟进重点。")
    if row and row.enabled == body.enabled and row.focus == focus:
        return view(row)
    invalidate_project(db, identifier)
    if row:
        row.enabled, row.focus, row.version, row.updated_at = body.enabled, focus, version + 1, now()
    else:
        row = Tracking(project_id=identifier, enabled=body.enabled, focus=focus, version=1, updated_at=now())
        db.add(row)
    db.flush()
    if body.enabled:
        latest = db.scalar(select(Record).where(Record.project_id == identifier, Record.status == "submitted")
                           .order_by(Record.updated_at.desc()).limit(1))
        if latest:
            enqueue(db, latest)
    db.commit()
    return view(row)


@router.get("/analysis/jobs")
def jobs(record_id: str = "", project_id: str = "", db: Session = Depends(session)):
    query = select(AnalysisJob).where(AnalysisJob.workspace_id == WORKSPACE_ID)
    if record_id:
        get_owned(db, Record, record_id)
        query = query.where(AnalysisJob.record_id == record_id)
    if project_id:
        get_owned(db, Project, project_id)
        query = query.where(AnalysisJob.project_id == project_id)
    rows = db.scalars(query.order_by(AnalysisJob.created_at.desc(), AnalysisJob.record_version.desc()).limit(10))
    return [{**{key: value for key, value in view(row).items() if key not in {"token", "inputs", "scope_hash"}},
             "source_count": len(row.inputs.get("records", []))} for row in rows]


@router.post("/analysis/jobs/{identifier}/retry")
def retry_job(identifier: str, db: Session = Depends(session)):
    begin_write(db)
    row = get_owned(db, AnalysisJob, identifier)
    if not current_job(db, row):
        raise HTTPException(409, "资料或跟进范围已经变化，请核对最新记录与课题设置。")
    if row.status == "failed":
        row.status, row.attempts, row.error, row.available_at = "queued", 0, "", now()
        row.updated_at = now()
    db.commit()
    return {"id": row.id, "status": row.status}


@router.get("/notifications")
def notifications(project_id: str = "", record_id: str = "", include_handled: bool = False, db: Session = Depends(session)):
    query = select(Notification).where(Notification.workspace_id == WORKSPACE_ID)
    if project_id:
        get_owned(db, Project, project_id)
        query = query.where(Notification.project_id == project_id)
    if record_id:
        get_owned(db, Record, record_id)
        query = query.where(Notification.record_id == record_id)
    if not include_handled:
        query = query.where(Notification.status != "dismissed", or_(Notification.status != "snoozed", Notification.snoozed_until <= now()))
    return [view(row) for row in db.scalars(query.order_by(Notification.created_at.desc()).limit(50))]


class NotificationAction(BaseModel):
    action: Literal["read", "dismiss", "snooze", "reopen"]


@router.patch("/notifications/{identifier}")
def notification_action(identifier: str, body: NotificationAction, db: Session = Depends(session)):
    begin_write(db)
    row = get_owned(db, Notification, identifier)
    row.status = {"read": "read", "dismiss": "dismissed", "snooze": "snoozed", "reopen": "unread"}[body.action]
    row.snoozed_until = later(86400) if body.action == "snooze" else ""
    db.commit()
    return view(row)


@router.get("/analysis/worker")
def worker_status(db: Session = Depends(session)):
    state = db.get(WorkerState, "analysis")
    if not state or state.heartbeat_at < later(-40):
        raise HTTPException(503, "分析服务正在连接")
    return {"status": "ok", "heartbeat_at": state.heartbeat_at}
