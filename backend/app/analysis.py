"""Durable project-scoped analysis, snapshot validation and notification APIs."""
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from .database import session
from .models import AnalysisJob, Notification, Project, Record, Tracking, WorkerState, WORKSPACE_ID
from .services import begin_write, fingerprint, get_owned, now, view
from .research_state import authorized, basis, capture, live_links
from .review import build_inputs, validate_findings
from .decisions import decision_version
from .calculations import calculation_version
from .comparisons import current_calculations

router = APIRouter()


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


def submitted(db, row, previous_project=None):
    capture(db, row)
    if previous_project and previous_project != row.project_id:
        invalidate_project(db, previous_project)
    enqueue(db, row)
    if row.project_id:
        reconsider(db, row.project_id, row.id, f"revision:{row.id}:{row.version}")


def reconsider(db, project_id, dependency_id, reason, record_id=None):
    """Reopen only findings which cited this version, link, plan or rule."""
    pending = set()
    current = {}
    for notice in db.scalars(select(Notification).where(Notification.project_id == project_id,
                                                        Notification.validity == "valid")):
        if record_id and notice.record_id != record_id:
            continue
        job = db.get(AnalysisJob, notice.job_id)
        deps = {notice.record_id, *(e["record_id"] for e in notice.evidence)}
        for ref in notice.evidence:
            deps.update(ref.get("dependencies", job.inputs.get("dependencies", [])))
        changed = dependency_id in deps
        if not changed and reason.startswith("revision:"):
            # A previously unrelated table can now contribute to a particular comparison.
            citations = [ref.get("calculation") for ref in notice.evidence]
            citations.extend(e.get("calculation") for ref in notice.evidence
                             for e in ref.get("question", {}).get("evidence", []))
            changed = not current_calculations(db, project_id, citations, current)
        if changed:
            notice.validity = "stale"
            job.status = "stale"
            if notice.record_id != dependency_id:
                pending.add(notice.record_id)
    for key in pending:
        row = db.get(Record, key)
        if row and row.project_id == project_id:
            enqueue(db, row, reason="dependent:" + reason)


def enqueue(db, row, reason="submit"):
    if row.status != "submitted" or not row.project_id:
        return None
    tracking = db.get(Tracking, row.project_id)
    if not tracking or not tracking.enabled:
        return None
    previous = db.scalar(select(AnalysisJob).where(AnalysisJob.record_id == row.id,
                         AnalysisJob.record_version == row.version, AnalysisJob.tracking_version == tracking.version,
                         AnalysisJob.flow_version == 2, AnalysisJob.reason == reason))
    if previous:
        return previous
    if reason.startswith("mapping:") and not reason.startswith("mapping:joint:"):
        reconsider(db, row.project_id, row.id, reason)
    stamp = now()
    job = AnalysisJob(id=str(uuid4()), workspace_id=WORKSPACE_ID, project_id=row.project_id, record_id=row.id,
                      record_version=row.version, tracking_version=tracking.version, flow_version=2, reason=reason,
                      status="queued", attempts=0, token="", lease_until="", available_at=stamp,
                      scope_hash="", inputs={"basis": basis(db, row.project_id)}, result={}, error="",
                      created_at=stamp, updated_at=stamp)
    db.add(job)
    return job


def scope_hash(db, project_id):
    project = db.get(Project, project_id)
    tracking = db.get(Tracking, project_id)
    records = list(db.execute(select(Record.id, Record.version).where(Record.project_id == project_id,
                           Record.workspace_id == WORKSPACE_ID, Record.status == "submitted").order_by(Record.id)))
    return fingerprint("research-scope", {"project": project.version, "tracking": tracking.version,
                       "enabled": tracking.enabled, "records": [list(row) for row in records],
                       "links": sorted(link["id"] for link in live_links(db, project_id, dict(records))),
                       "decisions": decision_version(db, project_id), "mappings": calculation_version(db, project_id)})


def current_job(db, job):
    tracking = db.get(Tracking, job.project_id)
    record = db.get(Record, job.record_id)
    return bool(tracking and tracking.enabled and tracking.version == job.tracking_version and record
                and record.project_id == job.project_id and record.version == job.record_version and record.status == "submitted")


class TrackingEdit(BaseModel):
    enabled: bool
    stop: bool = False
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
    if body.stop and body.enabled:
        raise HTTPException(422, "不能同时开启和撤回跟进。")
    if body.expected_version != version:
        if row and row.enabled == body.enabled and row.stopped == body.stop and row.focus == body.focus.strip():
            return view(row)
        raise HTTPException(409, "跟进设置已有更新，请刷新后核对。")
    focus = "" if body.stop else body.focus.strip() or project.goal.strip()
    if body.enabled and not (focus or project.criteria.strip()):
        raise HTTPException(422, "请先填写研究目标或本次跟进重点。")
    if row and row.enabled == body.enabled and row.stopped == body.stop and row.focus == focus:
        return view(row)
    resuming = row and not row.enabled and not row.stopped and body.enabled
    paused_at = row.updated_at if resuming else None
    invalidate_project(db, identifier)
    if row:
        row.enabled, row.focus, row.version, row.updated_at = body.enabled, focus, version + 1, now()
    else:
        row = Tracking(project_id=identifier, enabled=body.enabled, focus=focus, version=1, updated_at=now())
        db.add(row)
    row.stopped = body.stop
    db.flush()
    if body.enabled:
        current = list(db.scalars(authorized(db, identifier)))
        targets = current[:1]
        if resuming:
            # Include interrupted jobs as well as every distinct edit during the pause.
            todo = set(db.execute(select(AnalysisJob.record_id, AnalysisJob.record_version).where(
                AnalysisJob.project_id == identifier, AnalysisJob.tracking_version == version - 1,
                AnalysisJob.result["summary"].as_string().is_(None))).all())
            targets = [r for r in current if r.updated_at >= paused_at or (r.id, r.version) in todo] or targets
        for target in targets:
            enqueue(db, target, reason="resume" if resuming else "enable")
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
             "source_count": len(row.inputs.get("records", [])), "trace": row.inputs.get("trace", {})} for row in rows]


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
