"""Reproduce results from confirmed, versioned table mappings. No model access."""
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy import ForeignKey, JSON, UniqueConstraint, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .calculation_math import Mapping, compute
from .database import Base, session
from .models import Project, Record, Revision, WORKSPACE_ID
from .schemas import Input
from .services import begin_write, check_version, fingerprint, get_owned, now, remember, replay

router = APIRouter(prefix="/projects/{project_id}/calculations")


class CalculationMapping(Base):
    __tablename__ = "calculation_mappings"
    __table_args__ = (UniqueConstraint("project_id", "record_id", "field_index", "version"),)
    id: Mapped[str] = mapped_column(primary_key=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    record_id: Mapped[str] = mapped_column(ForeignKey("records.id"))
    record_version: Mapped[int]
    field_index: Mapped[int]
    version: Mapped[int]
    config: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[str]


def calculation_version(db, project_id):
    keys = db.scalars(select(CalculationMapping.id).where(
        CalculationMapping.project_id == project_id).order_by(CalculationMapping.id))
    return fingerprint("table-mappings", list(keys))


def mappings_for(db, row, as_of=None):
    query = select(CalculationMapping).where(
        CalculationMapping.project_id == row.project_id, CalculationMapping.record_id == row.id,
        CalculationMapping.record_version <= row.version)
    if as_of:
        query = query.where(CalculationMapping.created_at <= as_of)
    mappings = db.scalars(query.order_by(CalculationMapping.version))
    return {m.field_index: m for m in mappings}


def record_calculations(db, row, mapping_id=None, *, as_of=None):
    if row.status != "submitted" or row.workspace_id != WORKSPACE_ID or not row.project_id:
        return []
    mappings = mappings_for(db, row, as_of)
    if mapping_id:
        source = db.get(CalculationMapping, mapping_id)
        if not source or source.project_id != row.project_id:
            return []
        owner = db.get(Record, source.record_id)
        if (not owner or owner.project_id != row.project_id or owner.workspace_id != row.workspace_id
                or (row.id == owner.id and row.version < source.record_version)):
            return []
        current = mappings_for(db, owner, as_of).get(source.field_index)
        if not current or current.id != source.id:
            return []
        if not table_matches(owner, source.field_index, source.config):
            return []
        targets = [i for i, field in enumerate(row.fields) if field.get("label") == source.config["label"]]
        if len(targets) != 1 and row.id != owner.id:
            return []
        mappings = {source.field_index if row.id == owner.id else targets[0]: source}
    return [result for index, mapping in mappings.items() for result in calculate(row, index, mapping)]


def table_matches(row, index, config):
    if index >= len(row.fields):
        return False
    field = row.fields[index]
    return (field.get("type") == "table" and field.get("columns") == config["columns"]
            and field.get("label") == config["label"])


def calculate(row, index, mapping):
    config = mapping.config
    if not table_matches(row, index, config):
        results = [dict(group="待复核", issues=["原表或列名变化，请重新确认映射"], rows=[], n=0,
                        unit="", value=None, passed=None, threshold=None, direction="gte", formula="未复算",
                        status="incomplete", conflicts=[], samples=[], excluded=[])]
    else:
        results = compute(row.fields[index], Mapping(**config["mapping"]))
    for result in results:
        key = fingerprint("calculation", [mapping.id, row.id, row.version, index, result["group"]])
        result.update(id=key[:24], mapping_id=mapping.id, mapping_version=mapping.version, record_id=row.id,
                      version=row.version, field_index=index, label=config["label"], columns=config["columns"],
                      mapping=config["mapping"])
    return results


class CalculationRequest(Input):
    record_id: str
    field_index: int = Field(ge=0)
    expected_version: int = Field(ge=1)
    expected_mapping_version: int = Field(ge=0)
    mapping: Mapping
    request_id: UUID


def submitted_record(db, project_id, identifier):
    get_owned(db, Project, project_id)
    row = get_owned(db, Record, identifier)
    if row.status != "submitted" or row.project_id != project_id:
        raise HTTPException(404, "没有找到该课题的正式记录")
    return row


def prepare(db, row, body):
    check_version(row, body.expected_version)
    index = body.field_index
    if index >= len(row.fields) or row.fields[index]["type"] != "table":
        raise HTTPException(422, "请选择原表")
    field = row.fields[index]
    previous = mappings_for(db, row).get(index)
    if body.expected_mapping_version != (previous.version if previous else 0):
        raise HTTPException(409, "列映射已有更新，请刷新后核对")
    try:
        body.mapping.validate_columns(field["columns"])
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return CalculationMapping(
        id=str(uuid4()), project_id=row.project_id, record_id=row.id, field_index=index, record_version=row.version,
        version=body.expected_mapping_version + 1, created_at=now(),
        config={"label": field["label"], "columns": field["columns"], "mapping": body.mapping.model_dump()})


@router.get("")
def list_calculations(project_id: str, db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    records = db.scalars(select(Record).where(
        Record.workspace_id == WORKSPACE_ID, Record.project_id == project_id, Record.status == "submitted")
        .order_by(Record.experiment_date.desc(), Record.updated_at.desc()))
    tables, calculations = [], []
    for row in records:
        current = mappings_for(db, row)
        for index, field in enumerate(row.fields):
            if field["type"] != "table":
                continue
            mapping = current.get(index)
            tables.append(dict(record_id=row.id, title=row.title, version=row.version, field_index=index, field=field,
                               mapping_version=mapping.version if mapping else 0,
                               mapping=mapping.config["mapping"] if mapping else None, results=row.results))
        for index, mapping in current.items():
            calculations.extend(calculate(row, index, mapping))
    return {"tables": tables, "calculations": calculations}


@router.post("/preview")
def preview(project_id: str, body: CalculationRequest, db: Session = Depends(session)):
    row = submitted_record(db, project_id, body.record_id)
    return calculate(row, body.field_index, prepare(db, row, body))


@router.post("")
def confirm(project_id: str, body: CalculationRequest, db: Session = Depends(session)):
    from .analysis import enqueue

    begin_write(db)
    row = submitted_record(db, project_id, body.record_id)
    request = body.model_dump(mode="json", exclude={"request_id"})
    route = f"calculations:{project_id}"
    previous = replay(db, body.request_id, route, request)
    if previous:
        return previous
    saved = prepare(db, row, body)
    db.add(saved)
    db.flush()
    enqueue(db, row, reason=f"mapping:{saved.id}:{saved.version}")
    result = {"id": saved.id, "version": saved.version}
    remember(db, body.request_id, route, request, result)
    db.commit()
    return result


@router.get("/{mapping_id}/records/{record_id}/versions/{version}")
def historical_result(project_id: str, mapping_id: str, record_id: str, version: int, db: Session = Depends(session)):
    row = submitted_record(db, project_id, record_id)
    mapping = db.get(CalculationMapping, mapping_id)
    revision = db.scalar(select(Revision).where(Revision.record_id == row.id, Revision.version == version))
    if not mapping or mapping.project_id != project_id or not revision:
        raise HTTPException(404, "找不到计算依据")
    submitted_record(db, project_id, mapping.record_id)
    snapshot = SimpleNamespace(**{"fields": [], **revision.snapshot})
    if (snapshot.project_id != project_id or snapshot.status != "submitted" or
            (record_id == mapping.record_id and version < mapping.record_version)):
        raise HTTPException(404, "该版本没有可用的正式数据")
    index = mapping.field_index
    if record_id != mapping.record_id:
        matches = [i for i, field in enumerate(snapshot.fields) if field.get("label") == mapping.config["label"]]
        if len(matches) != 1:
            raise HTTPException(404, "原表无法唯一对应")
        index = matches[0]
    return {"field": snapshot.fields[index] if index < len(snapshot.fields) else None, "title": snapshot.title,
            "calculations": calculate(snapshot, index, mapping)}
