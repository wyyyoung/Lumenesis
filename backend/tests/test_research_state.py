import asyncio
from copy import deepcopy
from uuid import uuid4

import pytest
from test_api import client, payload
from test_analysis import prepare, submit, finding
from app import worker
from app.review import validate_findings


def project(api):
    return api.post("/api/v1/projects", json={"request_id": str(uuid4()), "name": "水位观测",
        "goal": "核实样本身份", "criteria": "使用同源数据"}).json()["id"]


def add(api, pid, title, **kwargs):
    record = api.post("/api/v1/records", json=payload(project_id=pid, title=title, **kwargs)).json()
    result, _ = submit(api, record)
    assert result.status_code == 200
    return result.json()


def state(api, pid):
    return api.get(f"/api/v1/projects/{pid}/research-state").json()


def tracking(api, pid, enabled=True, version=0):
    response = api.patch(f"/api/v1/projects/{pid}/tracking", json={
        "enabled": enabled, "focus": "水位变化", "expected_version": version})
    assert response.status_code == 200
    return response.json()


def test_known_at_submission_and_natural_language_types(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, "SessionLocal", factory)
    pid = project(api)
    tracking(api, pid)
    story = "已完成采样，可能存在干扰，拟明天复测。决定保留原样。AI 建议回查。实测水位 0。"
    first = add(api, pid, "处理记录", body={"type":"doc", "content":[{"type":"text","text":story}]})
    second = add(api, pid, "补录", experiment_date="2020-01-02")
    claimed = worker.claim()
    assert list(claimed["inputs"]["basis"]["versions"]) == [first["id"]]
    assert len(claimed["inputs"]["records"]) == 1
    items = state(api, pid)
    assert all(item["version"] == 2 for item in items["history"])
    tags = {f["kind"] for row in items["records"] if row["id"] == first["id"] for f in row["facts"]}
    assert {"实测","已执行","拟执行","本人决定","AI 建议","待验证假设"} <= tags
    path = f"/api/v1/projects/{pid}"
    api.patch(path, json={"name": "水位观测","criteria":"标准变了","expected_version":1})
    before = api.get(path + f"/research-state/{first['id']}/2").json()
    assert before["project"]["criteria"] == "使用同源数据"
    assert [s["id"] for s in before["sources"]] == [first["id"]]
    assert second["id"] in {s["id"] for s in state(api, pid)["records"]}


def test_links_are_explicit_versioned_scoped_and_reversible(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, "SessionLocal", factory)
    pid = project(api)
    old = add(api, pid, "未命名的旧样品", results="记录旧瓶")
    unrelated = add(api, project(api), "外部课题", results="记录旧瓶")
    new = add(api, pid, "新试验", results="观察新瓶")
    def end(row, name):
        return {"record_id":row["id"], "version":2, "field":"results", "quote":row["results"], "name":name}
    path = f"/api/v1/projects/{pid}/research-links"
    data = {"request_id":str(uuid4()), "source":end(old,"旧瓶"),"target":end(new,"新瓶"),"kind":"分装"}
    assert api.post(path, json={**data,"source":end(unrelated,"旧瓶")}).status_code == 409
    assert api.post(path, json={**data,"source":end(old,"不存在")}).status_code == 409
    result = api.post(path, json=data).json()
    assert api.post(path,json=data).json() == result
    tracking(api, pid)
    inputs = worker.claim()["inputs"]
    assert inputs["links"] == [{"kind":"分装","from":["R2","旧瓶"],"to":["R1","新瓶"]}]
    assert new["predecessor_ids"] == []
    assert api.delete(path+"/"+result["id"]).status_code == 200
    assert state(api, pid)["links"] == []


