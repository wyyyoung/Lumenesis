import { App, Checkbox, Input, Radio, Button } from "antd";
import { Plus, Trash2 } from "lucide-react";
import type { LabField } from "./api";
import "./lab-fields.css";

export function emptyFields(fields: LabField[]): LabField[] {
  return fields.map(({ value, ...field }) => field);
}

export function firstAnswer(fields: LabField[]) {
  return fields.find(({ value }) =>
    Array.isArray(value)
      ? value.flat().some((cell) => cell.trim())
      : typeof value === "string"
        ? value.trim()
        : value,
  )?.label;
}

export function invalidNumber(fields: LabField[]) {
  return fields.find(
    ({ type, value }) =>
      type === "number" &&
      value &&
      (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(String(value)) ||
        !Number.isFinite(Number(value))),
  );
}

type Update = (value: LabField["value"]) => void;

function MeasurementTable({ field, set }: { field: LabField; set?: Update }) {
  const { message, modal } = App.useApp();
  const columns = field.columns!;
  const blank = () => columns.map(() => "");
  const rows =
    Array.isArray(field.value) && field.value.length
      ? (field.value as string[][])
      : [blank()];
  function enter(r: number, c: number, data: string[][]) {
    if (
      r + data.length > 200 ||
      data.some(
        (row) =>
          row.length + c > columns.length ||
          row.some((cell) => cell.length > 2000),
      )
    ) {
      message.warning(
        "粘贴范围超出表格。请检查列数，每表最多 200 行，每格最多 2000 字。",
      );
      return;
    }
    const updated = rows.slice();
    data.forEach((cells, i) => {
      const row = [...(updated[r + i] || blank())];
      row.splice(c, cells.length, ...cells);
      updated[r + i] = row;
    });
    set?.(updated);
  }
  return (
    <>
      <div className="lab-scroll">
        <table aria-label={field.label}>
          <thead>
            <tr>
              <th scope="col">#</th>
              {columns.map((col, i) => (
                <th scope="col" key={i}>
                  {col}
                </th>
              ))}
              {set && <th scope="col">操作</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th scope="row">{r + 1}</th>
                {row.map((cell, c) => (
                  <td key={c}>
                    {set ? (
                      <input
                        aria-label={
                          field.label + " 第" + (r + 1) + "行 " + columns[c]
                        }
                        maxLength={2000}
                        value={cell}
                        onChange={(e) => enter(r, c, [[e.target.value]])}
                        onPaste={(e) => {
                          const raw = e.clipboardData
                            .getData("text/plain")
                            .replace(/\r\n?/g, "\n")
                            .replace(/\n$/, "");
                          if (/[\t\n]/.test(raw) || raw.length > 2000) {
                            e.preventDefault();
                            enter(
                              r,
                              c,
                              raw.split("\n").map((line) => line.split("\t")),
                            );
                          }
                        }}
                      />
                    ) : (
                      cell || <span className="lab-blank">—</span>
                    )}
                  </td>
                ))}
                {set && (
                  <td>
                    <button
                      type="button"
                      aria-label={"删除第" + (r + 1) + "行"}
                      onClick={() => {
                        const remove = () =>
                          set(rows.filter((_, i) => i !== r));
                        if (row.some(Boolean))
                          modal.confirm({
                            title: "删除第 " + (r + 1) + " 行读数？",
                            okText: "删除该行",
                            cancelText: "保留",
                            onOk: remove,
                          });
                        else remove();
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {set && (
        <div className="lab-table-foot">
          <Button
            size="small"
            icon={<Plus size={14} />}
            disabled={rows.length >= 200}
            onClick={() => set([...rows, blank()])}
          >
            添加一行
          </Button>
          <span>可从电子表格粘贴多行读数</span>
        </div>
      )}
    </>
  );
}

function Control({ field, set }: { field: LabField; set?: Update }) {
  const { type, label, unit, options, value } = field;
  const text = typeof value === "string" ? value : "";
  if (type === "section") return <strong>{label}</strong>;
  if (type === "checkbox")
    return (
      <Checkbox
        disabled={!set}
        checked={value === true}
        onChange={(e) => set?.(e.target.checked)}
      >
        {label}
      </Checkbox>
    );
  return (
    <>
      <div className="lab-label">
        {label}
        {unit && <em>{unit}</em>}
      </div>
      {type === "table" ? (
        <MeasurementTable field={field} set={set} />
      ) : type === "multiple" ? (
        <Checkbox.Group
          aria-label={label}
          disabled={!set}
          options={options}
          value={(value as string[]) || []}
          onChange={(v) => set?.(v as string[])}
        />
      ) : type === "single" ? (
        <div className="lab-radio">
          <Radio.Group
            aria-label={label}
            disabled={!set}
            options={options}
            value={text}
            onChange={(e) => set?.(e.target.value)}
          />
          {set && text && (
            <button type="button" onClick={() => set("")}>
              清空
            </button>
          )}
        </div>
      ) : !set ? (
        <div className={"lab-answer" + (!text ? " lab-blank" : "")}>
          {text ||
            (type === "date"
              ? "年 / 月 / 日"
              : type === "number"
                ? "填写数值"
                : "填写内容")}
        </div>
      ) : type === "text" ? (
        <Input.TextArea
          aria-label={label}
          autoSize={{ minRows: 1, maxRows: 8 }}
          maxLength={30000}
          value={text}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <Input
          aria-label={label}
          type={type === "date" ? "date" : "text"}
          value={text}
          status={invalidNumber([field]) ? "error" : undefined}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </>
  );
}

export function LabFields({
  fields,
  onChange,
  disabled = false,
}: {
  fields: LabField[];
  onChange?: (fields: LabField[]) => void;
  disabled?: boolean;
}) {
  if (!fields?.length) return null;
  return (
    <div className="lab-form">
      <div className="lab-grid">
        {fields.map((field, i) => (
          <div className={"lab-item lab-" + field.type} key={i}>
            <Control
              field={field}
              set={
                onChange && !disabled
                  ? (value) =>
                      onChange(
                        fields.map((item, n) =>
                          n === i ? { ...item, value } : item,
                        ),
                      )
                  : undefined
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
}
