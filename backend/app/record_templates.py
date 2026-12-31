from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import session
from .models import RecordTemplate, WORKSPACE_ID
from .schemas import RecordTemplateCreate
from .services import begin_write, get_owned, now, remember, replay, view

router = APIRouter(prefix="/record-templates")


@router.get("")
def list_templates(db: Session = Depends(session)):
    query = select(RecordTemplate).where(RecordTemplate.workspace_id == WORKSPACE_ID)
    return [view(row) for row in db.scalars(query.order_by(RecordTemplate.created_at.desc(), RecordTemplate.id))]


@router.post("", status_code=201)
def create_template(body: RecordTemplateCreate, db: Session = Depends(session)):
    begin_write(db)
    payload = body.model_dump(mode="json", exclude={"request_id"})
    previous = replay(db, body.request_id, "record-template:create", payload)
    if previous:
        return {"fields": [], **previous}
    if db.scalar(select(RecordTemplate.id).where(RecordTemplate.workspace_id == WORKSPACE_ID, RecordTemplate.name == body.name)):
        raise HTTPException(409, "已有同名模板，请换一个名称。")
    row = RecordTemplate(id=str(uuid4()), workspace_id=WORKSPACE_ID, created_at=now(), **payload)
    db.add(row)
    result = view(row)
    remember(db, body.request_id, "record-template:create", payload, result)
    db.commit()
    return result


@router.delete("/{identifier}")
def delete_template(identifier: str, db: Session = Depends(session)):
    begin_write(db)
    db.delete(get_owned(db, RecordTemplate, identifier))
    db.commit()
    return {"id": identifier}
