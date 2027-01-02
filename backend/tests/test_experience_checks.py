from test_api import client
from test_decisions import post, record, edit
from app import llm
from app.decisions import decision_context
from app.models import Record


def test_selected_fragment_and_current_version_only(client, monkeypatch):
    api, _ = client
    pid = post(api, "projects", name="复盘范围")["id"]
    path = f"/api/v1/projects/{pid}/"
    quote = "测量前先校准天平。"
    text = "准备材料。" * 100 + quote + "核对归档。"
    row = record(api, pid, title="总结", next_steps="周五开会", body={"type": "doc", "content": [
        {"type":"paragraph", "content":[{"type":"text", "text":text}]}]})
    request = dict(source_id=row["id"], source_version=row["version"], source_field="plain_text",
                   source_quote=quote)
    async def generate(messages):
        assert messages[1]["content"] == quote
        yield '{"task":"测量","trigger":"天平","check":"先校准"}'
    monkeypatch.setattr(llm, "generate_reply", generate)
    assert api.post(path+"extract-check", json=request).is_success
    assert api.post(path+"extract-check", json=dict(request, source_field="next_steps")).status_code == 409
    fields = dict(request, task="测量", trigger="天平", check="先校准", checked="校准", state="enabled")
    post(api, f"projects/{pid}/experiences", **fields)
    assert api.get(path+"decisions").json()["history"][0]["content"]["reason"] == quote
    edit(api, row, thoughts="修订")
    assert api.post(path+"extract-check", json=request).status_code == 409
    assert api.get(path+"decisions").json()["issues"]


def test_execution_is_not_an_intention_and_can_be_confirmed(client):
    api, factory = client
    pid = post(api, "projects", name="精确核查")["id"]
    path = f"projects/{pid}/"
    source = record(api, pid, title="复盘", thoughts="天平称量要做校准")
    rule = post(api, path+"experiences", task="称量", trigger="天平", check="校准", checked="校准",
                exception="归档", state="enabled", source_id=source["id"], source_version=source["version"])
    pending = [record(api, pid, title="天平称量", results=phrase)
               for phrase in ("尚未校准", "计划校准", "校准", "已完成校准？", "不确定是否已经校准", "本次没有校准")]
    record(api, pid, title="天平称量", results="已完成校准")
    record(api, pid, title="天平称量", results="校准已完成")
    record(api, pid, title="归档天平称量")
    state = lambda: api.get("/api/v1/"+path+"decisions").json()
    assert {r["record_id"] for r in state()["reminders"]} == {r["id"] for r in pending}
    row = pending[0]
    body = dict(rule_id=rule["id"], rule_version=1, record_id=row["id"], record_version=row["version"])
    status = post(api, path+"check-status", **body, confirmed=True)
    with factory() as db:
        assert not decision_context(db, db.get(Record, row["id"]))["experiences"]
    assert state()["confirmations"][0]["id"] == status["id"]
    post(api, path+"check-status", **body, confirmed=False, id=status["id"], expected_version=1)
    assert len(state()["reminders"]) == len(pending)
    post(api, path+"check-status", **body, confirmed=True)
    edit(api, row, results="未做校准")
    assert len(state()["reminders"]) == len(pending)


def test_planned_check_and_exception(client):
    api, _ = client
    pid = post(api, "projects", name="计划核查")["id"]
    source = record(api, pid, title="复盘", thoughts="检查安排")
    post(api, f"projects/{pid}/experiences", task="称量", trigger="天平", check="校准", checked="校准",
         requirement="plan", state="enabled", source_id=source["id"], source_version=source["version"])
    record(api, pid, title="天平称量", next_steps="计划校准")
    absent = record(api, pid, title="天平称量", next_steps="不安排校准")
    result = api.get(f"/api/v1/projects/{pid}/decisions").json()
    assert [r["record_id"] for r in result["reminders"]] == [absent["id"]]
