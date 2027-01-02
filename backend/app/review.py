"""Evidence selection, bounded model input and grounded output checks."""
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from .calculations import record_calculations
from .comparisons import comparisons
from .decisions import decision_context
from .questions import relevant_questions
from .models import Revision
from .schemas import record_text
from .research_state import IDENTIFIER, TEXT_FIELDS, FactType, authorized, basis, describe, live_links
from .services import view


def terms(text):
    return set(re.findall(r"[a-z0-9_-]+", text.lower()) + re.findall(r"(?=([\u4e00-\u9fff]{2}))", text))


def codes(text):
    return {s.casefold() for s in IDENTIFIER.findall(text)}


def candidates(records, current, links, query):
    """Give provenance priority over lexical overlap. Search two hops, including reverse paths."""
    text = {k: " ".join(r.get(f, "") for f in TEXT_FIELDS) for k, r in records.items()}
    ids = {k: codes(t) for k, t in text.items()}
    direct = set(records[current].get("predecessor_ids", []))
    for pair in links:
        a, b = pair["source"]["record_id"], pair["target"]["record_id"]
        if current in (a, b):
            direct.update((a, b))
    via = set()
    matches = ids[current] | codes(query)
    for k, r in records.items():
        if k in direct or current in r.get("predecessor_ids", []) or ids[k] & matches:
            via.update(r.get("predecessor_ids", []))
            via.update(ids[k] - matches)
    for pair in links:
        ends = {pair["source"]["record_id"], pair["target"]["record_id"]}
        if ends & (direct | via):
            via.update(ends)
    target = terms(text[current])
    extra = terms(query)
    ranking = []
    for k, r in records.items():
        overlap = terms(text[k])
        score = min(25, len(target & overlap)) + min(50, 10 * len(extra & overlap))
        reason = "相关内容"
        if k == current:
            score, reason = 1000, "触发记录"
        elif k in direct:
            score, reason = 500, "前序或本人确认的关系"
        elif k in via or ids[k] & via:
            score, reason = score + 165, "来源线索"
        elif ids[k] & matches:
            score, reason = score + 100, "同编号待核对"
        if ids[k] & (matches | via) and k != current and k not in direct:
            if re.search("来自|分装|来源|编号|别名|批次|制备|分成|取自|生成|归属", text[k]):
                score += 85
                reason = "对象来源待核对"
            if r["results"] and re.search(r"\d", r["results"]):
                score += 45
        if re.search("归档|目录|索引|整理", text[k]) and not r["results"] and k not in direct:
            score -= 70
        if r.get("thoughts") or r.get("next_steps"):
            score += 28
        if re.search(r"反例|相反|例外|未达|不符合|异常|排除|反而|放弃|暂缓|决定", text[k]):
            score += 32
        if query and (query in text[k] or ids[k] & codes(query)):
            score += 220
            reason = "定向补查"
        ranking.append((k, reason, score))
    return sorted(ranking, key=lambda x: -x[2])


