from uuid import uuid4

from test_api import client, payload
from app import llm
from app.decisions import decision_context
from app.models import Record


def post(api, path, **body):
    response = api.post("/api/v1/" + path, json={"request_id": str(uuid4()), **body})
    assert response.is_success, response.text
    return response.json()


def record(api, project, **values):
    data = payload(project_id=project, **values)
    raw = post(api, "records", **data)
    return post(api, "records/" + raw["id"] + "/submit", expected_version=raw["version"])


def edit(api, row, **changes):
    fields = {k: row[k] for k in ("title", "experiment_date", "body", "conditions", "results", "thoughts", "next_steps")}
    response = api.patch("/api/v1/records/" + row["id"], json={**fields, "expected_version": row["version"],
                         "project_id": row["project_id"], **changes})
    assert response.status_code == 200, response.text
    return response.json()


def table(value, include_control=True):
    rows = [["A", "干预", str(value)], ["A", "干预", str(value)]]
    if include_control:
        rows.append(["B", "参照", "3"])
    return [{"type": "table", "label": "复核", "columns": ["编号", "组别", "量值"], "value": rows}]


def test_confirm_execute_change_and_undo(client):
    api, factory = client
    project = post(api, "projects", name="筛查", goal="核对质量")["id"]
    path = "projects/" + project + "/"
    state = lambda: api.get("/api/v1/" + path + "decisions").json()
    source = record(api, project, title="既有数据", fields=table(7))
    candidate = record(api, project, title="粉体质量复核", thoughts="暂缓粉体方案", results="质量待核实")
    mapping = post(api, path + "calculations", record_id=source["id"], field_index=0, expected_version=source["version"],
                   expected_mapping_version=0, mapping={"entity": "编号", "group": "组别", "value": "量值", "unit": "g"})
    keys = [s["key"] for s in api.get("/api/v1/" + path + "design-context").json() if s.get("record_id") == source["id"]]
    plan = dict(confirmed=True, keys=keys, question="质量是否足够", threshold=5, target="干预", unit="g", fixed="操作一致",
                metric="质量", mapping_id=mapping["id"], groups=[{"name": "干预", "n": 1}, {"name": "参照", "n": 1}],
                retain="达标则保留", revise="低于门槛则调整", defer="缺组则补测")
    assert api.post("/api/v1/" + path + "plans", json={**plan, "available": 1, "request_id": str(uuid4())}).status_code == 422
    confirmed = post(api, path + "plans", **plan, available=2)
    rows = [record(api, project, predecessor_ids=[source["id"]], fields=table(n, complete))
            for n, complete in [(6, True), (3, True), (4, False)]]
    reviews = {r["record_id"]: r for r in state()["reviews"]}
    assert [reviews[r["id"]]["branch"] for r in rows] == ["retain", "revise", "defer"]
    assert reviews[rows[1]["id"]]["candidates"][0]["record_id"] == candidate["id"]
    assert reviews[rows[0]["id"]]["observations"][0]["n"] == 1
    row = rows[1]
    with factory() as db:
        context = decision_context(db, db.get(Record, row["id"]))
        assert context["reviews"][0]["branch"] == "revise"
        assert not decision_context(db, db.get(Record, row["id"]), source["updated_at"])["plans"]
    body = dict(record_id=row["id"], record_version=row["version"], plan_id=confirmed["id"], plan_version=1)
    link = post(api, path + "decisions", **body, action="link")
    assert state()["history"][-1]["content"]["active"] is None
    args = dict(**body, id=link["id"], action="adopt", choice="只复查一组", expected_version=1, request_id=str(uuid4()))
    assert post(api, path + "decisions", **args) == post(api, path + "decisions", **args)
    post(api, path + "decisions", **body, id=link["id"], expected_version=2, action="undo")
    assert state()["history"][-1]["content"]["active"] is None
    for version in (3, 4):
        post(api, path + "decisions", **body, id=link["id"], expected_version=version, action="retest",
             candidate_id=candidate["id"], candidate_version=candidate["version"])
    assert len(state()["history"][-1]["content"]["tasks"]) == 1
    edit(api, row, fields=table(9))
    current = next(r for r in state()["reviews"] if r["record_id"] == row["id"])
    assert current["stale"] and current["branch"] == "retain"
    assert api.post("/api/v1/" + path + "decisions", json={**args, "expected_version": 5,
        "request_id": str(uuid4())}).status_code == 409

    other = {**body, "record_id": rows[0]["id"]}
    linked = post(api, path + "decisions", **other, action="link")
    action = {**other, "id": linked["id"], "expected_version": 1, "action": "adopt"}
    assert api.post("/api/v1/" + path + "decisions", json={**action, "deviation": "设备变更",
        "request_id": str(uuid4())}).status_code == 409
    post(api, path + "decisions", **action)
    post(api, path + "decisions", **other, id=linked["id"], expected_version=2, action="link", deviation="设备变更")
    history = state()["history"]
    assert history[-1]["content"]["active"] is None and history[-2]["content"]["active"]
    assert history[-1]["content"]["review"]["branch"] == "defer"


