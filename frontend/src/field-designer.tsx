import { useState } from "react";
import { App, Button, Input, Modal } from "antd";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  CalendarDays,
  CircleDot,
  Copy,
  Hash,
  Heading,
  ListChecks,
  SquareCheck,
  Table2,
  Trash2,
} from "lucide-react";
import { ContentPreview, type RecordContent } from "./record-content";
import type { LabField } from "./api";
import { emptyFields, LabFields } from "./lab-fields";

const palette = [
  ["section", "分组标题", Heading],
  ["text", "文本", AlignLeft],
  ["number", "数值", Hash],
  ["date", "日期", CalendarDays],
  ["checkbox", "勾选框", SquareCheck],
  ["single", "单选", CircleDot],
  ["multiple", "多选", ListChecks],
  ["table", "数据表", Table2],
] as const;

function create(type: LabField["type"]): LabField {
  const label = {
    section: "实验条件",
    text: "样品编号",
    number: "温度",
    date: "校准日期",
    checkbox: "已完成仪器校准",
    single: "样品组别",
    multiple: "观察现象",
    table: "原始读数",
  }[type];
  if (type === "table")
    return { type, label, columns: ["样品", "时间 (s)", "读数"] };
  if (type === "multiple")
    return { type, label, options: ["变色", "沉淀", "气泡"] };
  if (type === "single") return { type, label, options: ["实验组", "对照组"] };
  return { type, label, unit: type === "number" ? "°C" : undefined };
}

function errorFor(field: LabField) {
  if (!field.label.trim()) return "请填写字段名称";
  const list = field.options ?? field.columns;
  if (!list) return;
  if (list.length > (field.columns ? 24 : 100))
    return "每张表最多 24 列，每组最多 100 个选项";
  const names = list.map((v) => v.trim());
  if (
    names.some((v) => !v || v.length > 120) ||
    new Set(names).size !== list.length
  )
    return "请逐行填写 1–120 字的名称，各行不能重复";
  const values = field.value;
  if (
    field.options &&
    values &&
    [values].flat().some((v) => !names.includes(String(v)))
  )
    return "请先在记录中取消原有选择，再更改已选项";
}

