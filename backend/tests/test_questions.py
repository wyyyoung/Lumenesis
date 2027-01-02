from uuid import uuid4

import pytest

from app import worker
from app.models import Record
from app.questions import relevant_questions
from test_analysis import finding, prepare, submit
from test_api import client
from test_decisions import edit, post, record


@pytest.fixture
def discovery(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, "SessionLocal", factory)
    project, old, _, current = prepare(api)
    submit(api, current)
    job = worker.claim()
    answer = finding(job["inputs"])
    answer["question"] = "M17 材料的去除率是否需要空白对照？"
    worker.finish(job["id"], job["token"], raw=answer)
    notice, = api.get("/api/v1/notifications").json()
    return project["id"], notice["id"], old["id"]


def save(api, project, notice, **updates):
    return post(api, "projects/" + project + "/questions", **dict(
        {"notification_id": notice, "question": "M17 的去除率是否受到水温影响？",
         "desired": ["空白对照", "去除率"]}, **updates))


def follow(factory, row, at=None):
    with factory() as db:
        return relevant_questions(db, db.get(Record, row["id"]), at)


def test_preview_is_not_consent_and_question_writes_are_versioned(client, discovery):
    api, _ = client
    project, notice, _ = discovery
    base = "/api/v1/projects/" + project
    path = base + "/questions"
    draft = api.get(path + "/origin/" + notice).json()
    assert draft["desired"][:2] == ["空白对照", "去除率"]
    assert len(draft["evidence"]) == 2 and "snapshot" not in draft["evidence"][0]
    post(api, "projects/" + project + "/plans", notification_id=notice, question=draft["question"])
    assert api.get(path).json() == []
    for indices in ([], [2], [1, 1]):
        assert api.post(path, json=dict(notification_id=notice, request_id=str(uuid4()), question="问题",
                                        indices=indices)).status_code == 422
    args = dict(request_id=str(uuid4()), indices=[1])
    saved = save(api, project, notice, **args)
    assert save(api, project, notice, **args) == saved
    assert api.post(path, json={**args, "question": "变更正文", "notification_id": notice}).status_code == 409
    first, = api.get(path).json()
    assert first["id"] == saved["id"] and first["version"] == 1
    assert first["evidence"] == [draft["evidence"][1]]
    assert first["project_id"] == project and first["author"] and first["created_at"]
    args = {"request_id": str(uuid4()), "id": saved["id"], "expected_version": 1, "question": "新版问题"}
    changed = api.post(path, json=args).json()
    assert changed["version"] == 2 and changed["id"] == first["id"]
    assert api.post(path, json={**args, "request_id": str(uuid4())}).status_code == 409
    assert api.get(base + "/design-context", params={"question_id": first["id"], "question_version": 1}).status_code == 409
    post(api, "projects/" + project + "/plans", question="新版问题", question_id=first["id"], question_version=2)
    second, = api.get(path).json()
    assert second["plans"][0]["question_version"] == 2 and second["evidence"] == first["evidence"]


@pytest.mark.parametrize("closed", ["resolved", "withdrawn"])
def test_only_applicable_prior_questions_survive_without_history_or_predecessors(client, discovery, closed):
    api, factory = client
    project, notice, _ = discovery
    text = "计划测量 M17 的去除率，尚未安排空白对照。"
    early = record(api, project, next_steps=text)
    saved = save(api, project, notice)
    plan = record(api, project, next_steps=text)
    assert not plan["predecessor_ids"]
    assert follow(factory, early) == follow(factory, plan, early["updated_at"]) == []
    q, = follow(factory, plan)
    assert q["id"] == saved["id"] and q["notification_id"] == notice
    assert q["current_id"] == plan["id"] and q["current_version"] == plan["version"]
    assert q["missing"] == ["空白对照"] and q["covered"] == ["去除率"]
    assert len(q["source_ids"]) == len(q["evidence"]) == 2
    assert follow(factory, record(api, project, next_steps="计划测量 M17 的去除率，设置空白对照。")) == []
    assert follow(factory, record(api, project, title="M17", next_steps="计划测量包装尺寸")) == []
    assert follow(factory, record(api, project, next_steps="计划测量 M170 的去除率")) == []
    assert follow(factory, record(api, project, conditions="M17 的去除率", next_steps="归档仪器使用清单")) == []
    assert follow(factory, record(api, project, results="M17 的去除率")) == []
    other = post(api, "projects", name="净水材料", goal="同名课题")
    route = "/api/v1/projects/" + other["id"]
    api.patch(route + "/tracking", json={"enabled": True, "expected_version": 0})
    assert follow(factory, record(api, other["id"], next_steps=text)) == []
    assert api.get(route + "/questions/origin/" + notice).status_code == 409
    path = "projects/" + project + "/questions"
    active, = api.get("/api/v1/" + path).json()
    assert [m["current_id"] for m in active["matches"]] == [plan["id"]]
    post(api, path, id=q["id"], expected_version=1, status=closed)
    assert follow(factory, plan) == []
    assert api.get("/api/v1/" + path).json()[0]["status"] == closed