def test_rules_scope_history_and_source_correction(client):
    api, factory = client
    project = post(api, "projects", name="课题")["id"]
    path = "projects/" + project + "/"
    state = lambda: api.get("/api/v1/" + path + "decisions").json()
    source = record(api, project, title="复盘", thoughts="先查基线")
    fields = dict(task="测量", trigger="样品", exception="归档", checked="已有基线", check="核对基线",
                  source_id=source["id"], source_version=source["version"], state="enabled")
    rule = post(api, path + "experiences", **fields)
    new = record(api, project, title="测量样品")
    record(api, project, title="测量样品归档")
    record(api, project, title="测量样品已有基线")
    record(api, project, title="只分装样品")
    assert state()["reminders"] == [{"id": rule["id"], "record_id": new["id"]}]
    def active():
        with factory() as db:
            return decision_context(db, db.get(Record, new["id"]))["experiences"]
    assert active()[0]["version"] == 1
    with factory() as db:
        assert not decision_context(db, db.get(Record, new["id"]), source["updated_at"])["experiences"]
    record(api, project, title="已有基线", predecessor_ids=[new["id"]])
    assert not active() and not state()["reminders"]
    fields.update(id=rule["id"], expected_version=1, state="disabled")
    post(api, path + "experiences", **fields)
    new = record(api, project, title="新批测量样品")
    assert not active()
    fields.update(expected_version=2, state="enabled")
    post(api, path + "experiences", **fields)
    assert active()[0]["version"] == 3
    edit(api, source, thoughts="新要求")
    assert not active() and rule["id"] in state()["issues"]
    other = post(api, "projects", name="另一个课题")["id"]
    assert api.get("/api/v1/projects/" + other + "/decisions").json()["history"] == []


def test_design_preview_and_budget(client, monkeypatch):
    api, _ = client
    project = post(api, "projects", name="课题", goal="不发送这段")["id"]
    row = record(api, project, title="已预览记录", thoughts="复盘原句", results="其余结果")
    path = "/api/v1/projects/" + project + "/"
    cards = api.get(path + "design-context").json()
    sent = []
    async def mock(messages):
        sent.extend(messages)
        yield '{"groups":[{"name":"操作组","n":2}],"fixed":"同方法","explanation":"解释","retain":"保留","revise":"复查","defer":"暂缓","metric":"读数"}'
    monkeypatch.setattr(llm, "generate_reply", mock)
    body = {"question": "如何复验", "keys": [cards[1]["key"]], "available": 1}
    assert api.post(path + "design", json=body).status_code == 422
    assert len(sent) == 2 and "已预览记录" in sent[1]["content"] and "不发送这段" not in sent[1]["content"]
    assert api.post(path + "design", json={**body, "available": 2}).status_code == 200
    assert api.post(path + "design", json={**body, "keys": ["无效"]}).status_code == 409
    async def recap(messages):
        assert messages[1]["content"] == "复盘原句"
        yield '{"task":"筛选","trigger":"玻璃","check":"复查空白组"}'
    monkeypatch.setattr(llm, "generate_reply", recap)
    request = {"source_id": row["id"], "source_version": row["version"]}
    assert api.post(path + "extract-check", json=request).json()["task"] == "筛选"
    assert not api.get(path + "decisions").json()["history"]
    edit(api, row, thoughts="更正内容")
    assert api.post(path + "extract-check", json=request).status_code == 409


def test_old_controls_require_explicit_revocable_scope(client):
    api, factory = client
    project = post(api, "projects", name="本课题")["id"]
    other = post(api, "projects", name="外部参照")["id"]
    prior = record(api, other, title="旧批次观察")
    local = record(api, project, title="本地手记")
    post(api, "records", **payload(project_id=other, title="不应出现的草稿"))
    path = "projects/" + project + "/"
    url = "/api/v1/" + path
    preview = url + "design-context?control_id=" + other
    assert api.get(preview).status_code == 403
    grant = post(api, path + "controls", control_id=other)
    assert prior["id"] not in api.get(url + "design-context").text
    cards = api.get(preview).json()
    selected = [c for c in cards if c.get("control_id")]
    assert len(selected) == 1 and not selected[0]["selected"] and selected[0]["record_id"] == prior["id"]
    plan = dict(confirmed=True, question="核查旧批次", control_id=other, fixed="同条件", metric="质量",
        retain="保留", revise="修订", defer="待补", keys=[c["key"] for c in cards])
    post(api, path + "plans", **plan)
    new = record(api, project, predecessor_ids=[local["id"]])
    with factory() as db:
        assert not decision_context(db, db.get(Record, new["id"]))["plans"]
    assert "旧批次观察" in api.get(url + "decisions").text
    post(api, path + "controls", id=grant["id"], expected_version=grant["version"], control_id="")
    assert api.get(preview).status_code == 403
    assert "旧批次观察" not in api.get(url + "decisions").text
    plan["request_id"] = str(uuid4())
    assert api.post(url + "plans", json=plan).status_code == 403
    post(api, path + "controls", id=grant["id"], expected_version=2, control_id=other)
    assert api.post(url + "plans", json=plan).status_code == 409
    assert api.get(url + "decisions").json()["locked"] == 1
