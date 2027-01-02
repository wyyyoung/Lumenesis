import json
from copy import deepcopy

import pytest

from app import worker
from app.review import validate_findings
from test_api import client
from test_decisions import edit, post, record
from test_joint_calculations import ref, table


def readings(prefix, group, values, temperature="常温", unit="g"):
    return [table("称重", "编号 来源 组别 温度 重量 单位",
                  *[[prefix + str(i), key, group, temperature, str(v), unit]
                    for i, (v, key) in enumerate(zip(values, ["东", "南", "北"]))])]


def setup_comparison(api, factory, monkeypatch):
    monkeypatch.setattr(worker, "SessionLocal", factory)
    pid = post(api, "projects", name="材料试验", goal="比较涂层与空白的重量，固定温度")["id"]
    original = record(api, pid, title="原对照", fields=readings("P", "空白", [1, 2, 1], "低温"))
    alternative = record(api, pid, title="旧存样本", fields=readings("Q", "薄膜", [4, 6, 3]))
    wrong = record(api, pid, title="其他单位", fields=readings("X", "异单位", [1, 2, 3], unit="mg"))
    mapping = dict(entity="编号", value="重量", unit="g", unit_column="单位", pair="来源", group="组别",
                   control="空白", operation="mean", mode="source")
    post(api, f"projects/{pid}/calculations/joint", mapping=mapping,
         readings=[ref(original), ref(alternative), ref(wrong)])
    for index in range(14):
        record(api, pid, title="归档", thoughts=f"例外，暂缓处理第{index}批")
    assert api.patch(f"/api/v1/projects/{pid}/tracking", json={"enabled":True,"expected_version":0}).is_success
    first = worker.claim()
    worker.finish(first["id"], first["token"], raw={"summary":"核对完成"})
    latest = record(api, pid, title="涂层称重", fields=readings("S", "涂层", [10, 5, 8]))
    job = worker.claim()
    return pid, original, alternative, latest, job


def response(inputs):
    calc = inputs["calculations"][0]
    return {"summary": "可优先复核同温条件", "findings": [{
        "kind": "comparability", "title": "同温条件值得再比较",
        "reason": "原对照的温度不同，同温配对可以减少温度差异。",
        "limitations": "存在相反的样本，尚不能确定原因。", "suggestion": "复查反例的材料批次。",
        "evidence": [{"source_id":"R1", "field":"title", "quote":inputs["records"][0]["title"],
                      "calculation_id":calc["id"], "statement":calc["statement"]}]}]}


def test_pair_before_text_selection_and_grounded_claim(client, monkeypatch):
    api, factory = client
    pid, original, alternative, latest, job = setup_comparison(api, factory, monkeypatch)
    inputs = job["inputs"]
    assert inputs["available_records"] == 18 and len(inputs["records"]) == 12
    first = inputs["calculations"][0]
    assert first["statement"] == "涂层 − 薄膜 = 3.3333 g（n=3）"
    assert first["original_control"] == "空白" and first["alternative_control"] == "薄膜"
    assert first["opposite"] == [{"key": "南", "value": -1}]
    assert "温度" in first["fixed"] and "目标" in first["contribution"]
    assert first["versions"] == {r["id"]: r["version"] for r in (alternative, latest)}
    assert not any(c["alternative_control"] == "异单位" for c in inputs["calculations"])
    sent = json.dumps(worker.model_payload(inputs), ensure_ascii=False)
    assert "编号：" not in sent and "Q0" not in sent and "cells" not in sent
    valid = response(inputs)
    validate_findings(valid, inputs)
    selected = deepcopy(valid)
    del selected["findings"][0]["evidence"]
    selected["findings"][0]["references"] = ["C1"]
    invalid = deepcopy(selected)
    invalid["findings"][0]["references"] = ["C9999"]
    with pytest.raises(ValueError):
        validate_findings(worker.bind_references(invalid, inputs), inputs)
    bound = validate_findings(worker.bind_references(selected, inputs), inputs)
    citation = bound.findings[0].evidence[0]
    assert citation.statement == first["statement"] and citation.calculation_id == first["id"]
    assert citation.quote == latest["title"] and citation.source_id == "R1"
    assert "反向样本" in bound.findings[0].limitations and "南" in bound.findings[0].limitations
    named = deepcopy(valid)
    named["findings"][0]["reason"] = "涂层−薄膜这一比较控制了温度。"
    validate_findings(named, inputs)
    for claim in ("涂层 − 薄膜 = 3.3333 mg（n=3）", "薄膜 − 涂层 = 3.3333 g（n=3）",
                  "涂层 − 空白 = 3.3333 g（n=3）", "涂层 − 薄膜 = 33.33 g（n=3）"):
        wrong = deepcopy(valid)
        wrong["findings"][0]["evidence"][0]["statement"] = claim
        with pytest.raises(ValueError):
            validate_findings(wrong, inputs)
    for claim in ("已证实涂层作用机制", "因果机制已经被证实", "涂层比薄膜高 3.3333 mg",
                  "薄膜高于涂层", "薄膜−涂层这一比较控制了温度。", "你此前保存的问题已经解决"):
        wrong = deepcopy(valid)
        wrong["findings"][0]["reason"] = claim
        with pytest.raises(ValueError):
            validate_findings(wrong, inputs)
    worker.finish(job["id"], job["token"], raw=valid)
    notice = lambda: api.get("/api/v1/notifications?record_id="+latest["id"]).json()[0]
    assert notice()["validity"] == "valid"
    saved = notice()["evidence"][0]["calculation"]
    stored = api.get("/api/v1/analysis/jobs?record_id="+latest["id"]).json()[0]["result"]
    evidence = stored["findings"][0]["evidence"][0]
    assert evidence["record_id"] == latest["id"] and evidence["calculation"] == saved
    assert "snapshot" not in evidence
    source = {k: saved[k] for k in ("id","mapping_id","versions","alternative_control")}
    path = f"/api/v1/projects/{pid}/calculations/joint/source"
    assert api.post(path, json=source).json()["samples"][0]["cells"]
    edit(api, original, fields=readings("P", "空白", [8, 1, 2], "低温"))
    assert notice()["validity"] == "valid"
    edit(api, alternative, fields=readings("Q", "薄膜", [12, 6, 5]))
    assert notice()["validity"] == "stale"
    assert api.post(path, json=source).json()["value"] == pytest.approx(10/3)
    rechecked = [worker.claim() for _ in range(3)]
    new = next(j["inputs"] for j in rechecked if j and j["inputs"]["records"][0]["id"] == latest["id"])
    assert new["calculations"][0]["value"] == 0 and new["calculations"][0]["id"] != first["id"]


