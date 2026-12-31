import asyncio
import json
import time
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .database import SessionLocal, session
from .models import AssistantState, ChatMessage, Conversation, Project, Record, Revision, WORKSPACE_ID
from .services import begin_write, fingerprint, get_owned, now, view
from .llm import build_messages, generate_reply, public_configuration
from .literature import attach_passages

router = APIRouter(prefix="/assistant")
active_tasks = {}


class NewConversation(BaseModel):
    request_id: UUID


class SourceReference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["project", "record"]
    id: str = Field(min_length=1, max_length=100)
    version: int = Field(ge=1)


class SendMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    content: str = Field(min_length=1, max_length=16000)
    sources: list[SourceReference] = Field(default_factory=list, max_length=20)


def ordered_messages(db, conversation_id):
    return list(db.scalars(select(ChatMessage).where(ChatMessage.conversation_id == conversation_id)
                          .order_by(ChatMessage.position)))


def snapshot(db, source):
    if source.kind == "project":
        row = get_owned(db, Project, source.id)
        if row.version != source.version:
            raise HTTPException(409, "课题已更新，请移除后重新加入最新资料。")
        return {"kind": "project", "id": row.id, "version": row.version, "title": row.name,
                "description": row.description, "goal": row.goal, "criteria": row.criteria, "status": row.status}
    row = get_owned(db, Record, source.id)
    revision = db.scalar(select(Revision).where(Revision.record_id == row.id, Revision.version == source.version))
    if not revision:
        raise HTTPException(404, "引用的记录版本不存在")
    data = revision.snapshot
    return {"kind": "record", "id": row.id, "version": source.version, "title": data["title"],
            **{key: data[key] for key in ["experiment_date", "project_id", "kind", "plain_text", "conditions", "results", "thoughts", "next_steps"] if key != "kind"},
            "record_type": data["kind"]}


def event(kind, data):
    return f"event: {kind}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def persist_answer(identifier, content, status, error=""):
    with SessionLocal() as db:
        db.execute(update(ChatMessage).where(ChatMessage.id == identifier).values(content=content, status=status, error=error))
        db.commit()


def recover_interrupted(db):
    db.execute(update(ChatMessage).where(ChatMessage.status == "streaming")
               .values(status="interrupted", error="上次回答因服务重启中断，可重试回答。"))
    db.commit()


@router.get("/config")
def config():
    return public_configuration()


def remember_active(db, identifier):
    state = db.get(AssistantState, WORKSPACE_ID)
    if state:
        state.conversation_id = identifier
    else:
        db.add(AssistantState(workspace_id=WORKSPACE_ID, conversation_id=identifier))


@router.get("/resume")
def resume(db: Session = Depends(session)):
    state = db.get(AssistantState, WORKSPACE_ID)
    if state and state.conversation_id:
        row = db.scalar(select(Conversation).where(Conversation.id == state.conversation_id,
                                                   Conversation.workspace_id == WORKSPACE_ID))
        if row:
            return {"conversation_id": row.id}
    latest = db.scalar(select(Conversation).where(Conversation.workspace_id == WORKSPACE_ID,
                        select(ChatMessage.id).where(ChatMessage.conversation_id == Conversation.id).exists())
                       .order_by(Conversation.updated_at.desc()).limit(1))
    return {"conversation_id": latest.id if latest else None}


@router.post("/conversations/{identifier}/activate")
def activate(identifier: str, db: Session = Depends(session)):
    begin_write(db)
    get_owned(db, Conversation, identifier)
    remember_active(db, identifier)
    db.commit()
    return {"conversation_id": identifier}


@router.get("/conversations")
def conversations(db: Session = Depends(session)):
    return [view(row) for row in db.scalars(select(Conversation).where(Conversation.workspace_id == WORKSPACE_ID)
                                           .order_by(Conversation.updated_at.desc()))]


@router.post("/conversations", status_code=201)
def create_conversation(body: NewConversation, db: Session = Depends(session)):
    begin_write(db)
    identifier = str(body.request_id)
    previous = db.get(Conversation, identifier)
    if previous:
        return view(get_owned(db, Conversation, identifier))
    row = Conversation(id=identifier, workspace_id=WORKSPACE_ID, title="新的对话", created_at=now(), updated_at=now())
    db.add(row)
    remember_active(db, identifier)
    db.commit()
    return view(row)


@router.get("/conversations/{identifier}")
def conversation(identifier: str, db: Session = Depends(session)):
    return {**view(get_owned(db, Conversation, identifier)), "messages": [view(row) for row in ordered_messages(db, identifier)]}


