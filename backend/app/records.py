from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .database import session
from .models import Record, Revision, WORKSPACE_ID
from .schemas import RecordCreate, RecordEdit, Submit, record_text
from .services import begin_write, check_project, check_version, get_owned, now, record_summary, remember, replay, save_revision, view
from .analysis import enqueue, invalidate_project

router = APIRouter(prefix="/records")


def check_links(db, project_id, ids, row=None):
    if row and row.project_id and row.project_id != project_id:
        links = select(Record.predecessor_ids).where(Record.workspace_id == WORKSPACE_ID, Record.project_id == row.project_id)
        if any(row.id in parents for parents in db.scalars(links)):
            raise HTTPException(409, "该记录仍被同课题的其他记录引用，请先解除前序关联。")
    if not ids:
        return
    if not project_id:
        raise HTTPException(422, "独立记录不能关联前序记录。")
    query = select(Record.id, Record.predecessor_ids).where(Record.workspace_id == WORKSPACE_ID, Record.project_id == project_id)
    graph = dict(db.execute(query).all())
    pending, visited = set(ids), set()
    while pending:
        current = pending.pop()
        if current not in graph:
            raise HTTPException(422, "前序记录必须属于同一课题。")
        if row and current == row.id:
            raise HTTPException(422, "前序关联不能指向自身或形成循环。")
        visited.add(current)
        pending.update(set(graph[current]) - visited)


@router.get("")
def list_records(q: str = Query(default="", max_length=200), project_id: str = "", status: str = "", db: Session = Depends(session)):
    query = select(Record).where(Record.workspace_id == WORKSPACE_ID)
    if q:
        query = query.where(or_(Record.title.contains(q, autoescape=True), Record.plain_text.contains(q, autoescape=True), Record.results.contains(q, autoescape=True)))
    if project_id:
        query = query.where(Record.project_id == project_id)
    if status:
        query = query.where(Record.status == status)
    return [record_summary(row) for row in db.scalars(query.order_by(Record.experiment_date.desc(), Record.updated_at.desc(), Record.id))]


@router.post("", status_code=201)
def create_record(body: RecordCreate, db: Session = Depends(session)):
    begin_write(db)
    payload = body.model_dump(mode="json", exclude={"request_id"})
    previous = replay(db, body.request_id, "record:create", payload)
    if previous:
        return {"fields": [], "predecessor_ids": [], **previous}
    check_project(db, body.project_id)
    check_links(db, body.project_id, body.predecessor_ids)
    stamp = now()
    row = Record(id=str(uuid4()), workspace_id=WORKSPACE_ID, plain_text=record_text(body.body, body.fields),
                 status="draft", version=1, created_at=stamp, updated_at=stamp, **payload)
    db.add(row)
    save_revision(db, row, "created")
    result = view(row)
    remember(db, body.request_id, "record:create", payload, result)
    db.commit()
    return result


@router.get("/{identifier}")
def read_record(identifier: str, db: Session = Depends(session)):
    return view(get_owned(db, Record, identifier))


@router.patch("/{identifier}")
def edit_record(identifier: str, body: RecordEdit, db: Session = Depends(session)):
    begin_write(db)
    row = get_owned(db, Record, identifier)
    payload = body.model_dump(mode="json", exclude={"expected_version"})
    for key in ("fields", "predecessor_ids"):
        if key not in body.model_fields_set:
            payload[key] = getattr(row, key)
    if row.version == body.expected_version + 1 and all(getattr(row, key) == value for key, value in payload.items()):
        return view(row)
    check_version(row, body.expected_version)
    check_project(db, body.project_id)
    check_links(db, body.project_id, payload["predecessor_ids"], row)
    if any(getattr(row, key) != value for key, value in payload.items()):
        previous_project = row.project_id
        for key, value in payload.items():
            setattr(row, key, value)
        row.plain_text = record_text(row.body, row.fields)
        row.version += 1
        row.updated_at = now()
        save_revision(db, row, "edited")
        if row.status == "submitted":
            invalidate_project(db, previous_project, cancel_pending=False)
            if row.project_id != previous_project:
                invalidate_project(db, row.project_id, cancel_pending=False)
            enqueue(db, row)
    db.commit()
    return view(row)


@router.post("/{identifier}/submit")
def submit_record(identifier: str, body: Submit, db: Session = Depends(session)):
    begin_write(db)
    payload = body.model_dump(mode="json", exclude={"request_id"})
    route = f"record:{identifier}:submit"
    previous = replay(db, body.request_id, route, payload)
    if previous:
        return {"fields": [], "predecessor_ids": [], **previous}
    row = get_owned(db, Record, identifier)
    check_version(row, body.expected_version)
    if row.status != "submitted":
        row.status = "submitted"
        row.version += 1
        row.updated_at = now()
        save_revision(db, row, "submitted")
        invalidate_project(db, row.project_id, cancel_pending=False)
        enqueue(db, row)
    result = view(row)
    remember(db, body.request_id, route, payload, result)
    db.commit()
    return result


@router.get("/{identifier}/revisions")
def revisions(identifier: str, db: Session = Depends(session)):
    get_owned(db, Record, identifier)
    query = select(Revision).where(Revision.record_id == identifier).order_by(Revision.version.desc())
    return [{**view(row), "snapshot": {"fields": [], "predecessor_ids": [], **row.snapshot}} for row in db.scalars(query)]
