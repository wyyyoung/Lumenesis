from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from app import assistant
from test_api import client, payload
from test_assistant import conversation


def project(api):
    return api.post("/api/v1/projects", json={"request_id": str(uuid4()), "name": "乙醇液滴蒸发"}).json()["id"]


def edit(api, row, **changes):
    original = {key: row[key] for key in ("title", "experiment_date", "project_id", "body")}
    return api.patch("/api/v1/records/" + row["id"], json={**original, "expected_version": row["version"], **changes})


def test_template_fields_and_record_snapshots_are_independent(client, monkeypatch):
    api, factory = client
    pid = project(api)
    fields = [
        {"label": "实验条件", "type": "section"},
        {"label": "样品", "type": "text", "value": "乙醇液滴蒸发"},
        {"label": "温度", "type": "number", "unit": "℃", "value": "2.5e1"},
        {"label": "日期", "type": "date", "value": "2026-01-03"},
        {"label": "已校准", "type": "checkbox", "value": True},
        {"label": "基底", "type": "single", "options": ["玻璃", "石英"], "value": "石英"},
        {"label": "颜色", "type": "multiple", "options": ["紫色", "蓝色", "金色"], "value": ["蓝色", "紫色"]},
        {"label": "测量结果", "type": "table", "columns": ["时间 (s)", "剩余体积 (μL)"], "value": [["10", "4.156"]]},
    ]
    template = api.post("/api/v1/record-templates", json={"request_id": str(uuid4()), "name": "蒸发", "fields": fields})
    assert template.status_code == 201
    assert template.json()["fields"] == fields
    raw = payload(project_id=pid, fields=fields, body={"type": "doc", "content": [{"type": "paragraph"}]})
    created = api.post("/api/v1/records", json=raw)
    assert created.status_code == 201 and api.post("/api/v1/records", json=raw).json() == created.json()
    row = created.json()
    assert row["fields"] == fields and row["body"] == raw["body"] and row["predecessor_ids"] == []
    for query in ["乙醇液滴蒸发", "2.5e1", "℃", "剩余体积 (μL)", "4.156", "蓝色", "石英"]:
        assert api.get("/api/v1/records", params={"q": query}).json()[0]["id"] == row["id"]
    assert api.get("/api/v1/records", params={"q": "金色"}).json() == []
    prefix = f"/api/v1/projects/{pid}"
    api.post(prefix + "/literature", files={"file": ("paper.txt", b"Ethanol droplet evaporation.")})
    assert api.get(prefix + "/literature/evidence").json()["items"][0]["passages"]
    item = api.get(prefix + "/insights").json()["items"][0]
    assert item["fields"] == fields and item["predecessor_ids"] == []
    assert item["factors"]["evidence"] and item["factors"]["reproducibility"] and item["factors"]["relevance"]
    legacy = edit(api, row, title="旧版客户端").json()
    assert legacy["fields"] == fields and "4.156" in legacy["plain_text"]
    cleared = edit(api, legacy, fields=[]).json()
    assert cleared["fields"] == [] and cleared["plain_text"] == ""
    history = api.get(f"/api/v1/records/{row['id']}/revisions").json()
    assert [rev["snapshot"]["fields"] for rev in history] == [[], fields, fields]
    assert api.get("/api/v1/record-templates").json()[0]["fields"] == fields

    monkeypatch.setattr(assistant, "SessionLocal", factory)
    calls = []
    async def reply(messages):
        calls.append(messages)
        yield "已核对。"
    monkeypatch.setattr(assistant, "generate_reply", reply)
    api.post("/api/v1/assistant/conversations/" + conversation(api) + "/messages",
             json={"request_id": str(uuid4()), "content": "查阅原始值", "sources": [{"kind": "record", "id": row["id"], "version": 1}]})
    text = calls[0][-1]["content"]
    assert "4.156" in text and "剩余体积 (μL)" in text and "金色" not in text