def test_provenance_beats_distractors_and_one_bounded_supplement(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker,"SessionLocal",factory)
    pid = project(api)
    ancestor = add(api,pid,"抽样清单",results="X19 来自 B62。")
    result = add(api,pid,"测量附件",results="B62 实测 38。")
    for i in range(14):
        add(api,pid,"X19 汇总"+str(i),thoughts="归档记录第"+str(i)+"份。")
    current = add(api,pid,"X19 附表",next_steps="确认归属后决定是否采用")
    tracking(api,pid)
    job = worker.claim()
    selected = job["inputs"]["trace"]["selected"]
    assert selected[0] == current["id"] and {ancestor["id"],result["id"]} <= set(selected)
    assert len(job["inputs"]["trace"]["searched"]) == 17
    calls = []
    async def check(inputs):
        calls.append(inputs["trace"]["lookup"])
        return {"summary":"核对来源", "lookup":"B62", "findings":[]}
    monkeypatch.setattr(worker,"analyze",check)
    asyncio.run(worker.process_job(job))
    assert calls == ["","B62"]
    assert api.get("/api/v1/analysis/jobs").json()[0]["trace"]["lookup"] == "B62"


def test_quote_binding_and_no_unsupported_summary(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker,"SessionLocal",factory)
    pid = project(api)
    add(api,pid,"甲",results="A12 实测 16，B15 实测 29。")
    add(api,pid,"乙",results="B15 实测 29。")
    tracking(api,pid)
    inputs = worker.claim()["inputs"]
    proposal = finding(inputs)
    proposal["findings"][0]["evidence"][1].update(field="results",quote="A12 实测 16，B15 实测 29。")
    proposal["findings"][0]["reason"] = "A12 实测 16。"
    validate_findings(proposal, inputs)
    with pytest.raises(ValueError):
        validate_findings({**proposal,"summary":"完全确定为 65%"},inputs)
    wrong = deepcopy(proposal)
    wrong["findings"][0]["reason"] = "A12 实测 29。"
    with pytest.raises(ValueError):
        validate_findings(wrong, inputs)
    wrong = deepcopy(proposal)
    wrong["findings"][0]["evidence"][0]["calculation_id"] = "unknown"
    with pytest.raises(ValueError):
        validate_findings(wrong, inputs)


def test_unrelated_note_keeps_prior_finding_and_pause_catches_up(client,monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker,"SessionLocal",factory)
    p,old,settings,current = prepare(api)
    pid = p["id"]
    submit(api,current)
    claimed = worker.claim()
    worker.finish(claimed["id"],claimed["token"],raw=finding(claimed["inputs"]))
    add(api,pid,"无关目录")
    assert api.get("/api/v1/notifications").json()[0]["validity"]=="valid"
    paused = tracking(api,pid,False,settings["version"])
    fields = {k:old[k] for k in ("title","experiment_date","project_id","body","results","thoughts")}
    res = api.patch("/api/v1/records/"+old["id"],json={**fields,"results":"已更正","expected_version":2})
    assert res.status_code == 200
    later = add(api,pid,"整理手记")
    tracking(api,pid,True,paused["version"])
    queued = {(r["record_id"],r["record_version"]) for r in api.get("/api/v1/analysis/jobs").json() if r["status"]=="queued"}
    assert {(old["id"],3),(later["id"],2)} <= queued


def test_stop_revokes_and_does_not_replay_the_pause_window(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(worker, "SessionLocal", factory)
    pid = project(api)
    tracking(api, pid)
    add(api, pid, "已授权任务")
    job = worker.claim()
    revoke = api.patch(f"/api/v1/projects/{pid}/tracking", json={"enabled": False, "stop": True,
                                                                "expected_version": 1}).json()
    assert revoke["stopped"] and not revoke["enabled"]
    async def unexpected_send(inputs):
        pytest.fail("撤权后不应向模型发送已领取的任务")
    monkeypatch.setattr(worker, "analyze", unexpected_send)
    asyncio.run(worker.process_job(job))
    assert not worker.heartbeat(job["id"], job["token"])
    add(api, pid, "撤权期间甲")
    latest = add(api, pid, "撤权期间乙")
    assert worker.claim() is None
    tracking(api, pid, True, revoke["version"])
    assert worker.claim()["inputs"]["records"][0]["id"] == latest["id"]
    assert worker.claim() is None
