import json
from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjectFields(Input):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=10000)
    goal: str = Field(default="", max_length=10000)
    criteria: str = Field(default="", max_length=10000)
    status: Literal["active", "paused", "archived"] = "active"

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, value):
        if not value.strip():
            raise ValueError("请输入课题名称")
        return value.strip()


class ProjectCreate(ProjectFields):
    request_id: UUID


class ProjectEdit(ProjectFields):
    expected_version: int = Field(ge=1)


class RecordFields(Input):
    title: str = Field(min_length=1, max_length=200)
    experiment_date: date
    project_id: str | None = Field(default=None, min_length=1, max_length=100)
    kind: Literal["experiment", "observation", "discussion", "note"] = "experiment"
    body: dict = Field(default_factory=lambda: {"type": "doc", "content": [{"type": "paragraph"}]})
    conditions: str = Field(default="", max_length=30000)
    results: str = Field(default="", max_length=30000)
    thoughts: str = Field(default="", max_length=30000)
    next_steps: str = Field(default="", max_length=30000)

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, value):
        if not value.strip():
            raise ValueError("请输入记录标题")
        return value.strip()

    @field_validator("body")
    @classmethod
    def valid_document(cls, value):
        if len(json.dumps(value, ensure_ascii=False)) > 500000 or value.get("type") != "doc":
            raise ValueError("正文格式不正确或内容过长")
        nodes = {"doc", "paragraph", "text", "heading", "bulletList", "orderedList", "listItem",
                 "blockquote", "codeBlock", "hardBreak", "horizontalRule"}

        def validate(node, depth=0):
            if depth > 40 or not isinstance(node, dict) or node.get("type") not in nodes:
                raise ValueError("正文包含不支持的内容")
            if "text" in node and not isinstance(node["text"], str):
                raise ValueError("正文文本格式错误")
            if "attrs" in node and not isinstance(node["attrs"], dict):
                raise ValueError("正文属性格式错误")
            marks = node.get("marks", [])
            if not isinstance(marks, list):
                raise ValueError("正文标记格式错误")
            for mark in marks:
                if not isinstance(mark, dict) or mark.get("type") not in {"bold", "italic", "strike", "code"}:
                    raise ValueError("正文标记格式错误")
            content = node.get("content", [])
            if not isinstance(content, list):
                raise ValueError("正文结构错误")
            for child in content:
                validate(child, depth + 1)

        validate(value)
        return value


class RecordCreate(RecordFields):
    request_id: UUID


class RecordEdit(RecordFields):
    expected_version: int = Field(ge=1)


class Submit(Input):
    request_id: UUID
    expected_version: int = Field(ge=1)


def plain_text(node):
    if node.get("type") == "text":
        return node.get("text", "")
    if node.get("type") == "hardBreak":
        return "\n"
    text = "".join(plain_text(child) for child in node.get("content", []))
    return text + ("\n" if node.get("type") in {"paragraph", "heading", "listItem", "codeBlock"} else "")