export function FieldDesigner({
  record,
  close,
  apply,
  save,
}: {
  record: RecordContent;
  close: () => void;
  apply: (fields: LabField[]) => void;
  save: (fields: LabField[]) => void;
}) {
  const [preview, setPreview] = useState<LabField[]>();
  const initial = record.fields;
  const [items, setItems] = useState(initial);
  const [index, select] = useState(0);
  const { modal } = App.useApp();
  const active = items[index];
  const grouping = active?.columns ? "columns" : "options";
  const list = active?.[grouping];
  const locked =
    !!active?.columns &&
    !!(active.value as string[][])?.some((row) => row.some(Boolean));
  const invalid = items.findIndex((item) => !!errorFor(item));
  const changed = JSON.stringify(items) !== JSON.stringify(initial);
  function update(patch: Partial<LabField>) {
    setItems(items.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  }
  function insert(item: LabField) {
    const next = items.slice();
    const pos = active ? index + 1 : 0;
    next.splice(pos, 0, item);
    setItems(next);
    select(pos);
    requestAnimationFrame(() =>
      document
        .querySelector(".designer-list [aria-pressed=true]")
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  function move(delta: number) {
    const next = items.slice();
    next.splice(index, 1);
    next.splice(index + delta, 0, active);
    setItems(next);
    select(index + delta);
  }
  function remove() {
    modal.confirm({
      title: "移除「" + active.label + "」和它的填写内容？",
      okText: "移除字段",
      cancelText: "保留",
      onOk() {
        setItems(items.filter((_, i) => i !== index));
        select(Math.max(0, index - 1));
      },
    });
  }
  function finish(action: (fields: LabField[]) => void) {
    action(
      items.map((item) => {
        const field = { ...item, label: item.label.trim() };
        if (item.options) field.options = item.options.map((v) => v.trim());
        if (item.columns) {
          field.columns = item.columns.map((v) => v.trim());
          if (Array.isArray(item.value))
            field.value = (item.value as string[][]).map((row) =>
              field.columns!.map((_, i) => row[i] ?? ""),
            );
        }
        return field;
      }),
    );
  }
  return (
    <Modal
      centered
      open
      width={970}
      className="designer-dialog"
      title={
        <div className="designer-heading">
          <span>设计模板</span>
          <Button
            type="link"
            size="small"
            disabled={invalid !== -1 || !items.length}
            onClick={() => finish(setPreview)}
          >
            完整预览
          </Button>
        </div>
      }
      onCancel={() =>
        changed
          ? modal.confirm({
              title: "放弃本次字段调整？",
              okText: "放弃调整",
              cancelText: "继续设计",
              onOk: close,
            })
          : close()
      }
      footer={
        <>
          <Button
            disabled={invalid !== -1 || !items.length}
            icon={<BookmarkPlus size={15} />}
            onClick={() => finish(save)}
          >
            另存为模板
          </Button>
          <Button
            type="primary"
            disabled={invalid !== -1 || !changed}
            onClick={() => finish(apply)}
          >
            应用到记录
          </Button>
        </>
      }
    >
      <Modal
        open={!!preview}
        title="整份记录预览"
        onCancel={() => setPreview(undefined)}
        footer={null}
        width={800}
      >
        {preview && (
          <article className="template-sheet designer-sheet">
            <div className="template-fields">
              <ContentPreview value={{ ...record, fields: preview }} template />
            </div>
          </article>
        )}
      </Modal>
      <div className="designer-palette">
        {palette.map(([type, title, Icon]) => (
          <button
            type="button"
            key={type}
            disabled={items.length >= 100}
            onClick={() => insert(create(type))}
          >
            <Icon size={17} />
            {title}
          </button>
        ))}
      </div>
      <div className="designer-body">
        <div className="designer-order">
          <strong>字段顺序 · {items.length}</strong>
          <div className="designer-list">
            {items.map(({ label, type }, i) => {
              const Icon = palette.find((p) => p[0] === type)![2];
              return (
                <button
                  type="button"
                  key={i}
                  aria-pressed={i === index}
                  onClick={() => select(i)}
                >
                  <Icon size={15} />
                  <span>{label || "未命名"}</span>
                  {errorFor(items[i]) && <b>!</b>}
                </button>
              );
            })}
            {!items.length && <p>点击上方控件，添加第一个字段。</p>}
          </div>
        </div>
        <div className="designer-edit">
          {active ? (
            <>
              <div className="designer-tools">
                <strong>
                  {palette.find((p) => p[0] === active.type)?.[1]}设置
                </strong>
                <Button
                  size="small"
                  title="上移"
                  aria-label="上移字段"
                  disabled={index === 0}
                  icon={<ArrowUp size={15} />}
                  onClick={() => move(-1)}
                />
                <Button
                  size="small"
                  title="下移"
                  aria-label="下移字段"
                  disabled={index === items.length - 1}
                  icon={<ArrowDown size={15} />}
                  onClick={() => move(1)}
                />
                <Button
                  size="small"
                  title="复制空白字段"
                  aria-label="复制空白字段"
                  disabled={items.length >= 100}
                  icon={<Copy size={15} />}
                  onClick={() => insert(emptyFields([active])[0])}
                />
                <Button
                  size="small"
                  title="移除字段"
                  aria-label="移除字段"
                  danger
                  icon={<Trash2 size={15} />}
                  onClick={remove}
                />
              </div>
              <div className="designer-input">
                <label>
                  字段名称
                  <Input
                    aria-label="字段名称"
                    value={active.label}
                    maxLength={120}
                    onChange={(e) => update({ label: e.target.value })}
                  />
                </label>
                {active.type === "number" && (
                  <label>
                    单位
                    <Input
                      aria-label="单位"
                      maxLength={40}
                      value={active.unit}
                      onChange={(e) => update({ unit: e.target.value })}
                    />
                  </label>
                )}
              </div>
              {list && (
                <label>
                  {active.columns ? "表头与单位" : "备选项"} · 每行一个
                  <Input.TextArea
                    aria-label={active.columns ? "表头与单位" : "备选项"}
                    autoSize={{ minRows: 3, maxRows: 6 }}
                    value={list.join("\n")}
                    readOnly={locked}
                    onChange={(e) =>
                      update({ [grouping]: e.target.value.split("\n") })
                    }
                  />
                  {locked && (
                    <small>
                      已填读数的表头锁定。复制空白字段后可重新设置。
                    </small>
                  )}
                </label>
              )}
              {invalid !== -1 && (
                <p role="alert">
                  第 {invalid + 1} 项 · {errorFor(items[invalid])}
                </p>
              )}
              <div className="designer-preview">
                <strong>字段预览</strong>
                {!errorFor(active) && (
                  <LabFields
                    fields={[
                      {
                        ...active,
                        value:
                          active.type === "table" ? undefined : active.value,
                      },
                    ]}
                  />
                )}
              </div>
            </>
          ) : (
            <div className="designer-empty">
              <Table2 size={32} />
              <h3>从实验要记录的因素开始</h3>
              <p>
                用数值记录变量，勾选框核对步骤，数据表收集重复测量。也可以先应用内置模板，再调整字段。
              </p>
            </div>
          )}
        </div>
      </div>
      <p className="designer-tip">
        新字段插在当前项之后。应用只修改本次记录，已保存的模板保持不变。
      </p>
    </Modal>
  );
}
