from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, func
from sqlalchemy.orm import sessionmaker

from app import main
from app.database import Base, session
from app.models import RecordTemplate, Revision, Workspace


@pytest.fixture
def client(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}", connect_args={"check_same_thread": False, "timeout": 15})
    @event.listens_for(engine, "connect")
    def pragmas(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA busy_timeout=15000")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(main, "SessionLocal", factory)
    def override():
        with factory() as db:
            yield db
    main.app.dependency_overrides[session] = override
    with TestClient(main.app) as test_client:
        yield test_client, factory
    main.app.dependency_overrides.clear()
    engine.dispose()


def payload(**changes):
    return {"request_id": str(uuid4()), "title": "实验记录", "experiment_date": "2026-12-30",
            "body": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "观察到颜色变浅"}]}]}, **changes}


def test_project_record_revision_and_submission(client):
    api, factory = client
    project = api.post("/api/v1/projects", json={"request_id": str(uuid4()), "name": "净水材料", "goal": "连续使用"}).json()
    created = api.post("/api/v1/records", json=payload(project_id=project["id"])).json()
    assert created["plain_text"] == "观察到颜色变浅"
    fields = {key: created[key] for key in ["title", "experiment_date", "project_id", "kind", "body", "conditions", "results", "thoughts", "next_steps"]}
    edited = api.patch(f"/api/v1/records/{created['id']}", json={**fields, "results": "43%", "expected_version": 1}).json()
    assert edited["version"] == 2
    assert api.patch(f"/api/v1/records/{created['id']}", json={**fields, "title": "旧版本覆盖", "expected_version": 1}).status_code == 409
    submitted = api.post(f"/api/v1/records/{created['id']}/submit", json={"request_id": str(uuid4()), "expected_version": 2}).json()
    assert submitted["status"] == "submitted" and submitted["version"] == 3
    history = api.get(f"/api/v1/records/{created['id']}/revisions").json()
    assert [row["version"] for row in history] == [3, 2, 1]
    assert history[-1]["snapshot"]["results"] == ""
    assert api.get("/api/v1/records", params={"q": "颜色"}).json()[0]["id"] == created["id"]
    assert api.get("/api/v1/dashboard?today=2026-12-30").json()["today_records"] == 1


def test_idempotency_and_noop_edits(client):
    api, factory = client
    body = payload()
    first = api.post("/api/v1/records", json=body)
    second = api.post("/api/v1/records", json=body)
    assert first.json() == second.json()
    assert api.post("/api/v1/records", json={**body, "title": "不同请求"}).status_code == 409
    row = first.json()
    fields = {key: row[key] for key in ["title", "experiment_date", "project_id", "kind", "body", "conditions", "results", "thoughts", "next_steps"]}
    assert api.patch(f"/api/v1/records/{row['id']}", json={**fields, "expected_version": 1}).json()["version"] == 1
    submit = {"request_id": str(uuid4()), "expected_version": 1}
    assert api.post(f"/api/v1/records/{row['id']}/submit", json=submit).json() == api.post(f"/api/v1/records/{row['id']}/submit", json=submit).json()
    assert len(api.get("/api/v1/records").json()) == 1
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Revision)) == 2


def test_validation_and_unavailable_project(client):
    api, _ = client
    assert api.post("/api/v1/records", json=payload(title=" ")).status_code == 422
    assert api.post("/api/v1/records", json=payload(project_id="missing")).status_code == 404
    assert api.post("/api/v1/records", json=payload(project_id="")).status_code == 422
    assert api.post("/api/v1/records", json=payload(body={"type": "doc", "content": [{"type": "script"}]})).status_code == 422
    assert api.post("/api/v1/records", json=payload(body={"type": "doc", "content": [{"type": "text", "text": 123}]})).status_code == 422
    assert api.get("/api/v1/records/missing").status_code == 404
    assert api.get("/api/v1/records").json() == []


