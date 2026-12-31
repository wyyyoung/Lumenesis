"""Local, project-specific scoring of research records. No model API or worker required."""
import re

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import session
from .models import InsightModel, Project, Record, WORKSPACE_ID
from .schemas import InsightCorrection, field_lines, plain_text
from .services import begin_write, check_version, get_owned

router = APIRouter(prefix="/projects/{project_id}/insights")
BASE = {"relevance": 0.30, "evidence": 0.30, "reproducibility": 0.20, "insight": 0.20}
PREVIEW = ("title", "experiment_date", "kind", "status", "plain_text", "conditions", "results", "thoughts", "next_steps",
           "fields", "predecessor_ids")
PLAN = r"下一步|接下来|后续|计划|准备|拟用|待核|打算|将要"
METHOD = r"步骤|设置|采用|控制|温度|浓度|对照组|重复|每次|取样|搅拌|加入|℃"


def terms(text):
    words = set(re.findall(r"[a-z][a-z0-9_-]+", text.lower()))
    for group in re.findall(r"[\u3400-\u9fff]+", text):
        words.update(group[i:i + 2] for i in range(len(group) - 1))
    return words - {"课题", "实验", "记录", "研究", "目标", "方法", "分析", "观察", "结果", "数据", "测试"}


def project_terms(project):
    return terms(" ".join([project.name, project.description, project.goal, project.criteria]))


def filled(text):
    lines = []
    for sentence in re.split(r"(?<=[。！？；])|[\r\n]", text):
        value = re.split(r"[：:]", sentence, maxsplit=1)[-1].rstrip("。！？；").strip()
        if not re.fullmatch(r"[-_…\s]*|待填(?:写)?|待补充|待测|暂无|TBD", value, re.I):
            lines.append(sentence.strip())
    return lines


def completed(lines):
    comparison = r"(?:未达|达到|低于|高于|符合|超出|超过|不及|偏离)预期"
    future = PLAN + r"|假设|可能|推测|预期"
    return [line for line in lines if not re.search(future, re.sub(comparison, "", line))]


def paragraphs(node):
    # Ignore outline headings even when a template contains words like “结果” or “下一步”.
    if node["type"] in ("paragraph", "codeBlock"):
        yield from filled(plain_text(node))
    else:
        for child in node.get("content", []):
            yield from paragraphs(child)


def quote(text):
    return "「" + text[:42] + ("…" if len(text) > 42 else "") + "」"


def evaluate(record, keywords):
    body = list(paragraphs(record.body))
    readings, parameters = set(), set()
    for field in record.fields:
        lines = filled("\n".join(field_lines([field])))
        body.extend(lines)
        if re.search(METHOD + r"|湿度|时长|条件|仪器", field["label"]):
            parameters.update(lines)
        elif field["type"] in ("number", "table") and not re.search(r"编号|批号|日期|目标", field["label"]):
            readings.update(line for line in lines if re.search(r"：\s*[+-]?\.?\d", line))
    conditions, results, thoughts, steps = [filled(getattr(record, key)) for key in ("conditions", "results", "thoughts", "next_steps")]
    content = body + conditions + results + thoughts + steps
    overlap = keywords & terms(" ".join([record.title, *content])) if content else set()
    relevance = round(100 * min(1, len(overlap) / min(4, len(keywords)))) if keywords else 0
    common = sorted(overlap, key=lambda word: (-len(word), word))[:4]
    connection = "与课题资料共有词组" + "、".join(map(quote, common)) if common else "未检出与课题资料重合的关键词"

    excerpts = {}

    def cues(key, structured, sentences, pattern, extra=()):
        matches = [line for line in sentences if line in extra or re.search(pattern, line)]
        if not structured and matches:
            excerpts[key] = matches[0][:200]
        return structured + matches

    actual = completed(body)
    measured = r"测得|实测|观察到|结果[为显：:]|读数|呈现|出现|未见|未达|变化|升高|下降|稳定|成功|失败|阴性|阳性|\d\s*%"
    observations = cues("results", completed(results), actual, measured, readings)
    evidence = 0
    finding = "未检出已填写的结果或正文中的观察描述"
    if observations:
        text = " ".join(observations)
        number = bool(re.search(r"\d", text))
        comparison = bool(re.search(r"比较|相比|对照|高于|低于|变化|差异|提高|增加|减少|升高|下降|持平|未达|达到|阴性|阳性", text))
        evidence = 50 + 25 * number + 25 * comparison
        finding = "观察" + quote(observations[0]) + ("，含数值" if number else "") + ("，含比较或判定" if comparison else "")

    methods = cues("conditions", completed(conditions), actual, METHOD, parameters)
    reproducibility = 0
    procedure = "未检出实验条件或操作细节"
    if methods:
        text = " ".join(methods)
        parameter = bool(re.search(r"\d", text))
        control = bool(re.search(r"对照|控制|相同|重复|复测|平行|随机|盲法", text))
        reproducibility = 40 + 30 * parameter + 30 * control
        procedure = "条件" + quote(methods[0]) + ("，含数值" if parameter else "") + ("，涉及控制或重复" if control else "")

    explanations = cues("thoughts", thoughts, body, r"可能|推测|假设|提示|怀疑|原因|由于|意味着|不确定")
    plans = cues("next_steps", steps, body, PLAN)
    action = bool(re.search(r"测|验证|对照|比较|对比|确认|增加|调整|排查|核对|观察|重复|收集|补充", " ".join(plans)))
    insight = 45 * bool(explanations) + 40 * bool(plans) + 15 * action
    ideas = (["解释" + quote(explanations[0])] if explanations else []) + (["下一步" + quote(plans[0])] if plans else [])
    factors = {"relevance": relevance, "evidence": evidence, "reproducibility": reproducibility, "insight": insight}
    return factors, [connection, finding, procedure, "，".join(ideas) or "未检出解释或下一步计划"], excerpts


