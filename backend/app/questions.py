"""Only explicitly saved questions can participate in a later plan review."""
import re
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy.orm import Session

from .database import session
from .decisions import Write, history, reject, start, submitted, versions
from .models import AnalysisJob, Notification, Project, Tracking, WORKSPACE_ID
from .research_state import IDENTIFIER, TEXT_FIELDS, live_links
from .services import get_owned

router = APIRouter(prefix="/projects/{project_id}/questions")
STALE = "发现或依据已变化，请核对最新记录后再保存。"


class Question(Write):
    notification_id: str = ""
    question: str = ""
    desired: list[Annotated[str, Field(max_length=100)]] | None = Field(default=None, max_length=12)
    indices: list[int] | None = Field(default=None, min_length=1, max_length=12)
    status: Literal["active", "resolved", "withdrawn"] = "active"


def origin(db, project_id, notification_id, rows):
    """Re-read the actual evidence. Never trust a client quote, version, or calculated value."""
    notice = db.get(Notification, notification_id)
    if (not notice or notice.project_id != project_id or notice.workspace_id != WORKSPACE_ID
            or notice.validity != "valid" or notice.record_id not in rows):
        return None
    evidence, dependencies, links = [], set(), set()
    for i, ref in enumerate(notice.evidence):
        dependencies.update(ref.get("dependencies", []))
        links.update(ref.get("link_ids", []))
        row = rows.get(ref["record_id"])
        if (not row or row.version != ref["version"] or ref["field"] not in TEXT_FIELDS
                or ref["quote"] not in getattr(row, ref["field"])):
            return None
        entry = {k: ref[k] for k in ("record_id", "version", "role", "field", "quote")}
        calc = ref.get("calculation")
        if ref.get("calculation_id") or calc:
            if not calc or calc["id"] != ref.get("calculation_id"):
                return None
            if calc.get("joint"):
                from .calculations import joint_results
                if any(key not in rows or rows[key].version != v for key, v in calc["versions"].items()):
                    return None
                results = joint_results(db, project_id, mapping_id=calc["mapping_id"],
                                        alternative_control=calc.get("alternative_control", ""))
            else:
                from .calculations import record_calculations
                results = record_calculations(db, row, calc["mapping_id"])
            result = next((r for r in results if r["id"] == calc["id"] and r["status"] == calc["status"]), None)
            if not result or (result["status"] != "ok" and notice.kind != "missing_evidence"):
                return None
            dependencies.add(result["mapping_id"])
            keys = ("id", "mapping_id", "mapping_version", "group", "value", "unit", "n", "formula", "status",
                    "direction", "threshold", "joint", "versions", "alternative_control", "original_control",
                    "source_group", "control", "target_time", "base_time")
            summary = {k: result[k] for k in keys if k in result}
            summary.update({k: calc[k] for k in ("fixed", "varying", "opposite", "opposite_count") if k in calc})
            summary["metric"] = result["mapping"]["value"]
            if result["status"] != "ok":
                summary.update(value=None, issues=result["issues"][:5])
            entry.update(calculation_id=calc["id"], calculation=dict(summary, record_id=row.id, version=row.version))
        evidence.append(dict(entry, index=i, title=row.title))
    if evidence:
        return dict(notification_id=notice.id, title=notice.title, reason=notice.reason,
                    limitations=notice.limitations, suggestion=notice.suggestion, evidence=evidence,
                    dependency_ids=sorted(dependencies), link_ids=sorted(links))


def selection(data, indices):
    refs = [ref for ref in data["evidence"] if indices is None or ref["index"] in indices]
    if indices is not None and len(refs) != len(indices):
        reject("请核对选择的依据。", 422)
    sources = {ref["record_id"] for ref in refs}
    for ref in refs:
        sources.update(ref.get("calculation", {}).get("versions", {}))
    return dict(evidence=refs, source_ids=sorted(sources),
                dependency_ids=data["dependency_ids"], link_ids=data["link_ids"])


def citations(refs):
    return [{k: ref[k] for k in ("record_id", "version", "calculation_id") if k in ref}
            | {k: v for k, v in ref.get("calculation", {}).items()
               if k in ("mapping_id", "mapping_version", "versions", "alternative_control")} for ref in refs]


def current(db, project_id):
    return versions(history(db, project_id, "question"), "question")