def test_record_templates_are_reusable_snapshots(client):
    api, _ = client
    url = "/api/v1/record-templates"
    content = {"kind": "observation", "body": payload()["body"], "conditions": "环境", "results": "读数",
               "thoughts": "待解释", "next_steps": "复测"}
    request = {"request_id": str(uuid4()), "name": "  观察表  ", **content}
    created = api.post(url, json=request)
    assert created.status_code == 201
    template = created.json()
    assert template["name"] == "观察表"
    assert {key: template[key] for key in content} == content
    assert api.post(url, json=request).json() == template
    assert api.post(url, json={**request, "name": "别名"}).status_code == 409
    assert api.post(url, json={**request, "request_id": str(uuid4()), "name": "观察表"}).status_code == 409
    second = api.post(url, json={**request, "request_id": str(uuid4()), "name": "另一份"}).json()
    assert api.get(url).json() == [second, template]
    assert api.get("/api/v1/records").json() == []

    record = api.post("/api/v1/records", json=payload(**content, title="今天的观察")).json()
    assert api.delete(f"{url}/{template['id']}").status_code == 200
    assert api.get(url).json() == [second]
    assert api.get(f"/api/v1/records/{record['id']}").json() == record
    assert len(api.get(f"/api/v1/records/{record['id']}/revisions").json()) == 1


def test_record_template_validation_and_workspace(client):
    api, factory = client
    url = "/api/v1/record-templates"
    request = {"request_id": str(uuid4()), "name": "观察表", "body": payload()["body"]}
    for invalid in [{"name": " "}, {"name": "a" * 81}, {"kind": "invalid"}, {"conditions": "a" * 30001},
                    {"body": {"type": "doc", "content": [{"type": "script"}]}}, {"project_id": "other"}]:
        assert api.post(url, json={**request, **invalid}).status_code == 422
    with factory() as db:
        db.add(Workspace(id="other", name="其他工作区"))
        db.flush()
        db.add(RecordTemplate(id="hidden", workspace_id="other", name=request["name"], body=request["body"], created_at="2026-12-30"))
        db.commit()
    assert api.get(url).json() == []
    assert api.delete(url + "/hidden").status_code == 404
    assert api.post(url, json=request).status_code == 201


def test_concurrent_updates_and_retry(client):
    api, _ = client
    row = api.post("/api/v1/records", json=payload()).json()
    fields = {key: row[key] for key in ["title", "experiment_date", "project_id", "kind", "body", "conditions", "results", "thoughts", "next_steps"]}
    def update(title):
        return api.patch(f"/api/v1/records/{row['id']}", json={**fields, "title": title, "expected_version": 1})
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(update, ["并发甲", "并发乙"]))
    assert sorted(response.status_code for response in responses) == [200, 409]
    winner = next(response.json() for response in responses if response.status_code == 200)
    retry = update(winner["title"])
    assert retry.status_code == 200 and retry.json()["version"] == 2
    assert len(api.get(f"/api/v1/records/{row['id']}/revisions").json()) == 2


def test_project_idempotency_and_version_conflict(client):
    api, _ = client
    body = {"request_id": str(uuid4()), "name": "测试课题", "goal": "验证条件"}
    first = api.post("/api/v1/projects", json=body).json()
    assert api.post("/api/v1/projects", json=body).json() == first
    fields = {key: first[key] for key in ["name", "description", "goal", "criteria", "status"]}
    assert api.patch(f"/api/v1/projects/{first['id']}", json={**fields, "status": "paused", "expected_version": 1}).json()["version"] == 2
    assert api.patch(f"/api/v1/projects/{first['id']}", json={**fields, "status": "archived", "expected_version": 1}).status_code == 409
    assert len(api.get("/api/v1/projects", params={"status": "paused", "q": "条件"}).json()) == 1


def test_optional_examples_are_repeatable(client, monkeypatch):
    from app import seed
    api, factory = client
    monkeypatch.setattr(seed, "SessionLocal", factory)
    seed.seed()
    seed.seed()
    assert len(api.get("/api/v1/projects").json()) == 2
    records = api.get("/api/v1/records").json()
    assert len(records) == 2
    assert all("合成示例" in row["title"] for row in records)
    assert all(len(api.get(f"/api/v1/records/{row['id']}/revisions").json()) == 1 for row in records)