def test_blank_fields_do_not_inflate_scores_or_search_results(client):
    api, _ = client
    pid = project(api)
    fields = [{"type": "table", "label": "测得蒸发结果", "columns": [f"观测值{i}" for i in range(12)],
               "value": [[""] * 12 for _ in range(100)]},
              {"type": "table", "label": "读数", "columns": ["数值"], "value": []},
              {"type": "checkbox", "label": "已重复测量", "value": False},
              {"type": "number", "label": "温度", "unit": "℃", "value": ""},
              {"type": "single", "label": "结果", "options": ["蒸发"], "value": ""},
              {"type": "multiple", "label": "现象", "options": ["蒸发"], "value": []},
              {"type": "section", "label": "实验条件"}] + [{"type": "text", "label": "待填"}] * 53
    row = api.post("/api/v1/records", json=payload(project_id=pid, fields=fields, body={"type": "doc"})).json()
    assert row["fields"] == fields and row["plain_text"] == ""
    assert api.get("/api/v1/records", params={"q": "蒸发"}).json() == []
    assert api.get(f"/api/v1/projects/{pid}/insights").json()["items"][0]["agent_score"] == 0
    reading = [{"type": "number", "label": "电流", "value": "0", "unit": "mA"}]
    edit(api, row, fields=reading)
    scored = api.get(f"/api/v1/projects/{pid}/insights").json()["items"][0]
    assert scored["factors"]["evidence"] > 0 and "0 mA" in scored["excerpts"]["results"]


def test_field_shape_and_values_are_validated(client):
    api, _ = client
    bad = [
        {"label": "  ", "type": "text"}, {"type": "unknown"}, {"type": "text", "id": "oops"},
        {"type": "number", "value": "NaN"}, {"type": "number", "value": 12}, {"type": "number", "value": "1e999"},
        {"type": "date", "value": "2026-02-29"}, {"type": "checkbox", "value": "false"},
        {"type": "single", "options": ["a"], "value": "b"}, {"type": "single", "options": ["a", " a "]},
        {"type": "multiple", "options": ["a"], "value": ["a", "a"]}, {"type": "multiple", "options": []},
        {"type": "table", "columns": ["A", "B"], "value": [["1"]]}, {"type": "table", "columns": ["A", "A"]},
        {"type": "table", "columns": ["A"], "value": [[42]]}, {"type": "table", "columns": ["A"], "value": [["a" * 2001]]},
        {"type": "section", "value": "不应有值"}, {"type": "text", "value": None},
    ]
    for field in bad:
        assert api.post("/api/v1/records", json=payload(fields=[{"label": "字段", **field}])).status_code == 422, field
    assert api.get("/api/v1/records").json() == []
    assert api.post("/api/v1/record-templates", json={"request_id": str(uuid4()), "name": "无效", "fields": bad}).status_code == 422


def test_record_predecessors_reject_cross_project_cycles_and_orphans(client):
    api, _ = client
    pid, other = project(api), project(api)
    root = api.post("/api/v1/records", json=payload(project_id=pid)).json()
    for target, parents in [(None, [root["id"]]), (other, [root["id"]]), (pid, [root["id"]] * 2), (pid, ["missing"])]:
        assert api.post("/api/v1/records", json=payload(project_id=target, predecessor_ids=parents)).status_code == 422
    mid = api.post("/api/v1/records", json=payload(project_id=pid, predecessor_ids=[root["id"]])).json()
    end = api.post("/api/v1/records", json=payload(project_id=pid, predecessor_ids=[mid["id"]])).json()
    assert edit(api, root, predecessor_ids=[end["id"]]).status_code == 422
    assert edit(api, mid, predecessor_ids=[mid["id"]]).status_code == 422
    assert edit(api, root, project_id=other).status_code == 409
    assert edit(api, end, project_id=other).status_code == 422
    assert edit(api, end, project_id=other, predecessor_ids=[]).status_code == 200
    changed = edit(api, mid, title="改名").json()
    assert changed["predecessor_ids"] == [root["id"]]
    current = api.get(f"/api/v1/projects/{pid}/insights").json()["items"]
    assert next(row for row in current if row["record_id"] == mid["id"])["predecessor_ids"] == [root["id"]]
    assert edit(api, changed, predecessor_ids=[]).status_code == 200
    assert edit(api, root, project_id=None).status_code == 200


def test_simultaneous_opposite_links_cannot_form_cycle(client):
    api, _ = client
    pid = project(api)
    pair = [api.post("/api/v1/records", json=payload(project_id=pid)).json() for _ in range(2)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = list(pool.map(lambda i: edit(api, pair[i], predecessor_ids=[pair[1-i]["id"]]), range(2)))
    assert sorted(response.status_code for response in attempts) == [200, 422]