def details(db, item, rows):
    c = item.content
    data = origin(db, item.project_id, c["notification_id"], rows)
    evidence = selection(data, c["indices"]) if data and max(c["indices"]) < len(data["evidence"]) else None
    if not evidence or citations(evidence["evidence"]) != c["citations"]:
        evidence = dict(evidence=[], source_ids=[])
    return dict(id=item.id, version=item.version, question=c["question"], desired=c["desired"],
                notification_id=c["notification_id"], **evidence)


def require_question(db, project_id, question_id, question_version):
    get_owned(db, Project, project_id)
    item = current(db, project_id).get(question_id)
    if not item or item.version != question_version or item.content["status"] != "active":
        reject("问题已变更或已关闭，请核对最新版本。")
    question = details(db, item, submitted(db, project_id))
    if not question["evidence"]:
        reject(STALE)
    return question


@router.get("/origin/{notification_id}")
def preview(project_id: str, notification_id: str, db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    data = origin(db, project_id, notification_id, submitted(db, project_id))
    if not data:
        reject(STALE)
    job = db.get(AnalysisJob, db.get(Notification, notification_id).job_id)
    question = job.result.get("question") or data["suggestion"] or data["title"]
    del data["dependency_ids"], data["link_ids"]
    return dict(data, question=question, desired=suggest(question + "。" + data["suggestion"]))


@router.post("")
def save_question(project_id: str, body: Question, db: Session = Depends(session)):
    _, save, previous = start(db, project_id, body, "question")
    if previous:
        return previous
    items = current(db, project_id)
    if body.id:
        old = items[str(body.id)].content
        if old["status"] != "active":
            reject("问题已关闭，请先刷新。")
        if body.status != "active":
            return save(dict(old, status=body.status))
        if body.notification_id and body.notification_id != old["notification_id"]:
            reject("不能更换来源发现。")
        identifier = old["notification_id"]
        indices = old["indices"] if body.indices is None else body.indices
    else:
        identifier, indices = body.notification_id, body.indices
        if any(it.content["status"] == "active" and it.content["notification_id"] == identifier
               and it.content["question"] == body.question for it in items.values()):
            reject("此问题已保存，请在“研究问题与判断”中查看。")
    if body.status != "active" or not body.question or not identifier:
        reject("请选择发现并填写研究问题。", 422)
    data = origin(db, project_id, identifier, submitted(db, project_id))
    if not data:
        reject(STALE)
    refs = selection(data, indices)["evidence"]
    desired = suggest(body.question) if body.desired is None else body.desired
    return save(dict(status="active", notification_id=identifier, question=body.question,
                     desired=list(dict.fromkeys(x for x in desired if x)),
                     indices=[ref["index"] for ref in refs], citations=citations(refs)))


# These are candidate phrases for researcher review, never new project rules.
CONTROL = re.compile(r"(?:空白|阴性|阳性|平行|同批|基线|未处理|溶剂|独立)对照|对照组|基线|独立重复")
SPLIT = re.compile(r"[\s，。；、：？！,.!?;:（）()]+|是否|能否|影响|需要|缺少|补充|安排|应当|进行|"
                   r"计划|准备|验证|记录|检测|测量|测定|观察|比较|对比|补测|复测|测|考察|分析|不同|变化|"
                   r"及|与|和|在|下|的|对|为|了|拟|将|或|有|并|吗")
METRIC = re.compile(r"[\w-]{1,10}(?:率|量|度|值|比|时间|时长|强度|误差|指数|寿命)$")
PLAN = re.compile(r"计划|拟|打算|将要|准备|下一步|方案|待测|补测|复测")


def suggest(text):
    controls = CONTROL.findall(text)
    metrics = [word for word in SPLIT.split(text) if METRIC.fullmatch(word)]
    return list(dict.fromkeys(controls + metrics))[:12]


def planned(term, text):
    # A negated control or a question about adding it is not an arrangement.
    word = term.casefold()
    return any(word in clause and not re.search(
        r"不设|不做|不测|未|取消|无|缺|不含|不安排|暂缓|是否|待定|不加|省略|[?？]", clause.replace(word, ""))
        for clause in re.split("[，。；,;\n]|并|但|同时|而且", text))


def match(question, row, rows, links, as_of):
    cutoff = min(row.updated_at, as_of or row.updated_at)
    if not question["evidence"] or question["created_at"] > cutoff or row.id in question["source_ids"]:
        return None
    body = "\n".join((row.plain_text, row.thoughts, row.results))
    task = "\n".join([row.next_steps, *(clause for clause in re.split("[。；;\n]", body) if PLAN.search(clause))])
    if PLAN.search(row.title):
        task += "\n" + row.plain_text
    if not task.strip() and not PLAN.search(row.conditions):
        return None
    task = task.casefold()
    text = "\n".join((row.title.casefold(), row.conditions.casefold(), task))
    sources = set(question["source_ids"])
    relations = [link["id"] for link in links if link["confirmed_at"] <= cutoff and
                 {link["source"]["record_id"], link["target"]["record_id"]} - sources == {row.id}]
    covered = [word for word in question["desired"] if planned(word, task + "\n" + row.conditions.casefold())]
    missing = [word for word in question["desired"] if word not in covered]
    if covered and not missing:
        return None

    # Require two independent anchors, or an explicit relation plus a specific task.
    # A shared topic, generic control, or the title alone is insufficient.
    fields = ("metric", "source_group", "control", "target_time", "base_time")
    indicators = [ref["calculation"][k] for ref in question["evidence"] for k in fields
                  if ref.get("calculation", {}).get(k)]
    focus = "\n".join([question["question"], *question["desired"], *indicators]).casefold()
    material = "\n".join([focus, *(ref["quote"] for ref in question["evidence"]),
                          *(rows[key].conditions for key in sources)]).casefold()
    codes = set(IDENTIFIER.findall(text))
    words = [*IDENTIFIER.findall(material), *SPLIT.split(material), *(w.casefold() for w in covered)]
    hits = []
    for word in sorted(set(words), key=lambda w: (-len(w), w)):
        if (2 <= len(word) <= 24 and word in text and not CONTROL.fullmatch(word)
                and (not IDENTIFIER.fullmatch(word) or word in codes)
                and word not in ("实验", "样品", "数据", "结果", "处理", "条件", "材料", "重复", "测试", "研究", "空白", "对照")
                and not any(word in hit for hit in hits)):
            hits.append(word)
    related = bool(relations or sources.intersection(row.predecessor_ids))
    if len(hits) < (1 if related else 2) or not any(w in task and (related or w in focus) for w in hits):
        return None
    return dict(current_id=row.id, current_version=row.version, matched=hits[:6],
                link_ids=sorted(set(question["link_ids"] + relations)), covered=covered, missing=missing)


def relevant_questions(db, row, as_of=None):
    if row.workspace_id != WORKSPACE_ID or not row.project_id or row.status != "submitted":
        return []
    grant = db.get(Tracking, row.project_id)
    if not grant or not grant.enabled:
        return []
    candidates = [item for item in current(db, row.project_id).values() if item.content["status"] == "active"
                  and item.created_at <= row.updated_at and (not as_of or item.created_at <= as_of)]
    if not candidates:
        return []
    get_owned(db, Project, row.project_id)
    rows = submitted(db, row.project_id)
    links = live_links(db, row.project_id, {k: r.version for k, r in rows.items()})
    result = []
    for item in reversed(candidates):
        question = dict(details(db, item, rows), created_at=item.created_at)
        found = match(question, row, rows, links, as_of)
        if found:
            result.append(dict(question, **found))
    return result


@router.get("")
def list_questions(project_id: str, db: Session = Depends(session)):
    get_owned(db, Project, project_id)
    items = current(db, project_id)
    if not items:
        return []
    plans = history(db, project_id, "plan")
    rows = submitted(db, project_id)
    grant = db.get(Tracking, project_id)
    links = live_links(db, project_id, {k: r.version for k, r in rows.items()})
    result = []
    for item in reversed(items.values()):
        question = dict(details(db, item, rows), status=item.content["status"], author=item.author,
                        project_id=project_id, created_at=item.created_at)
        question["plans"] = [dict(id=p.id, version=p.version, confirmed=p.content["confirmed"],
                                  question_version=p.content["question_version"])
                             for p in plans if p.content.get("question_id") == item.id]
        question["matches"] = []
        if grant and grant.enabled and question["status"] == "active" and question["evidence"]:
            for row in rows.values():
                found = match(question, row, rows, links, None)
                if found:
                    question["matches"].append(dict(found, title=row.title))
        result.append(question)
    return result
