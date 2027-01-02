"""Run separately with python -m pytest trial/test_trial.py from the repository root."""
import re
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

import pytest
from starlette.testclient import TestClient

from trial.server import BASE, COOKIE, build, invite


ORIGIN = "http://127.0.0.1:5183"
PROJECTS = "/api/v1/projects"
ORIGIN_HEADER = {"origin": ORIGIN}


def enter(client, code):
    response = client.post("/trial/login", headers=ORIGIN_HEADER, data={"code": code})
    assert response.status_code == 200, response.text
    return headers(client, response)


def headers(client, response):
    token = re.search(r'name="view" value="([^"]+)"', response.text)[1]
    return {**ORIGIN_HEADER, "X-Trial-View": token, "Cookie": COOKIE + "=" + client.cookies[COOKIE]}


def action(client, login, operation):
    response = client.post("/trial/action", headers=login,
                           data={"view": login["X-Trial-View"], "action": operation})
    assert response.status_code == 200, response.text
    return headers(client, response)


@pytest.fixture
def trial(monkeypatch):
    # Keep SQLite filenames short on Windows, even in a sandboxed temp directory.
    (BASE / ".runtime").mkdir(exist_ok=True)
    monkeypatch.setenv("GEWULAB_DATABASE_URL", "sqlite://")
    for key in ("LLM_MODEL", "LLM_BASE_URL", "DASHSCOPE_API_KEY", "LLM_API_KEY"):
        monkeypatch.setenv(key, "")
    with TemporaryDirectory(dir=BASE / ".runtime") as temp:
        root = Path(temp) / "accounts"
        ui = Path(temp) / "ui"
        (ui / "assets").mkdir(parents=True)
        (ui / "assets" / "bundle.js").write_text("1")
        (ui / "index.html").write_text("<body>trial</body>")
        yield root, ui, invite(root), invite(root)


def test_trial_private_spaces_and_reset(trial):
    root, ui, a, b = trial
    with TestClient(build(root, ui), base_url=ORIGIN) as client:
        assert client.get(PROJECTS).status_code == 401
        assert client.post("/trial/login", data={"code": a}).status_code == 403
        assert client.post("/trial/login", headers=ORIGIN_HEADER, data={"code": "bad"}).status_code == 401
        alice = enter(client, a)
        assert client.get("/api/v1/assistant/config", headers=alice).json()["configured"] is False
        assert client.get("/assets/bundle.js").text == "1"
        assert client.get(PROJECTS, headers=alice).headers["cache-control"] == "no-store"
        same = {"request_id": str(uuid4()), "name": "同名课题"}
        original = client.post(PROJECTS, headers=alice, json=same).json()["id"]
        follow = PROJECTS + "/" + original + "/tracking"
        assert client.patch(follow, headers=alice, json={"enabled": True, "expected_version": 0}).status_code == 409
        assert client.patch(follow, headers=alice, json={"enabled": False, "expected_version": 0}).is_success
        data = {"request_id": str(uuid4()), "project_id": original, "title": "个人草稿",
                "experiment_date": "2026-02-03", "fields": [{"type": "table", "label": "原表",
                  "columns": ["标本", "数值"], "value": [["A", "12"]]}]}
        draft = client.post("/api/v1/records", headers=alice, json=data).json()
        path = "/api/v1/assistant/conversations"
        chat = client.post(path, headers=alice, json={"request_id": str(uuid4())}).json()["id"]
        client.cookies.clear()
        bob = enter(client, b)
        assert client.get(PROJECTS, headers=bob).json() == []
        assert client.get(path + "/" + chat, headers=bob).status_code == 404
        assert client.get("/api/v1/records/" + draft["id"], headers=bob).status_code == 404
        assert client.post(PROJECTS, headers=bob, json=same).json()["id"] != original
        assert client.get(PROJECTS + "/" + original, headers=bob).status_code == 404
        assert client.post(PROJECTS, headers={**bob, "origin": "http://localhost:5000"}, json=same).status_code == 403
        assert client.post(PROJECTS, headers={**bob, "X-Trial-View": alice["X-Trial-View"]}, json=same).status_code == 401
        first = action(client, alice, "switch")
        assert client.post(PROJECTS, headers=first, json=same).status_code == 409
        project = client.get(PROJECTS, headers=first).json()[0]
        second = action(client, bob, "switch")
        sample = PROJECTS + "/" + project["id"]
        assert client.patch(sample, headers=first, json={"name": "修改示例", "expected_version": project["version"]}).is_success
        assert client.get(sample, headers=second).json()["name"] == project["name"]
        assert client.patch(sample, headers=second, json={"name": "另一份", "expected_version": project["version"]}).is_success
        source = client.get(sample + "/decisions", headers=first).json()["records"][0]
        experience = {"request_id": str(uuid4()), "source_id": source["id"], "source_version": source["version"],
                      "task": "任务", "trigger": "条件", "check": "个人检查", "state": "enabled"}
        assert client.post(sample + "/experiences", headers=first, json=experience).is_success
        assert not client.get(sample + "/decisions", headers=second).json()["history"]
        reset = action(client, first, "reset")
        assert client.get(sample, headers=first).status_code == 401
        assert client.get(sample, headers=reset).json()["name"] == project["name"]
        assert not client.get(sample + "/decisions", headers=reset).json()["history"]
        assert client.get(sample, headers=second).json()["name"] == "另一份"
        mine = action(client, reset, "switch")
        assert client.get(PROJECTS + "/" + original, headers=mine).is_success
        client.post("/trial/action", headers=mine, data={"view": mine["X-Trial-View"], "action": "logout"})
        assert client.get(PROJECTS, headers=mine).status_code == 401
    with TestClient(build(root, ui), base_url=ORIGIN) as client:
        login = enter(client, a)
        assert client.get("/api/v1/records/" + draft["id"], headers=login).json()["fields"] == data["fields"]
        assert client.get(path, headers=login).json()[0]["id"] == chat