def build_inputs(db, job, query=""):
    frozen = job.inputs.get("basis") or basis(db, job.project_id)
    rows = {r.id: r for r in db.scalars(authorized(db, job.project_id)) if r.id in frozen["versions"]}
    versions = frozen["versions"]
    records = {k: view(r) for k, r in rows.items() if versions[k] == r.version}
    # A superseded row is evidence for the original submission only. Never substitute a later edit.
    missing = rows.keys() - records.keys()
    if missing:
        for rev in db.scalars(select(Revision).where(Revision.record_id.in_(missing))):
            if rev.version == versions[rev.record_id] and rev.snapshot.get("project_id") == job.project_id:
                records[rev.record_id] = rev.snapshot
    live = {k: r.version for k, r in rows.items() if r.version == versions[k]}
    links = [link for link in live_links(db, job.project_id, live) if link["confirmed_at"] <= frozen["at"]]
    context = decision_context(db, rows[job.record_id], as_of=frozen["at"])
    context["questions"] = relevant_questions(db, rows[job.record_id], as_of=frozen["at"])[:5]
    joint = comparisons(db, job, frozen, records, context)
    rank = candidates(records, job.record_id, links, query)
    anchors = {c["record_id"] for c in joint[:10] if not c["contribution"]}
    rank.sort(key=lambda entry: (entry[0] != job.record_id, entry[0] not in anchors))
    deps = {item["id"] for group in context.values() for item in group if isinstance(item, dict) and "id" in item}
    deps.update(e["source_id"] for e in context["experiences"] if e.get("source_id"))
    for plan in context["plans"] + context["questions"]:
        deps.update(plan.get("source_ids", []))
        deps.update(plan.get("link_ids", []))
        deps.update(plan.get("dependency_ids", []))
    budget = 48000
    picked, sent, computed, seen = [], [], [], set()
    needles = codes(query + " " + " ".join(records[job.record_id][f] for f in TEXT_FIELDS))
    for k, reason, _ in rank:
        if len(sent) >= 12 or budget < 1200:
            break
        record = records[k]
        signature = tuple(record[f] for f in TEXT_FIELDS[1:])
        if any(signature) and signature in seen and reason not in ("前序或本人确认的关系", "定向补查"):
            continue
        seen.add(signature)
        alias = "R" + str(len(sent) + 1)
        picked.append({**record, "source_id": alias})
        fields = {f: record[f] for f in ("title", "version", "experiment_date")}
        entry = dict(fields, source_id=alias, current=k == job.record_id, selection=reason)
        tables = [{"label": f["label"], "columns": f["columns"]} for f in record.get("fields", [])
                  if f["type"] == "table" and f.get("value")]
        if tables:
            entry["tables"] = tables[:4]
        quota = min(budget, 14000 if entry["current"] else 6000)
        for field in ("results", "thoughts", "next_steps", "conditions", "plain_text"):
            content = record[field]
            if field == "plain_text" and record.get("fields"):
                content = record_text(record["body"], [f for f in record["fields"] if f["type"] != "table"])
            limit = quota if field == "plain_text" else min(quota, 2400 if entry["current"] else 1000)
            if len(content) > limit:
                lines = content.splitlines()
                lines.sort(key=lambda l: not (codes(l) & needles or (query and query in l)))
                content = "\n".join(lines)[:limit]
            entry[field] = content
            quota -= len(content)
            budget -= len(content)
        sent.append(entry)
        if k in live:
            for result in record_calculations(db, rows[k], as_of=frozen["at"]):
                summary = {f: result[f] for f in ("id", "mapping_id", "record_id", "version", "field_index",
                           "label", "group", "value", "unit", "n", "status", "passed", "threshold", "formula")}
                opposite = [{name: x[name] for name in ("key", "value", "rows")}
                            for x in result["samples"] if x.get("opposite")]
                computed.append(dict(summary, source_id=alias, rows=result["rows"][:50],
                                     opposite=opposite[:5], direction=result["direction"],
                                     issues=result["issues"][:5], conflicts=result["conflicts"][:5]))
    selected = {r["id"]: r["source_id"] for r in picked}
    # Only compact verified contributions cross the model boundary. All cells stay local.
    for calc in joint:
        anchor = job.record_id if job.record_id in calc["versions"] else calc["record_id"]
        if anchor in selected:
            computed.append(dict(calc, source_id=selected[anchor]))
    verified = []
    link_ids = []
    for link in links:
        a, b = link["source"], link["target"]
        if a["record_id"] in selected and b["record_id"] in selected:
            deps.add(link["id"])
            link_ids.append(link["id"])
            verified.append({"kind": link["kind"], "from": [selected[a["record_id"]], a["name"]],
                             "to": [selected[b["record_id"]], b["name"]]})
    trace = {"searched": [{"id": k, "title": records[k]["title"], "version": versions[k], "reason": reason}
                         for k, reason, _ in rank],
             "selected": list(selected), "lookup": query}
    return {"basis": frozen, "project": frozen["project"], "records": picked, "model_records": sent,
            "available_records": len(records), "trace": trace, "calculations": computed, "links": verified,
            "context": context, "dependencies": sorted(deps), "link_ids": link_ids}


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str
    field: Literal["title", "plain_text", "conditions", "results", "thoughts", "next_steps"]
    quote: str = Field(min_length=1, max_length=800)
    role: Literal["支持", "反例", "待核实", "归属", "条件"] = "支持"
    calculation_id: str = ""
    statement: str = Field(default="", max_length=500)