@router.post("/conversations/{identifier}/messages")
def send_message(identifier: str, body: SendMessage, db: Session = Depends(session)):
    begin_write(db)
    row = get_owned(db, Conversation, identifier)
    if not body.content.strip():
        raise HTTPException(422, "请输入消息内容")
    request_hash = fingerprint(identifier, body.model_dump(mode="json", exclude={"request_id"}))
    previous = db.scalar(select(ChatMessage).where(ChatMessage.conversation_id == identifier,
                                                  ChatMessage.request_id == str(body.request_id), ChatMessage.role == "assistant"))
    if previous:
        if previous.request_hash != request_hash:
            raise HTTPException(409, "该消息已发送，请刷新对话核对。")
        async def replay():
            yield event("saved", {"assistant_id": previous.id})
            yield event("done", view(previous))
        return StreamingResponse(replay(), media_type="text/event-stream")
    history = ordered_messages(db, identifier)
    if any(message.status == "streaming" for message in history):
        raise HTTPException(409, "当前对话正在回答，请等待完成或停止后再发送。")
    selected = []
    identities = set()
    for source in body.sources:
        identity = (source.kind, source.id)
        if identity in identities:
            continue
        identities.add(identity)
        selected.append(snapshot(db, source))
    attach_passages(db, selected, body.content)
    user = ChatMessage(id=str(uuid4()), conversation_id=identifier, request_id=str(body.request_id), request_hash=request_hash,
                       role="user", position=len(history) + 1, content=body.content.strip(), sources=selected, status="completed", error="", created_at=now())
    assistant = ChatMessage(id=str(uuid4()), conversation_id=identifier, request_id=str(body.request_id), request_hash=request_hash,
                            role="assistant", position=len(history) + 2, content="", sources=[], status="streaming", error="", created_at=now())
    try:
        messages = build_messages([*history, user])
    except ValueError as error:
        raise HTTPException(413, str(error)) from error
    db.add_all([user, assistant])
    if not history:
        row.title = body.content.strip()[:36]
    row.updated_at = now()
    remember_active(db, identifier)
    db.commit()
    return stream_response(assistant.id, user.id, messages)


def stream_response(assistant_id, user_id, messages):
    async def stream():
        text = ""
        status = "completed"
        error = ""
        last_save = time.monotonic()
        active_tasks[assistant_id] = asyncio.current_task()
        try:
            yield event("saved", {"assistant_id": assistant_id, "user_id": user_id})
            async for delta in generate_reply(messages):
                text += delta
                if len(text) > 200000:
                    raise ValueError("回答较长，已保留收到的内容，请分步继续提问。")
                if time.monotonic() - last_save > 0.8:
                    persist_answer(assistant_id, text, "streaming")
                    last_save = time.monotonic()
                yield event("delta", {"text": delta})
            if not text:
                raise ValueError("模型未返回文字，请重试回答。")
        except asyncio.CancelledError:
            status = "cancelled"
            error = "已停止生成"
        except ValueError as failure:
            status, error = "failed", str(failure)
        except Exception:
            status, error = "failed", "模型连接未完成，已保留消息与收到的内容，请重试。"
        finally:
            persist_answer(assistant_id, text, status, error)
            active_tasks.pop(assistant_id, None)
        yield event("done", {"id": assistant_id, "content": text, "status": status, "error": error})
    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/conversations/{identifier}/messages/{message_id}/retry")
def retry(identifier: str, message_id: str, db: Session = Depends(session)):
    begin_write(db)
    get_owned(db, Conversation, identifier)
    history = ordered_messages(db, identifier)
    if not history or history[-1].id != message_id or history[-1].role != "assistant":
        raise HTTPException(409, "请从当前对话的最后一条回答继续操作。")
    row = history[-1]
    if row.status not in {"failed", "cancelled", "interrupted"}:
        raise HTTPException(409, "当前回答无需重试")
    messages = build_messages(history[:-1])
    row.status, row.content, row.error = "streaming", "", ""
    db.commit()
    return stream_response(row.id, None, messages)


@router.post("/conversations/{identifier}/messages/{message_id}/cancel")
async def cancel(identifier: str, message_id: str, db: Session = Depends(session)):
    get_owned(db, Conversation, identifier)
    row = db.get(ChatMessage, message_id)
    if not row or row.conversation_id != identifier:
        raise HTTPException(404, "消息不存在")
    task = active_tasks.get(message_id)
    if task:
        task.cancel()
    return {"status": "cancelled" if task else row.status}
