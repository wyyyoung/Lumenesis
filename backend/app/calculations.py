"""Reproduce results from confirmed, versioned table mappings. No model access."""
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy import ForeignKey, JSON, UniqueConstraint, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .calculation_math import Mapping, compute, meets_threshold
from .database import Base, session
from .joint_math import JointMapping, compute_joint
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
        CalculationMapping.record_version <= row.version, CalculationMapping.field_index >= 0)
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
        if not source or source.project_id != row.project_id or source.field_index < 0:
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
    if index < 0 or index >= len(row.fields):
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
    rules = []
    for mapping in joint_mappings(db, project_id):
        scope = match_tables(mapping, tables)
        calculations.extend(joint_calculations(mapping, scope))
        rules.append(dict(id=mapping.id, version=mapping.version, label=mapping.config["label"],
                          mapping=mapping.config["mapping"], problems=scope["problems"],
                          **{role: [table_ref(t) for t in scope[role]] for role in ("readings", "conditions")}))
    return {"tables": tables, "calculations": calculations, "rules": rules}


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
    if not mapping or mapping.project_id != project_id or not revision or mapping.field_index < 0:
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


class JointTable(Input):
    record_id: str
    version: int = Field(ge=1)
    field_index: int = Field(ge=0)


class JointRequest(Input):
    request_id: UUID
    mapping_id: str = ""
    expected_mapping_version: int = Field(default=0, ge=0)
    readings: list[JointTable] = Field(min_length=1)
    conditions: list[JointTable] = Field(default_factory=list)
    mapping: JointMapping


class JointSource(Input):
    mapping_id: str
    id: str
    versions: dict[str, int]
    alternative_control: str = Field(default="", max_length=2000)


def joint_mappings(db, project_id, as_of=None):
    """Negative slots keep rule revisions separate from legacy, zero-based field indices."""
    query = select(CalculationMapping).join(Record).where(
        CalculationMapping.project_id == project_id, CalculationMapping.field_index < 0,
        Record.project_id == project_id, Record.workspace_id == WORKSPACE_ID, Record.status == "submitted")
    if as_of:
        query = query.where(CalculationMapping.created_at <= as_of)
    mappings = db.scalars(query.order_by(CalculationMapping.version, CalculationMapping.created_at))
    return {(m.record_id, m.field_index): m for m in mappings}.values()


def joint_tables(db, project_id, versions=None, record_ids=None):
    query = select(Record).where(Record.workspace_id == WORKSPACE_ID, Record.project_id == project_id,
                                 Record.status == "submitted")
    if record_ids is not None:
        query = query.where(Record.id.in_(record_ids))
    if versions is not None:
        query = query.where(Record.id.in_(versions))
    tables = []
    for row in db.scalars(query):
        if versions is not None and versions[row.id] != row.version:
            revision = db.scalar(select(Revision).where(Revision.record_id == row.id,
                                                       Revision.version == versions[row.id]))
            if not revision:
                continue
            row = SimpleNamespace(**{"fields": [], **revision.snapshot})
            if row.status != "submitted" or row.project_id != project_id or row.workspace_id != WORKSPACE_ID:
                continue
        for i, field in enumerate(row.fields):
            if field["type"] == "table":
                tables.append(dict(record_id=row.id, title=row.title, version=row.version, field_index=i, field=field))
    return tables


def table_ref(table):
    return {key: table[key] for key in ("record_id", "version", "field_index")}


def table_key(table):
    return table["record_id"], table["field_index"]


def match_tables(mapping, tables, *, subset=False):
    """Keep the original choices. Only add later tables bearing a confirmed name and schema."""
    config = mapping.config["joint"]
    roles = ("readings", "conditions")
    selected = {table_key(t): t for role in roles for t in config[role]}
    ignored = {tuple(k) for k in config["ignored"]}
    labels = {t["label"]: (role, t["columns"]) for role in roles for t in config[role]}
    scope = dict(readings=[], conditions=[], problems=[], changed={})
    for table in sorted(tables, key=table_key):
        key, field = table_key(table), table["field"]
        original = selected.pop(key, None)
        if key in ignored:
            continue
        match = labels.get(field["label"])
        if original and (field["label"] != original["label"] or table["version"] < original["version"]):
            match = None
        elif not match:
            continue
        if not match or field["columns"] != match[1]:
            scope["problems"].append(f'{table["title"]} · {field["label"]} 表名、版本或列结构变化，请重新核对')
            scope["changed"][table["record_id"]] = table["version"]
            continue
        scope[match[0]].append(table)
    if selected and not subset:
        scope["problems"].append("已选原表不再可用，请核对关联范围")
    if not scope["readings"]:
        scope["problems"].append("未找到符合已确认范围的读数表")
    if config["conditions"] and not scope["conditions"]:
        scope["problems"].append("缺少已确认的条件表")
    return scope


