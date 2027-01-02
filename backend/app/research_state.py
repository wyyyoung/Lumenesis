"""Versioned research context. Inferred links never change the user's record graph."""
import re
from collections import Counter
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import session
from .models import AnalysisJob, ObjectLink, Project, Record, ResearchEntry, Revision, Tracking, WORKSPACE_ID
from .schemas import field_lines, plain_text
from .services import begin_write, get_owned, now, remember, replay, view

router = APIRouter()
TEXT_FIELDS = ("title", "plain_text", "conditions", "results", "thoughts", "next_steps")
FactType = Literal["实测", "已执行", "拟执行", "待验证假设", "本人决定", "AI 建议"]
IDENTIFIER = re.compile(r"(?<![a-z0-9])[a-z]+[-_]*\d+[\w-]*", re.ASCII | re.I)


def describe(line, field):
    # Conservative defaults: a future measurement and a hypothesis are never observations.
    if re.search(r"AI\s*建议|助手建议|模型建议", line, re.I):
        return "AI 建议"
    if re.search(r"可能|假设|推测|或许|疑似|猜测|尚不能|待验证|是否", line):
        return "待验证假设"
    if re.search(r"已决定|决定|确定采用|本人选择|确认采用", line):
        return "本人决定"
    if field == "next_steps" or re.search(r"计划|拟|将要|打算|待测|未测|尚未|未做|下一步|准备|预计|明天|下次|需补|待补", line):
        return "拟执行"
    if re.search(r"实测|读数为|测得|观察到|测量结果|检测到|测出", line):
        return "实测"
    if re.search(r"已完成|已执行|已经|已将|已用|进行了|完成了|已加入|已进行|已取|加入了|分装了", line):
        return "已执行"
    if field == "results":
        return "实测"
    if field == "thoughts":
        return "待验证假设"
    return "待核对"


def extract(record):
    """Field and sentence evidence is available even when the model is offline."""
    facts = []
    for field in TEXT_FIELDS[1:]:
        text = plain_text(record.get("body") or {}) if field == "plain_text" else record.get(field, "")
        for part in re.split(r"[。！？；;\n]|[，,](?=可能|推测|拟|假设|计划|下一步|决定|准备|明天|已|实测|待测)", text):
            quote = part.strip()
            if quote and quote[:800] in record.get(field, ""):
                facts.append({"kind": describe(quote, field), "field": field, "quote": quote[:800]})
            if len(facts) >= 120:
                break
    for index, table in enumerate(record.get("fields", [])):
        if table.get("type") != "table":
            continue
        for i, row in enumerate(table.get("value", [])):
            line = next(field_lines([{**table, "value": [row]}]), None)
            if line and line in record["plain_text"]:
                facts.append({"kind": describe(line, "plain_text"), "field": "plain_text",
                              "quote": line[:800], "table": table["label"], "index": index,
                              "row": i, "columns": table["columns"]})
            if len(facts) >= 200:
                return facts
    return facts


def authorized(db, project_id):
    return select(Record).where(Record.workspace_id == WORKSPACE_ID, Record.project_id == project_id,
                                Record.status == "submitted").order_by(Record.updated_at.desc(), Record.id)


def basis(db, project_id):
    project = get_owned(db, Project, project_id)
    tracking = db.get(Tracking, project_id)
    versions = db.execute(authorized(db, project_id).with_only_columns(Record.id, Record.version))
    return {"project": {**{k: getattr(project, k) for k in ("id", "name", "goal", "criteria", "version")},
                        "focus": tracking.focus if tracking and tracking.enabled else ""},
            "versions": dict(versions.all()), "tracking": tracking.version if tracking else 0,
            "enabled": bool(tracking and tracking.enabled), "at": now()}


def capture(db, record):
    if not record.project_id:
        return
    db.flush()
    db.add(ResearchEntry(record_id=record.id, version=record.version, project_id=record.project_id,
                         submitted_at=record.updated_at, basis=basis(db, record.project_id),
                         facts=extract(view(record))))


def live_links(db, project_id, versions):
    rows = db.scalars(select(ObjectLink).where(ObjectLink.project_id == project_id, ObjectLink.removed_at == ""))
    return [view(row) for row in rows if all(versions.get(end["record_id"]) == end["version"]
                                           for end in (row.source, row.target))]


class Anchor(BaseModel):
    record_id: str
    version: int
    name: str = Field(min_length=1, max_length=100)
    field: Literal["title", "plain_text", "conditions", "results", "thoughts", "next_steps"]
    quote: str = Field(min_length=1, max_length=800)


class LinkInput(BaseModel):
    request_id: UUID
    source: Anchor
    target: Anchor
    kind: Literal["别名", "分装", "来自", "测量", "沿用", "用于验证", "技术重复"]


def recheck_link(db, link):
    from .analysis import enqueue, reconsider
    reason = "link:" + link.id + (":removed" if link.removed_at else "")
    reconsider(db, link.project_id, link.id, reason)
    for end in (link.source, link.target):
        record = get_owned(db, Record, end["record_id"])
        if record.project_id == link.project_id:
            enqueue(db, record, reason=reason)


