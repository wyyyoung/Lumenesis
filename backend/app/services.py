import hashlib
import json
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from .models import Operation, Project, Record, Revision, WORKSPACE_ID


def now():
    return datetime.now(timezone.utc).isoformat()


def view(row):
    return {column.name: getattr(row, column.name) for column in row.__table__.columns}


def get_owned(db, model, identifier):
    row = db.scalar(select(model).where(model.id == identifier, model.workspace_id == WORKSPACE_ID))
    if row is None:
        raise HTTPException(404, "内容不存在")
    return row


def check_version(row, version):
    if row.version != version:
        raise HTTPException(409, {"code": "VERSION_CONFLICT", "message": "内容已有更新，请核对最新版本。当前输入已保留。", "current_version": row.version})


def begin_write(db):
    db.connection().exec_driver_sql("BEGIN IMMEDIATE")


def fingerprint(route, payload):
    # Empty new attributes must keep pre-009 creation requests replayable.
    if route in ("record:create", "record-template:create"):
        payload = {key: value for key, value in payload.items() if key not in ("fields", "predecessor_ids") or value}
    text = json.dumps([route, payload], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def replay(db, request_id, route, payload):
    operation = db.get(Operation, str(request_id))
    if operation:
        if operation.fingerprint != fingerprint(route, payload):
            raise HTTPException(409, "该请求已保存，请先核对保存结果")
        return operation.response
    return None


def remember(db, request_id, route, payload, response):
    db.add(Operation(id=str(request_id), fingerprint=fingerprint(route, payload), response=response))


def save_revision(db, row, action):
    db.flush()
    db.add(Revision(id=str(uuid4()), record_id=row.id, version=row.version, snapshot=view(row), action=action, created_at=row.updated_at))


def check_project(db, project_id):
    if project_id:
        get_owned(db, Project, project_id)


def record_summary(row):
    result = view(row)
    result.pop("body")
    result["excerpt"] = row.plain_text[:180]
    return result
