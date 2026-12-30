import asyncio
import json
from uuid import uuid4

import httpx
from sqlalchemy import select

from test_api import client, payload
from app import assistant, llm
from app.models import ChatMessage


def conversation(api):
    return api.post("/api/v1/assistant/conversations", json={"request_id": str(uuid4())}).json()["id"]


def test_sources_snapshots_and_idempotency(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(assistant, "SessionLocal", factory)
    calls = []
    async def fake_reply(messages):
        calls.append(messages)
        yield "先核对同一样片的处理条件。"
        yield "依据 [资料1] 与 [资料2]。"
    monkeypatch.setattr(assistant, "generate_reply", fake_reply)
    project = api.post("/api/v1/projects", json={"request_id": str(uuid4()), "name": "净水研究", "goal": "连续使用"}).json()
    record = api.post("/api/v1/records", json=payload(title="已选资料", project_id=project["id"], results="43%")).json()
    api.post("/api/v1/records", json=payload(title="未选资料", results="不能发送这一段"))
    identifier = conversation(api)
    body = {"request_id": str(uuid4()), "content": "下一步怎么验证？", "sources": [
        {"kind": "project", "id": project["id"], "version": 1}, {"kind": "record", "id": record["id"], "version": 1}]}
    response = api.post(f"/api/v1/assistant/conversations/{identifier}/messages", json=body)
    assert response.status_code == 200 and "event: delta" in response.text
    assert "43%" in json.dumps(calls, ensure_ascii=False)
    assert "不能发送这一段" not in json.dumps(calls, ensure_ascii=False)
    api.post(f"/api/v1/assistant/conversations/{identifier}/messages", json=body)
    assert len(calls) == 1
    assert api.post(f"/api/v1/assistant/conversations/{identifier}/messages", json={**body, "content": "不同内容"}).status_code == 409
    fields = {key: record[key] for key in ["title", "experiment_date", "project_id", "kind", "body", "conditions", "results", "thoughts", "next_steps"]}
    api.patch('/api/v1/records/' + record['id'], json={**fields, "results": "92%", "expected_version": 1})
    detail = api.get(f"/api/v1/assistant/conversations/{identifier}").json()
    assert len(detail["messages"]) == 2 and detail["messages"][1]["status"] == "completed"
    assert detail["messages"][0]["sources"][1]["results"] == "43%"
    assert api.get("/api/v1/assistant/conversations").json()[0]["title"] == body["content"]


def test_failed_reply_retry_and_restart(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(assistant, "SessionLocal", factory)
    async def fail(messages):
        yield "部分内容。"
        raise ValueError("测试连接中断")
    monkeypatch.setattr(assistant, "generate_reply", fail)
    identifier = conversation(api)
    api.post(f"/api/v1/assistant/conversations/{identifier}/messages", json={"request_id": str(uuid4()), "content": "你好"})
    answer = api.get(f"/api/v1/assistant/conversations/{identifier}").json()["messages"][-1]
    assert answer["status"] == "failed" and answer["content"] == "部分内容。"
    async def success(messages):
        yield "重试成功。"
    monkeypatch.setattr(assistant, "generate_reply", success)
    assert api.post(f"/api/v1/assistant/conversations/{identifier}/messages/{answer['id']}/retry", json={}).status_code == 200
    detail = api.get(f"/api/v1/assistant/conversations/{identifier}").json()
    assert len(detail["messages"]) == 2 and detail["messages"][-1]["content"] == "重试成功。"
    with factory() as db:
        row = db.get(ChatMessage, answer["id"])
        row.status = "streaming"
        db.commit()
        assistant.recover_interrupted(db)
    assert api.get(f"/api/v1/assistant/conversations/{identifier}").json()["messages"][-1]["status"] == "interrupted"
    assert set(api.get("/api/v1/assistant/config").json()) == {"configured", "model"}


def test_context_limits_and_missing_references(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(assistant, "SessionLocal", factory)
    identifier = conversation(api)
    record = api.post("/api/v1/records", json=payload()).json()
    invalid = api.post(f"/api/v1/assistant/conversations/{identifier}/messages", json={"request_id": str(uuid4()), "content": "分析", "sources": [{"kind": "record", "id": record["id"], "version": 99}]})
    assert invalid.status_code == 404
    references = []
    for index in range(4):
        row = api.post("/api/v1/records", json=payload(title=f"长资料{index}", results="测" * 25000)).json()
        references.append({"kind": "record", "id": row["id"], "version": 1})
    result = api.post(f"/api/v1/assistant/conversations/{identifier}/messages", json={"request_id": str(uuid4()), "content": "分析", "sources": references})
    assert result.status_code == 413
    assert api.get(f"/api/v1/assistant/conversations/{identifier}").json()["messages"] == []


def test_compatible_stream_and_model_options(monkeypatch):
    captured = []
    async def handle(request):
        captured.append(json.loads(request.content))
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content='data: {"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
    original_client = httpx.AsyncClient
    monkeypatch.setattr(llm, "configuration", lambda: {"configured": True, "base_url": "http://model.test/v1", "api_key": "test-only", "model": "test-model", "temperature": 0.1, "enable_thinking": False})
    monkeypatch.setattr(llm.httpx, "AsyncClient", lambda **kwargs: original_client(transport=httpx.MockTransport(handle), **kwargs))
    async def collect():
        return "".join([part async for part in llm.generate_reply([{"role": "user", "content": "你好"}])])
    assert asyncio.run(collect()) == "你好"
    assert captured[0]["enable_thinking"] is False and captured[0]["temperature"] == 0.1


def test_resume_old_conversation_and_continue_with_history(client, monkeypatch):
    api, factory = client
    monkeypatch.setattr(assistant, "SessionLocal", factory)
    captured = []
    async def reply(messages):
        captured.append(messages)
        yield "已收到实验代号。"
    monkeypatch.setattr(assistant, "generate_reply", reply)
    assert api.get("/api/v1/assistant/resume").json()["conversation_id"] is None
    first = conversation(api)
    api.post(f"/api/v1/assistant/conversations/{first}/messages", json={"request_id": str(uuid4()), "content": "实验代号 MEMORY-42"})
    second = conversation(api)
    assert api.get("/api/v1/assistant/resume").json()["conversation_id"] == second
    assert api.post(f"/api/v1/assistant/conversations/{first}/activate").status_code == 200
    assert api.get("/api/v1/assistant/resume").json()["conversation_id"] == first
    api.post(f"/api/v1/assistant/conversations/{first}/messages", json={"request_id": str(uuid4()), "content": "之前的实验代号是什么？"})
    assert any(message["role"] == "user" and message["content"] == "实验代号 MEMORY-42" for message in captured[-1])
    assert any(message["role"] == "assistant" and message["content"] == "已收到实验代号。" for message in captured[-1])
    assert len(api.get(f"/api/v1/assistant/conversations/{first}").json()["messages"]) == 4
    from app.models import AssistantState
    with factory() as db:
        db.query(AssistantState).delete()
        db.commit()
    assert api.get("/api/v1/assistant/resume").json()["conversation_id"] == first