def prepare_joint(db, project_id, body):
    get_owned(db, Project, project_id)
    tables = joint_tables(db, project_id)
    lookup = {table_key(t): t for t in tables}
    config = {"readings": [], "conditions": []}
    chosen, labels = set(), set()
    for role in ("readings", "conditions"):
        for ref in getattr(body, role):
            key = ref.record_id, ref.field_index
            if key in chosen:
                raise HTTPException(422, "同一张表只能选择一种用途")
            table = lookup.get(key)
            if not table:
                raise HTTPException(404, "未找到本课题中的正式原表")
            if table["version"] != ref.version:
                raise HTTPException(409, "原表已有更新，请核对最新版本")
            field = table["field"]
            if config[role] and field["columns"] != config[role][0]["columns"]:
                raise HTTPException(422, "同用途表的列名或顺序不一致，不能直接追加")
            chosen.add(key)
            labels.add(field["label"])
            config[role].append(dict(**table_ref(table), label=field["label"], columns=field["columns"]))
    if {t["label"] for t in config["readings"]} & {t["label"] for t in config["conditions"]}:
        raise HTTPException(422, "读数表与条件表名称相同，无法确认后续表的用途")
    reading = config["readings"][0]
    try:
        body.mapping.validate_scope(reading["columns"], config["conditions"][0]["columns"] if body.conditions else [])
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    config["ignored"] = [list(k) for k, t in lookup.items() if k not in chosen and t["field"]["label"] in labels]
    current = list(joint_mappings(db, project_id))
    previous = next((m for m in current if m.id == body.mapping_id), None)
    if (body.mapping_id and not previous) or body.expected_mapping_version != (previous.version if previous else 0):
        raise HTTPException(409, "跨表规则已有更新，请刷新后核对")
    anchor = previous.record_id if previous else reading["record_id"]
    slot = previous.field_index if previous else min((m.field_index for m in current if m.record_id == anchor),
                                                    default=0) - 1
    mapping = CalculationMapping(
        id=str(uuid4()), project_id=project_id, record_id=anchor, field_index=slot,
        record_version=submitted_record(db, project_id, anchor).version,
        version=body.expected_mapping_version + 1, created_at=now(),
        config=dict(label=reading["label"], columns=reading["columns"], joint=config,
                    mapping=body.mapping.model_dump()))
    return mapping, match_tables(mapping, tables)


def joint_calculations(mapping, scope, alternative_control=""):
    spec = JointMapping(**mapping.config["mapping"])
    original_control = spec.control
    if alternative_control:
        if not (spec.group and spec.pair and original_control) or alternative_control == original_control:
            return []
        spec = spec.model_copy(update={"control": alternative_control})
    results = compute_joint(scope["readings"], scope["conditions"], spec)
    # Include only actual dependencies. An edit to a third group does not rewrite a pair's history.
    dependencies = {}
    for result in results:
        versions = dependencies.setdefault((result["source_group"], result["control"]), scope["changed"].copy())
        versions.update((cell["record_id"], cell["version"])
                        for item in result["samples"] + result["excluded"] for cell in item["cells"])
    if alternative_control:
        # A name alone cannot create a new comparison: it must yield a real pair in this scope.
        results = [r for r in results if r["control"] == alternative_control and r["n"]]
    for result in results:
        versions = dependencies[result["source_group"], result["control"]]
        if not versions:
            versions.update((t["record_id"], t["version"]) for t in scope["readings"] + scope["conditions"])
        if scope["problems"]:
            result["issues"].extend(scope["problems"])
            result.update(status="incomplete", passed=None)
        first = next((t["record_id"] for t in scope["readings"] if t["record_id"] in versions),
                     next(iter(versions), mapping.record_id))
        key = fingerprint("joint-calculation", [mapping.id, mapping.version, versions, result["source_group"],
                                                 result["control"], result["target_time"], scope["problems"]])
        result.update(id=key[:24], joint=True, versions=versions, mapping_id=mapping.id,
                      alternative_control=alternative_control, original_control=original_control,
                      mapping_version=mapping.version, record_id=first, version=versions.get(first, mapping.record_version),
                      field_index=mapping.field_index, label=mapping.config["label"], columns=mapping.config["columns"],
                      mapping=mapping.config["mapping"])
    return results


def joint_results(db, project_id, versions=None, as_of=None, record_ids=None, mapping_id=None, alternative_control=""):
    """Frozen submission and explicitly bound execution scopes never borrow each other's rows."""
    mappings = [m for m in joint_mappings(db, project_id, as_of) if not mapping_id or m.id == mapping_id]
    if not mappings or record_ids is not None and not record_ids:
        return []
    tables = joint_tables(db, project_id, versions, record_ids)
    return [r for m in mappings for r in joint_calculations(
        m, match_tables(m, tables, subset=record_ids is not None), alternative_control)]


@router.post("/joint/preview")
def joint_preview(project_id: str, body: JointRequest, db: Session = Depends(session)):
    return joint_calculations(*prepare_joint(db, project_id, body))


@router.post("/joint")
def confirm_joint(project_id: str, body: JointRequest, db: Session = Depends(session)):
    from .analysis import enqueue, reconsider

    begin_write(db)
    get_owned(db, Project, project_id)
    request = body.model_dump(mode="json", exclude={"request_id"})
    route = f"joint-calculations:{project_id}"
    previous = replay(db, body.request_id, route, request)
    if previous:
        return previous
    saved, _ = prepare_joint(db, project_id, body)
    db.add(saved)
    db.flush()
    reason = f"mapping:joint:{saved.id}:{saved.version}"
    if body.mapping_id:
        reconsider(db, project_id, body.mapping_id, reason)
    enqueue(db, submitted_record(db, project_id, saved.record_id), reason=reason)
    result = {"id": saved.id, "version": saved.version}
    remember(db, body.request_id, route, request, result)
    db.commit()
    return result


@router.post("/joint/source")
def joint_source(project_id: str, body: JointSource, db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    mapping = db.get(CalculationMapping, body.mapping_id)
    if not mapping or mapping.project_id != project_id or mapping.field_index >= 0:
        raise HTTPException(404, "找不到跨表规则")
    submitted_record(db, project_id, mapping.record_id)
    tables = joint_tables(db, project_id, body.versions)
    if {t["record_id"]: t["version"] for t in tables} != body.versions:
        raise HTTPException(404, "原始版本已不可用")
    for result in joint_calculations(mapping, match_tables(mapping, tables, subset=True), body.alternative_control):
        if result["id"] == body.id and result["versions"] == body.versions:
            return result
    raise HTTPException(404, "计算编号或参与版本不一致")