@router.post("/projects/{identifier}/research-links")
def confirm_link(identifier: str, body: LinkInput, db: Session = Depends(session)):
    begin_write(db)
    get_owned(db, Project, identifier)
    payload = body.model_dump(exclude={"request_id"})
    route = "research-link:" + identifier
    existing = replay(db, body.request_id, route, payload)
    if existing:
        return existing
    for end in (body.source, body.target):
        row = get_owned(db, Record, end.record_id)
        if (row.project_id != identifier or row.status != "submitted" or row.version != end.version
                or not end.name.strip() or end.name not in end.quote or end.quote not in getattr(row, end.field)):
            raise HTTPException(409, "对象、原句或版本不匹配，请重新选择同课题已提交的依据。")
    if body.source.record_id == body.target.record_id and body.source.name == body.target.name:
        raise HTTPException(422, "请选择两个不同的对象或记录。")
    for link in db.scalars(select(ObjectLink).where(ObjectLink.project_id == identifier, ObjectLink.removed_at == "")):
        if all(getattr(link, k) == v for k, v in payload.items()):
            return view(link)
    link = ObjectLink(id=str(uuid4()), project_id=identifier, confirmed_at=now(), removed_at="", **payload)
    db.add(link)
    db.flush()
    recheck_link(db, link)
    result = view(link)
    remember(db, body.request_id, route, payload, result)
    db.commit()
    return result


@router.delete("/projects/{identifier}/research-links/{link_id}")
def remove_link(identifier: str, link_id: str, db: Session = Depends(session)):
    begin_write(db)
    get_owned(db, Project, identifier)
    row = db.get(ObjectLink, link_id)
    if not row or row.project_id != identifier:
        raise HTTPException(404, "关联不存在")
    if not row.removed_at:
        row.removed_at = now()
        db.flush()
        recheck_link(db, row)
        db.commit()
    return view(row)


@router.get("/projects/{identifier}/research-state")
def research_state(identifier: str, db: Session = Depends(session)):
    project = get_owned(db, Project, identifier)
    records = list(db.scalars(authorized(db, identifier)))
    versions = {row.id: row.version for row in records}
    entries = {(r.record_id, r.version): r for r in db.scalars(select(ResearchEntry).where(
        ResearchEntry.project_id == identifier).order_by(ResearchEntry.submitted_at.desc())) if r.record_id in versions}
    history = [{"record_id": r.record_id, "version": r.version, "at": r.submitted_at,
                "goal": r.basis["project"]["goal"], "criteria": r.basis["project"]["criteria"],
                "count": len(r.basis["versions"])} for r in entries.values()]
    jobs = {}
    for job in db.scalars(select(AnalysisJob).where(AnalysisJob.project_id == identifier,
                          AnalysisJob.status == "succeeded").order_by(AnalysisJob.created_at.desc())):
        if job.record_version == versions.get(job.record_id):
            jobs.setdefault(job.record_id, job.result)
    items, questions = [], {}
    codes = Counter()
    for row in records:
        record = view(row)
        saved = entries.get((row.id, row.version))
        facts = list(saved.facts) if saved else extract(record)
        for fact in jobs.get(row.id, {}).get("facts", []):
            if fact.get("source_id") == "R1":
                facts = [f for f in facts if f["quote"] != fact["quote"] or f["field"] != fact["field"]]
                facts.append(fact)
        question = jobs.get(row.id, {}).get("question") or project.goal or "本课题待核对的问题"
        group = questions.setdefault(question, {"question": question, "decisions": [], "open": [], "evidence": []})
        for fact in facts:
            if fact["kind"] in ("本人决定", "拟执行", "待验证假设"):
                bucket = "decisions" if fact["kind"] == "本人决定" else "open"
                group[bucket].append({"record_id": row.id, "version": row.version,
                                      "text": fact["quote"], "kind": fact["kind"]})
        for finding in jobs.get(row.id, {}).get("findings", []):
            for ev in finding["evidence"]:
                if ev.get("record_id") in versions:
                    group["evidence"].append({"record_id": ev["record_id"], "version": ev["version"],
                                            "kind": ev.get("role", "支持"), "text": ev["quote"]})
        identifiers = sorted(set(IDENTIFIER.findall(" ".join(record[k] for k in TEXT_FIELDS))))
        codes.update(identifiers)
        items.append({k: record[k] for k in ("id", "title", "version", "experiment_date", "updated_at",
                                             "predecessor_ids")} | {"facts": facts, "objects": identifiers,
                                                                    "question": jobs.get(row.id, {}).get("question", "")})
    links = live_links(db, identifier, versions)
    return {"goal": project.goal, "criteria": project.criteria, "records": items, "history": history,
            "questions": list(questions.values()), "links": links, "possible": [key for key, count in codes.items() if count > 1]}


@router.get("/projects/{identifier}/research-state/{record_id}/{version}")
def past_state(identifier: str, record_id: str, version: int, db: Session = Depends(session)):
    get_owned(db, Project, identifier)
    entry = db.get(ResearchEntry, (record_id, version))
    if not entry or entry.project_id != identifier or get_owned(db, Record, record_id).project_id != identifier:
        raise HTTPException(404, "无此提交时的资料清单")
    current = {row.id for row in db.scalars(authorized(db, identifier))}
    versions = entry.basis["versions"]
    snapshots = db.scalars(select(Revision).where(Revision.record_id.in_(current & versions.keys())))
    sources = [s.snapshot for s in snapshots if versions.get(s.record_id) == s.version
               and s.snapshot.get("project_id") == identifier and s.snapshot.get("status") == "submitted"]
    return {"project": entry.basis["project"], "at": entry.submitted_at, "sources": sources,
            "unavailable": len(versions) - len(sources)}
