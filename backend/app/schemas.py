import json
import re
from datetime import date
from math import isfinite
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, field_validator
from typing_extensions import NotRequired, TypedDict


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


class InsightCorrection(Input):
    score: int = Field(strict=True, ge=0, le=100)
    expected_version: int = Field(strict=True, ge=1)
    expected_project_version: int = Field(strict=True, ge=1)
    expected_model_version: int = Field(strict=True, ge=1)


Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class RecordField(TypedDict):
    __pydantic_config__ = ConfigDict(extra="forbid")
    type: Literal["text", "number", "date", "checkbox", "single", "multiple", "table", "section"]
    label: Label
    unit: NotRequired[Annotated[str, Field(max_length=40)]]
    options: NotRequired[Annotated[list[Label], Field(min_length=1, max_length=100)]]
    columns: NotRequired[Annotated[list[Label], Field(min_length=1, max_length=24)]]
    value: NotRequired[str | StrictBool | list[str] | list[list[str]]]


def validate_field(field):
    kind = field["type"]
    if ("options" in field) != (kind in ("single", "multiple")) or ("columns" in field) != (kind == "table"):
        raise ValueError("选择字段须提供选项，表格须提供列名")
    names = field.get("options", field.get("columns", []))
    if len(names) != len(set(names)):
        raise ValueError("选项或列名不能重复")
    if "value" not in field:
        return
    value = field["value"]
    if kind == "table":
        if not isinstance(value, list) or len(value) > 200 or any(
                not isinstance(row, list) or len(row) != len(names) or any(len(cell) > 2000 for cell in row) for row in value):
            raise ValueError("表格须与列名对应，最多 200 行，每格最多 2000 字")
    elif kind == "multiple":
        if not isinstance(value, list) or any(choice not in names for choice in value) or len(set(value)) != len(value):
            raise ValueError("多选值须来自选项且不能重复")
    elif kind == "checkbox":
        if not isinstance(value, bool):
            raise ValueError("勾选框仅接受布尔值")
    elif not isinstance(value, str) or len(value) > 30000:
        raise ValueError("字段值须为不超过 30000 字的文本")
    elif value:
        if kind == "number" and (not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", value, re.ASCII)
                                 or not isfinite(float(value))):
            raise ValueError("请填写有效数字")
        if kind == "date" and date.fromisoformat(value).isoformat() != value:
            raise ValueError("请填写有效日期")
        if kind == "section" or (kind == "single" and value not in names):
            raise ValueError("字段值不符合字段定义")


class RecordContent(Input):
    kind: Literal["experiment", "observation", "discussion", "note"] = "experiment"
    body: dict = Field(default_factory=lambda: {"type": "doc", "content": [{"type": "paragraph"}]})
    conditions: str = Field(default="", max_length=30000)
    results: str = Field(default="", max_length=30000)
    thoughts: str = Field(default="", max_length=30000)
    next_steps: str = Field(default="", max_length=30000)
    fields: list[RecordField] = Field(default_factory=list, max_length=100)

    @field_validator("fields")
    @classmethod
    def valid_fields(cls, fields):
        if len(json.dumps(fields, ensure_ascii=False)) > 2_000_000:
            raise ValueError("自定义字段内容过长")
        for field in fields:
            validate_field(field)
        return fields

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


class RecordTemplateCreate(RecordContent):
    name: str = Field(min_length=1, max_length=80)
    request_id: UUID

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, value):
        if not value.strip():
            raise ValueError("请输入模板名称")
        return value.strip()


class RecordFields(RecordContent):
    title: str = Field(min_length=1, max_length=200)
    experiment_date: date
    project_id: str | None = Field(default=None, min_length=1, max_length=100)
    predecessor_ids: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(default_factory=list, max_length=100)

    @field_validator("predecessor_ids")
    @classmethod
    def distinct_predecessors(cls, ids):
        if len(ids) != len(set(ids)):
            raise ValueError("前序记录不能重复")
        return ids

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, value):
        if not value.strip():
            raise ValueError("请输入记录标题")
        return value.strip()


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


def field_lines(fields):
    for field in fields:
        value = field.get("value")
        if not value:
            continue
        label = field["label"]
        if field["type"] == "table":
            for row in value:
                cells = [f"{name}：{cell.strip()}" for name, cell in zip(field["columns"], row) if cell.strip()]
                if cells:
                    yield label + " · " + "，".join(cells)
        else:
            if field["type"] == "multiple":
                value = "、".join(value)
            elif field["type"] == "checkbox":
                value = "已勾选"
            if value.strip():
                yield f"{label}：{value.strip()} {field.get('unit', '')}".rstrip()


def record_text(body, fields):
    return "\n".join([plain_text(body).strip(), *field_lines(fields)]).strip()