def predict(factors, weights, bias):
    if not any(factors.values()):
        return 0
    return max(0, min(100, round(sum(weights[key] * value for key, value in factors.items()) + bias)))


def fit(samples):
    # Refit from the same prior using the residuals of the base predictions.
    # Centering features preserves the weight sum. Two prior samples damp sparse feedback.
    weights = BASE.copy()
    bias = 0
    for sample in samples:
        factors = sample["factors"]
        error = sample["score"] - predict(factors, BASE, 0)
        mean = sum(factors.values()) / len(factors)
        for key, value in factors.items():
            weights[key] += error * (value - mean) / (10000 * (len(samples) + 2))
        bias += error / (len(samples) + 2)
    weights = {key: max(0.05, weight) for key, weight in weights.items()}
    total = sum(weights.values())
    return {key: round(weight / total, 6) for key, weight in weights.items()}, round(max(-15, min(15, bias)), 2)


def project_model(db, project_id):
    return db.get(InsightModel, project_id) or InsightModel(project_id=project_id, version=1, weights=BASE, bias=0, feedback={})


def current_feedback(model, project, record):
    sample = model.feedback.get(record.id)
    if not sample or sample["project_version"] != project.version:
        return {}
    submitted = sample.get("status") == "draft" and record.status == "submitted" and sample["record_version"] + 1 == record.version
    return sample if submitted or sample["record_version"] == record.version else {}


def snapshot(db, project, model):
    keywords = project_terms(project)
    query = select(Record).where(Record.project_id == project.id, Record.workspace_id == WORKSPACE_ID)
    items = []
    for record in db.scalars(query.order_by(Record.experiment_date.desc(), Record.updated_at.desc(), Record.id)):
        factors, reasons, excerpts = evaluate(record, keywords)
        predicted = predict(factors, model.weights, model.bias)
        feedback = current_feedback(model, project, record)
        items.append({**{key: getattr(record, key) for key in PREVIEW}, "record_id": record.id, "record_version": record.version,
                      "factors": factors, "reasons": reasons, "excerpts": excerpts, "agent_score": predicted, "manual_score": feedback.get("score"),
                      "original_agent_score": feedback.get("original_agent_score"), "score": feedback.get("score", predicted)})
    return {"project_id": project.id, "project_version": project.version, "model_version": model.version,
            "weights": model.weights, "bias": model.bias, "items": items}


@router.get("")
def project_insights(project_id: str, db: Session = Depends(session)):
    db.connection().exec_driver_sql("BEGIN")
    project = get_owned(db, Project, project_id)
    return snapshot(db, project, project_model(db, project_id))


@router.patch("/{record_id}")
def correct_score(project_id: str, record_id: str, body: InsightCorrection, db: Session = Depends(session)):
    begin_write(db)
    project = get_owned(db, Project, project_id)
    record = get_owned(db, Record, record_id)
    if record.project_id != project.id:
        raise HTTPException(404, "该课题中没有这条记录")
    model = project_model(db, project.id)
    check_version(project, body.expected_project_version)
    check_version(record, body.expected_version)
    check_version(model, body.expected_model_version)
    previous = current_feedback(model, project, record)
    if previous.get("score") != body.score:
        factors, _, _ = evaluate(record, project_terms(project))
        original = previous.get("original_agent_score", predict(factors, model.weights, model.bias))
        model.feedback = {**model.feedback, record.id: {"record_version": record.version, "project_version": project.version,
                          "status": record.status, "factors": factors, "original_agent_score": original, "score": body.score}}
        model.weights, model.bias = fit(model.feedback.values())
        model.version += 1
        db.add(model)
    result = snapshot(db, project, model)
    db.commit()
    return result