class Fact(Evidence):
    kind: FactType


class Finding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["goal_gap", "decision_review", "comparability", "missing_evidence"]
    title: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=1800)
    limitations: str = Field(min_length=1, max_length=1800)
    suggestion: str = Field(min_length=1, max_length=1800)
    evidence: list[Evidence] = Field(min_length=1, max_length=12)
    question_id: str = ""
    question_version: int = 0


class AnalysisResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    summary: str = Field(min_length=1, max_length=1800)
    findings: list[Finding] = Field(default_factory=list, max_length=3)
    question: str = Field(default="", max_length=300)
    facts: list[Fact] = Field(default_factory=list, max_length=30)
    lookup: str = Field(default="", max_length=100)


def numbers(text):
    return set(re.findall(r"(?<![A-Za-z])[-+]?\d+(?:\.\d+)?", IDENTIFIER.sub(" ", text)))


def readings(quote):
    # Keep a sample and its following table cells together, but never merge two samples.
    for line in re.split(r"[。；;\n]", quote):
        parts = re.split(r"[，,]", line)
        group = []
        for part in parts:
            if group and codes(part):
                yield " ".join(group)
                group = []
            group.append(part)
        yield " ".join(group)


def verified_limits(calculations):
    """State limitations from the selected calculations, without inferring material properties."""
    notes = []
    for calc in calculations:
        if calc["status"] != "ok":
            notes.append(calc["group"] + "待核对，" + "、".join(calc.get("issues", [])[:2]))
        if calc.get("varying"):
            notes.append(calc["group"] + "未固定或待核对的条件包括" + "、".join(calc["varying"]))
        if calc.get("opposite"):
            names = "、".join(o["key"] for o in calc["opposite"])
            notes.append(calc["group"] + "存在反向样本，见" + names)
    notes.append("配对结果只能描述当前样本的差异，尚不能确定原因。备选对照不改变原判据"
                 if any(c.get("alternative_control") for c in calculations)
                 else "当前数据不能独立证明因果关系")
    return "。".join(dict.fromkeys(notes))[:1799] + "。"