def test_authorized_workers_use_their_own_databases(trial, monkeypatch):
    root, ui, a, b = trial
    app = build(root, ui, allow_model=True)
    from app import llm, worker
    from app.database import current_engine

    analyzed = {}

    async def fake_analysis(inputs):
        analyzed[inputs["project"]["focus"]] = current_engine.get().url.database
        return {"summary": "已核查", "findings": []}

    monkeypatch.setattr(llm, "configuration", lambda: {"configured": True})
    monkeypatch.setattr(worker, "analyze", fake_analysis)
    with TestClient(app, base_url=ORIGIN) as client:
        for nickname, code in (("甲", a), ("乙", b)):
            client.cookies.clear()
            sample = action(client, enter(client, code), "switch")
            project_id = client.get(PROJECTS, headers=sample).json()[0]["id"]
            follow = PROJECTS + "/" + project_id + "/tracking"
            assert client.patch(follow, headers=sample, json={
                "enabled": True, "focus": nickname, "expected_version": 0,
            }).is_success
        deadline = time.monotonic() + 5
        while len(analyzed) < 2 and time.monotonic() < deadline:
            time.sleep(0.05)
        assert set(analyzed) == {"甲", "乙"}
        assert len(set(analyzed.values())) == 2
        assert all(Path(path).parent.parent == root and Path(path).name == "sample.db" for path in analyzed.values())
    with TestClient(build(root, ui), base_url=ORIGIN) as client:
        sample = action(client, enter(client, a), "switch")
        assert client.get(follow, headers=sample).json()["enabled"] is False


def test_same_sample_project_isolates_questions_calculations_and_plans(trial, monkeypatch):
    root, ui, a, b = trial
    app = build(root, ui, allow_model=True)
    from app import llm, worker

    async def analysis(inputs):
        row = inputs["records"][0]
        return {"summary": "已核查", "findings": [{
            "kind": "missing_evidence", "title": "缺少对照", "reason": "当前只有实测",
            "limitations": "不能排除条件差异", "suggestion": "补充空白对照",
            "evidence": [{"source_id": row["source_id"], "field": "results", "quote": row["results"]}]
        }]}

    monkeypatch.setattr(llm, "configuration", lambda: {"configured": True})
    monkeypatch.setattr(worker, "analyze", analysis)
    with TestClient(app, base_url=ORIGIN) as client:
        first = action(client, enter(client, a), "switch")
        client.cookies.clear()
        second = action(client, enter(client, b), "switch")
        pid = client.get(PROJECTS, headers=first).json()[0]["id"]
        base = PROJECTS + "/" + pid
        assert client.get(base, headers=first).json()["name"] == client.get(base, headers=second).json()["name"]

        def post(path, **data):
            response = client.post(path, headers=first, json={"request_id": str(uuid4()), **data})
            assert response.is_success, response.text
            return response.json()

        draft = post("/api/v1/records", project_id=pid, title="新增测量", experiment_date="2026-07-10",
                     results="原表实测已完成。", fields=[{"type": "table", "label": "质量记录",
                        "columns": ["标本", "质量"], "value": [["A", "12"]]}])
        row = post("/api/v1/records/" + draft["id"] + "/submit", expected_version=draft["version"])
        mapping = post(base + "/calculations", record_id=row["id"], expected_version=row["version"],
                       field_index=0, expected_mapping_version=0, mapping={"entity": "标本", "value": "质量", "unit": "mg"})
        assert client.patch(base + "/tracking", headers=first,
                            json={"enabled": True, "focus": "质量", "expected_version": 0}).is_success
        url = "/api/v1/notifications?record_id=" + row["id"]
        deadline = time.monotonic() + 5
        notices = []
        while not notices and time.monotonic() < deadline:
            time.sleep(0.05)
            notices = client.get(url, headers=first).json()
        assert notices
        source = notices[0]["id"]
        saved = post(base + "/questions", notification_id=source, question="是否补充空白对照？")
        linked = {"question": "是否补充空白对照？", "question_id": saved["id"], "question_version": 1}
        plan = post(base + "/plans", **linked)
        assert client.get(base + "/questions", headers=first).json()[0]["plans"][0]["id"] == plan["id"]
        assert not client.get(base + "/questions", headers=second).json()
        assert not client.get(base + "/decisions", headers=second).json()["history"]
        assert client.get(base + "/questions/origin/" + source, headers=second).status_code == 409
        assert client.post(base + "/plans", headers=second, json=dict(linked, request_id=str(uuid4()))).status_code == 409
        trace = base + f"/calculations/{mapping['id']}/records/{row['id']}/versions/{row['version']}"
        assert client.get(trace, headers=first).is_success
        assert client.get(trace, headers=second).status_code == 404
