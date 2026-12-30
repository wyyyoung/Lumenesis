from uuid import uuid4

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .database import session
from .models import Project, Record, Tracking, WORKSPACE_ID
from .analysis import enqueue, invalidate_project
from .schemas import ProjectCreate, ProjectEdit
from .services import begin_write, check_version, get_owned, now, remember, replay, view

router = APIRouter(prefix="/projects")


@router.get("")
def list_projects(q: str = Query(default="", max_length=200), status: str = "", db: Session = Depends(session)):
    query = select(Project).where(Project.workspace_id == WORKSPACE_ID)
    if q:
        query = query.where(or_(Project.name.contains(q, autoescape=True), Project.description.contains(q, autoescape=True), Project.goal.contains(q, autoescape=True)))
    if status:
        query = query.where(Project.status == status)
    return [view(row) for row in db.scalars(query.order_by(Project.updated_at.desc(), Project.id))]


@router.post("", status_code=201)
def create_project(body: ProjectCreate, db: Session = Depends(session)):
    begin_write(db)
    payload = body.model_dump(mode="json", exclude={"request_id"})
    previous = replay(db, body.request_id, "project:create", payload)
    if previous:
        return previous
    stamp = now()
    row = Project(id=str(uuid4()), workspace_id=WORKSPACE_ID, version=1, created_at=stamp, updated_at=stamp, **payload)
    db.add(row)
    db.flush()
    result = view(row)
    remember(db, body.request_id, "project:create", payload, result)
    db.commit()
    return result


@router.get("/{identifier}")
def read_project(identifier: str, db: Session = Depends(session)):
    return view(get_owned(db, Project, identifier))


@router.patch("/{identifier}")
def edit_project(identifier: str, body: ProjectEdit, db: Session = Depends(session)):
    begin_write(db)
    row = get_owned(db, Project, identifier)
    payload = body.model_dump(exclude={"expected_version"})
    # Retrying an already-applied edit can safely recover its current result.
    if row.version == body.expected_version + 1 and all(getattr(row, key) == value for key, value in payload.items()):
        return view(row)
    check_version(row, body.expected_version)
    if any(getattr(row, key) != value for key, value in payload.items()):
        for key, value in payload.items():
            setattr(row, key, value)
        row.version += 1
        row.updated_at = now()
        invalidate_project(db, identifier)
        tracking = db.get(Tracking, identifier)
        if tracking and tracking.enabled:
            tracking.version += 1
            tracking.updated_at = now()
            db.flush()
            latest = db.scalar(select(Record).where(Record.project_id == identifier, Record.status == "submitted")
                               .order_by(Record.updated_at.desc()).limit(1))
            if latest:
                enqueue(db, latest)
    db.commit()
    return view(row)