def test_late_response_and_saved_question_withdrawal(client, monkeypatch):
    api, factory = client
    pid, _, alternative, latest, job = setup_comparison(api, factory, monkeypatch)
    worker.finish(job["id"], job["token"], raw=response(job["inputs"]))
    notice = api.get("/api/v1/notifications").json()[0]
    path = f"projects/{pid}/questions"
    question = post(api, path, notification_id=notice["id"], question="涂层的重量是否受温度影响？",
                    desired=["空白对照","重量"])
    task = record(api, pid, title="新安排", next_steps="计划测量涂层的重量")
    review = worker.claim()
    recovered = review["inputs"]["context"]["questions"][0]
    assert recovered["missing"] == ["空白对照"] and recovered["covered"] == ["重量"]
    assert alternative["id"] in recovered["source_ids"]
    raw = {"summary":"需补对照","findings":[dict(kind="missing_evidence",title="补充对照", reason="已覆盖重量",
           limitations="缺少对照",suggestion="核对空白对照",question_id=question["id"],question_version=1,
           evidence=[dict(source_id="R1",field="title",quote=task["title"])])]}
    worker.finish(review["id"],review["token"],raw=raw)
    alerts = lambda: api.get("/api/v1/notifications?record_id="+task["id"]).json()
    assert alerts()[0]["evidence"][0]["question"]["version"] == 1
    assert "已安排重量" in alerts()[0]["limitations"] and "仍缺空白对照" in alerts()[0]["limitations"]
    record(api, pid, title="另一安排", next_steps="计划测量涂层的重量")
    late = worker.claim()
    post(api, path, id=question["id"], expected_version=1, status="withdrawn")
    worker.finish(late["id"], late["token"], raw=raw)
    assert alerts()[0]["validity"] == "stale"
    assert not worker.claim()["inputs"]["context"]["questions"]
    assert len(api.get("/api/v1/notifications").json()) == 2


def test_added_pairs_invalidate_the_calculation_and_its_followup(client, monkeypatch):
    api, factory = client
    pid, _, _, latest, job = setup_comparison(api, factory, monkeypatch)
    worker.finish(job["id"], job["token"], raw=response(job["inputs"]))
    path = "/api/v1/notifications"
    original = api.get(path).json()[0]
    question = post(api, f"projects/{pid}/questions", notification_id=original["id"],
                    question="涂层的重量是否受温度影响？", desired=["空白对照","重量"])
    task = record(api, pid, title="下一轮安排", next_steps="计划测量涂层的重量")
    review = worker.claim()
    source = worker.model_payload(review["inputs"])["context"]["questions"][0]["evidence"][0]
    assert source["calculation"]["n"] == 3 and "versions" not in source["calculation"]
    raw = {"summary":"待核对","findings":[dict(kind="missing_evidence", title="补充对照", reason="已覆盖重量",
           limitations="缺少对照", suggestion="核对空白对照", question_id=question["id"], question_version=1,
           evidence=[dict(source_id="R1",field="title",quote=task["title"])])]}
    worker.finish(review["id"], review["token"], raw=raw)
    assert [n["validity"] for n in api.get(path).json()] == ["valid", "valid"]
    # A new table can change a calculation even though none of its prior records was edited.
    record(api, pid, title="新补测", fields=readings("Q", "薄膜", [6, 4, 9]))
    assert [n["validity"] for n in api.get(path).json()] == ["stale", "stale"]
    assert not api.get(f"/api/v1/projects/{pid}/questions").json()[0]["evidence"]