@pytest.mark.parametrize("invalidate", ["correction", "pause", "revoke"])
def test_inaccessible_evidence_no_longer_leaves_workspace(client, discovery, invalidate):
    api, factory = client
    project, notice, old = discovery
    saved = save(api, project, notice)
    plan = record(api, project, next_steps="计划测量 M17 的去除率")
    assert follow(factory, plan)
    route = "/api/v1/projects/" + project
    if invalidate == "correction":
        edit(api, api.get("/api/v1/records/" + old).json(), thoughts="修改了历史决定")
    else:
        api.patch(route + "/tracking", json={"enabled": False, "stop": invalidate == "revoke", "expected_version": 1})
    assert follow(factory, plan) == []
    item, = api.get(route + "/questions").json()
    assert item["question"] and not item["evidence"] and not item["matches"]
    assert api.get(route + "/questions/origin/" + notice).status_code == 409
    assert api.get(route + "/design-context", params={"question_id": saved["id"], "question_version": 1}).status_code == 409
    post(api, "projects/" + project + "/questions", id=saved["id"], expected_version=1, status="withdrawn")


def test_question_bound_finding_is_invalidated_on_withdrawal(client, discovery):
    api, _ = client
    pid, notice, _ = discovery
    saved = save(api, pid, notice)
    plan = record(api, pid, title="下一轮安排", next_steps="计划测量 M17 的去除率。")
    job = worker.claim()
    q, = job["inputs"]["context"]["questions"]
    assert q["id"] == saved["id"] and q["missing"] == ["空白对照"]
    assert {q["id"], *q["source_ids"]} <= set(job["inputs"]["dependencies"])
    worker.finish(job["id"], job["token"], raw={"summary": "有待核对的内容", "findings": [{
        "kind": "missing_evidence", "title": "新计划仍缺待补测量", "question_id": q["id"], "question_version": 1,
        "reason": "本轮计划与保存的问题有关", "limitations": "仍缺关键的对照", "suggestion": "请核对未安排的测量",
        "evidence": [{"source_id": "R1", "field": "title", "quote": plan["title"]}]}]})
    notices = "/api/v1/notifications?record_id=" + plan["id"]
    reminder, = api.get(notices).json()
    assert reminder["evidence"][0]["question"]["question"] == q["question"]
    post(api, "projects/" + pid + "/questions", id=q["id"], expected_version=1, status="withdrawn")
    assert api.get(notices).json()[0]["validity"] == "stale"
    assert worker.claim()["inputs"]["context"]["questions"] == []


def test_joint_question_keeps_calculation_versions_and_drops_changed_sources(client, monkeypatch):
    from test_joint_calculations import configure

    api, factory = client
    monkeypatch.setattr(worker, "SessionLocal", factory)
    pid, url, rows, body = configure(api)
    assert api.post(url + "/joint", json=body).is_success
    base = "/api/v1/projects/" + pid
    assert api.patch(base + "/tracking", json={"enabled": True, "expected_version": 0, "focus": "同源比较"}).is_success
    job = worker.claim()
    current = job["inputs"]["records"][0]
    calc = next(c for c in job["inputs"]["calculations"] if c["group"] == "处理 − 对照")
    worker.finish(job["id"], job["token"], raw={"summary": "已核对", "findings": [{
        "kind": "comparability", "title": "核对同源样品", "reason": "配对结果存在反例",
        "limitations": "条件尚未统一", "suggestion": "核对起始条件", "evidence": [{
            "field": "title", "quote": current["title"], "source_id": "R1",
            "calculation_id": calc["id"], "statement": calc["statement"]}]
    }]})
    notice, = api.get("/api/v1/notifications").json()
    save(api, pid, notice["id"], question="处理组保留率是否受起点影响？", desired=["起点"])
    q, = api.get(base + "/questions").json()
    source = q["evidence"][0]["calculation"]
    assert source["id"] == calc["id"] and source["versions"] == calc["versions"]
    assert source["mapping_version"] == 1 and source["mapping_id"] in q["dependency_ids"]
    assert set(q["source_ids"]) == set(calc["versions"])
    edit(api, rows[0], fields=rows[0]["fields"], title="已更正")
    assert api.get(base + "/questions").json()[0]["evidence"] == []
