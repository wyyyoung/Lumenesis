from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .database import session
from .models import Project, Record, Workspace, WORKSPACE_ID
from .services import record_summary, view

router = APIRouter()


@router.get("/health")
def health(db: Session = Depends(session)):
    db.execute(select(1))
    return {"status": "ok", "storage": "sqlite"}


@router.get("/workspace")
def workspace(db: Session = Depends(session)):
    return view(db.get(Workspace, WORKSPACE_ID))


@router.get("/dashboard")
def dashboard(today: str = Query(default="", pattern=r"^$|^\d{4}-\d{2}-\d{2}$"), db: Session = Depends(session)):
    day = today or datetime.now().date().isoformat()
    record_scope = Record.workspace_id == WORKSPACE_ID
    project_scope = Project.workspace_id == WORKSPACE_ID
    def count(model, *filters):
        return db.scalar(select(func.count()).select_from(model).where(*filters))
    return {
        "total_records": count(Record, record_scope),
        "today_records": count(Record, record_scope, Record.experiment_date == day),
        "active_projects": count(Project, project_scope, Project.status == "active"),
        "draft_records": count(Record, record_scope, Record.status == "draft"),
        "recent_records": [record_summary(row) for row in db.scalars(select(Record).where(record_scope).order_by(Record.updated_at.desc()).limit(5))],
        "recent_projects": [view(row) for row in db.scalars(select(Project).where(project_scope).order_by(Project.updated_at.desc()).limit(4))],
    }