def validate_findings(raw, inputs):
    result = AnalysisResult.model_validate(raw)
    records = {row["source_id"]: row for row in inputs["records"]}
    sent = {row["source_id"]: row for row in inputs["model_records"]}
    calculations = {c["id"]: c for c in inputs.get("calculations", [])}

    def check(ref, missing=False):
        row = records.get(ref.source_id)
        if (not row or not ref.quote.strip() or ref.quote not in row[ref.field]
                or ref.quote not in sent[ref.source_id].get(ref.field, "")):
            raise ValueError("引用不在本次核对的版本和范围内")
        if ref.calculation_id:
            calc = calculations.get(ref.calculation_id)
            if not calc or calc["source_id"] != ref.source_id or (calc["status"] != "ok" and not (missing and calc.get("joint"))):
                raise ValueError("计算与引用记录不匹配或仍有缺项")
            if calc.get("joint"):
                if (ref.statement != calc["statement"] or calc["versions"].get(row["id"]) != row["version"]
                        or not calc["versions"].items() <= inputs["basis"]["versions"].items()):
                    raise ValueError("联合计算的对象、方向、展示值、单位或版本有误，请逐字复制 statement")
        elif ref.statement:
            raise ValueError("缺少计算编号")

    for fact in result.facts:
        check(fact)
        if fact.kind in ("实测", "已执行") and describe(fact.quote, fact.field) in ("拟执行", "待验证假设", "AI 建议"):
            raise ValueError("待验证内容不能作为实测或执行事实")
    supported = set()
    for finding in result.findings:
        sources, quotes = set(), []
        joint, question = [], None
        if finding.question_id or finding.question_version:
            question = next((q for q in inputs["context"]["questions"]
                             if q["id"] == finding.question_id and q["version"] == finding.question_version), None)
            if not question:
                raise ValueError("引用的研究问题不在本轮范围内")
            quotes.extend([question["question"], *question["desired"], *(e["quote"] for e in question["evidence"])])
        for ref in finding.evidence:
            check(ref, finding.kind == "missing_evidence")
            sources.add(ref.source_id)
            quotes.append(ref.quote)
            if ref.calculation_id:
                calc = calculations[ref.calculation_id]
                if calc.get("joint"):
                    joint.append(calc)
                    quotes.append(calc["statement"])
                quotes.append(" ".join(str(calc[k]) for k in ("group", "value", "unit", "n", "threshold")))
        if "R1" not in sources or (finding.kind == "decision_review" and len(sources) < 2
                                   and not any(len(c["versions"]) > 1 for c in joint) and not finding.question_id):
            raise ValueError("提醒缺少当前记录或历史依据")
        narrative = "。".join([finding.title, finding.reason, finding.limitations, finding.suggestion])
        if not finding.question_id and re.search(r"(?:此前|之前|先前|你|您).{0,5}已?保存.{0,5}问题", narrative):
            raise ValueError("请引用本人保存的问题编号与版本")
        if re.search(r"(?<!未)(?<!不能)(?<!不足以)(?<!不)(?:已|足以|可以|明确|完全|充分|直接)?(?:证实|证明|确定了|确认了)(?:了|其)?[^。；，]{0,25}(?:机理|机制|导致|引起|因果|原因)|唯一原因|必然导致|是由.+引起|(?:机理|机制|因果关系)(?:已|已经|被|得到|了|获得|充分|明确)*(?:证实|证明|确定|成立)", narrative):
            raise ValueError("不能把关联写成已证实的因果机制")
        if joint:
            if not any(c["source_id"] == "R1" for c in joint):
                raise ValueError("请同时引用当前提交参与的联合计算")
            for calc in joint:
                narrative = narrative.replace(calc["statement"], "")
                if calc["control"]:
                    # The exact pair is a label too. Never strip the reverse order or an uncited pair.
                    pair = re.escape(calc["source_group"]) + r"\s*−\s*" + re.escape(calc["control"])
                    narrative = re.sub(pair, "", narrative)
            if numbers(narrative) or re.search(r"百分点|[%％]|高于|低于|大于|小于|显著|增加了|下降了|上升了|降低了|优于|劣于|[−><=]", narrative):
                raise ValueError("联合计算的方向和数值由程序显示，请勿在解释中另写数值或比较方向")
        elif (finding.kind in ("comparability", "decision_review") and not finding.question_id
              and any(c.get("joint") and c["source_id"] == "R1" for c in calculations.values())):
            raise ValueError("涉及跨表比较时须引用本次计算编号和对应 statement")
        cited = " ".join(quotes)
        allowed = numbers(cited)
        if not numbers(narrative) <= allowed or not codes(narrative) <= codes(cited):
            raise ValueError("数字或对象未绑定到引用依据")
        measured = [part for q in quotes for part in readings(q) if len(codes(part)) <= 1]
        for sentence in re.split(r"[。；\n，,]", narrative):
            objects = codes(sentence)
            for value in numbers(sentence):
                if not objects:
                    continue
                measuring = [q for q in measured if value in numbers(q)]
                for obj in objects:
                    if any(obj in codes(q) for q in measuring):
                        continue
                    # A reading and its ownership may be documented in separate records.
                    if not any(ref.role == "归属" and obj in codes(ref.quote)
                               and any(codes(q) & codes(ref.quote) for q in measuring) for ref in finding.evidence):
                        raise ValueError("引用的对象和读数未对应，需核对归属")
        supported.update(allowed)
        if joint:
            finding.limitations = verified_limits(joint)
        elif question:
            missing = "、".join(question["missing"])
            covered = "、".join(question["covered"])
            finding.limitations = (("已安排" + covered + "。" if covered else "") +
                                   ("当前计划仍缺" + missing + "。" if missing else "请核对原问题与新计划的关系。") +
                                   "计划中的安排不能当作已经完成的测量。")
    if not numbers(result.summary) <= supported:
        raise ValueError("摘要含未核对的数字")
    return result
