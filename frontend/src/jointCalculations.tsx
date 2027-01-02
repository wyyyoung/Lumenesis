import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "antd";
import { Link } from "react-router-dom";
import { write } from "./api";
import type { Mapping, Result, SourceTable } from "./calculations";

type Reference = Pick<SourceTable, "record_id" | "field_index" | "version">;
type JointMapping = Mapping & {
  mode: string;
  batch: string;
  condition_entity: string;
  condition_batch: string;
  additional_times: string[];
};
export type JointRule = {
  id: string;
  version: number;
  label: string;
  mapping: JointMapping;
  readings: Reference[];
  conditions: Reference[];
  problems: string[];
};
type Cell = Reference & {
  title: string;
  label: string;
  entity: string;
  group: string;
  row: number;
  column: string;
  value: string;
  role: string;
  point: string;
};
type Sample = Result["samples"][number] & {
  key: string;
  cells: Cell[];
  treatment_value?: number;
  control_value?: number;
};
export type JointResult = Omit<Result, "samples" | "excluded"> & {
  mapping_version: number;
  versions: Record<string, number>;
  target_time: string;
  control: string;
  original_control: string;
  samples: Sample[];
  excluded: (Result["excluded"][number] & { cells: Cell[] })[];
  cohorts?: Record<string, string[]>;
};
type PanelProps = {
  tables: SourceTable[];
  rules: JointRule[];
  results: JointResult[];
  endpoint: string;
  suggest: (field: SourceTable["field"]) => Mapping;
  unitOf: (column: string) => string;
};

const key = (t: Reference) => t.record_id + ":" + t.field_index;
const reference = ({ record_id, field_index, version }: Reference) => ({
  record_id,
  field_index,
  version,
});
const format = (v: number) =>
  v.toLocaleString("zh-CN", { maximumFractionDigits: 4 });

function SourceCells({ cells }: { cells: Cell[] }) {
  // Shared condition cells can justify several technical replicates.
  const distinct = new Map(
    cells.map((c) => [JSON.stringify([key(c), c.row, c.column]), c]),
  );
  const priority = (c: Cell) =>
    c.role === "目标" || c.role === "基线" ? 0 : 1;
  const rows = [...distinct].sort(([, a], [, b]) => priority(a) - priority(b));
  return (
    <div className="calc-scroll">
      <table>
        <thead>
          <tr>
            {[
              "用途",
              "处理",
              "时点",
              "实物",
              "读数或原值",
              "记录与版本",
              "原表",
              "行",
              "列",
            ].map((name) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([id, c]) => (
            <tr key={id}>
              <th>{c.role}</th>
              <td>{c.group}</td>
              <td>{c.point || "—"}</td>
              <td>{c.entity || "—"}</td>
              <td>{c.value || "空白"}</td>
              <td>
                <Link
                  title="打开当前手记，表中为复算时的原值"
                  to={"/records/" + c.record_id}
                >
                  {c.title} ↗
                </Link>{" "}
                · v{c.version}
              </td>
              <td>
                {c.label}（字段 {c.field_index + 1}）
              </td>
              <td>{c.row + 1}</td>
              <td>{c.column}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JointResults({ results }: { results: JointResult[] }) {
  return (
    <div className="calc-results joint-results">
      {results.map((r) => (
        <article key={r.id}>
          <h4>
            {r.group}
            {r.target_time && " · " + r.target_time}
          </h4>
          {r.alternative_control && (
            <p>
              探索性比较 · 备选对照为「{r.alternative_control}
              」，已确认的对照仍为「{r.original_control}」。
            </p>
          )}
          <span className="calc-score" title={r.value?.toString()}>
            {r.value === null ? "暂不能计算" : format(r.value) + " " + r.unit}
          </span>
          <p>
            {r.formula} · {r.n} {r.control ? "对" : "个独立样本"}
          </p>
          {r.status !== "ok" ? (
            <p className="calc-caution">仅展示可用部分，暂缓判断</p>
          ) : (
            r.threshold !== null && (
              <p className={r.passed ? "calc-pass" : "calc-caution"}>
                {r.passed ? "达到" : "未达到"}判据{" "}
                {r.direction === "gte" ? "≥" : "≤"} {r.threshold} {r.unit}
              </p>
            )
          )}
          {r.cohorts &&
            Object.entries(r.cohorts).map(([point, names]) => (
              <p key={point}>
                {point} · {names.length} 个有效样本 · {names.join("、") || "无"}
              </p>
            ))}
          {r.samples.some((s) => s.opposite) && (
            <p className="calc-caution">
              反向观测已保留 ·{" "}
              {r.samples
                .filter((s) => s.opposite)
                .map((s) => s.key)
                .join("、")}
            </p>
          )}
          {r.issues
            .filter((issue) => !r.excluded.some((e) => e.reason === issue))
            .map((v, i) => (
              <p key={i} className="calc-caution">
                {v}
              </p>
            ))}
          {r.excluded.map((e, i) => (
            <details key={i}>
              <summary>
                <span className="calc-caution">
                  {e.category} · {e.reason}
                </span>
              </summary>
              <SourceCells cells={e.cells} />
            </details>
          ))}
          <details>
            <summary>
              核对独立样本与原始单元格 · {Object.keys(r.versions).length} 条记录
            </summary>
            <p>
              规则 v{r.mapping_version} · {r.mapping.value}（{r.mapping.unit}）
              {r.mapping.method && " · " + r.mapping.method_value} · 计算编号{" "}
              {r.id}
            </p>
            {r.samples.map((s, i) => (
              <details key={i}>
                <summary>
                  {s.key} ·{" "}
                  {s.treatment_value !== undefined &&
                    s.control_value !== undefined &&
                    format(s.treatment_value) +
                      " − " +
                      format(s.control_value) +
                      " = "}
                  {format(s.value)} {r.unit}
                  {s.opposite ? " · 反向" : ""}
                </summary>
                <SourceCells cells={s.cells} />
              </details>
            ))}
          </details>
        </article>
      ))}
    </div>
  );
}

function values(tables: SourceTable[], column: string) {
  return [
    ...new Set(
      tables.flatMap(({ field }) =>
        (field.value || [])
          .map((row) => row[field.columns.indexOf(column)]?.trim())
          .filter(Boolean),
      ),
    ),
  ];
}

function JointForm({
  tables,
  rule,
  endpoint,
  suggest,
  unitOf,
  onSave,
}: Omit<PanelProps, "rules" | "results"> & {
  rule?: JointRule;
  onSave: (id: string) => void;
}) {
  const client = useQueryClient();
  const [roles, setRoles] = useState<Record<string, string>>(() =>
    Object.fromEntries([
      ...(rule?.readings || []).map((t) => [key(t), "readings"]),
      ...(rule?.conditions || []).map((t) => [key(t), "conditions"]),
    ]),
  );
  const [changes, setChanges] = useState<Partial<JointMapping>>(
    rule?.mapping || {},
  );
  const [preview, setPreview] = useState<JointResult[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const readings = tables.filter((t) => roles[key(t)] === "readings");
  const conditions = tables.filter((t) => roles[key(t)] === "conditions");
  const field = readings[0]?.field;
  const columns = field?.columns || [];
  const links = conditions[0]?.field.columns || [];
  const metadataColumns = [...new Set([...columns, ...links])];
  const assignments = conditions.length ? conditions : readings;
  const groupColumns = assignments[0]?.field.columns || [];
  const existing = readings.find((t) => t.mapping)?.mapping;
  const initial = existing || suggest(field || { label: "", columns: [] });
  const guess = (cols: string[], pattern: RegExp) =>
    cols.find((c) => pattern.test(c)) || "";
  const spec: JointMapping = {
    ...initial,
    comparison: "",
    comparison_entity: "",
    comparison_reported: "",
    reported: "",
    mode: "",
    additional_times: [],
    condition_entity: guess(links, /编号|实物|样品|sample/i),
    batch: guess(columns, /轮次|批次|batch/i),
    condition_batch: guess(links, /轮次|批次|batch/i),
    time: existing?.time || guess(metadataColumns, /时间|时点|time/i),
    method: initial.method || guess(links, /检测方法|测量方法|^方法$|method/i),
    unit_column:
      initial.unit_column || guess(metadataColumns, /^(读数单位|单位|unit)$/i),
    group:
      (conditions.length ? "" : initial.group) ||
      guess(groupColumns, /组别|条件|处理|group/i),
    pair:
      (conditions.length ? "" : initial.pair) ||
      guess(groupColumns, /来源|同源|配对|pair/i),
    ...changes,
  };
  const set = (change: Partial<JointMapping>) => {
    setChanges({ ...changes, ...change });
    setPreview(undefined);
    setError("");
  };
  const timeValues = values(
    columns.includes(spec.time) ? readings : conditions,
    spec.time,
  );
  const conflict = [readings, conditions].find((group) =>
    group.some(
      (t) =>
        JSON.stringify(t.field.columns) !==
        JSON.stringify(group[0].field.columns),
    ),
  );
  function choice(
    title: string,
    role: keyof JointMapping,
    items = columns,
    empty = "不使用",
    update?: (v: string) => Partial<JointMapping>,
  ) {
    return (
      <label>
        {title}
        <select
          aria-label={title}
          value={String(spec[role] || "")}
          onChange={(e) =>
            set(update ? update(e.target.value) : { [role]: e.target.value })
          }
        >
          <option value="">{empty}</option>
          {items.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
    );
  }
  async function run(save: boolean) {
    setError("");
    setBusy(true);
    const input = {
      request_id: crypto.randomUUID(),
      mapping_id: rule?.id || "",
      expected_mapping_version: rule?.version || 0,
      readings: readings.map(reference),
      conditions: conditions.map(reference),
      mapping: spec,
    };
    try {
      if (!save)
        setPreview(
          await write<JointResult[]>(endpoint + "/preview", "POST", input),
        );
      else {
        const saved = await write<JointRule>(endpoint, "POST", input);
        await client.invalidateQueries();
        onSave(saved.id);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        先指定每张表的用途。读数表按行追加，条件表按实物编号关联。确认后，仅自动纳入本课题后续同表名、同列结构的正式记录。
      </p>
      <fieldset className="joint-tables" disabled={busy}>
        {tables.map((t) => (
          <div key={key(t)}>
            <details>
              <summary>
                {t.title} · {t.field.label} · v{t.version} ·{" "}
                {t.field.value?.length || 0} 行
              </summary>
              <div className="calc-scroll">
                <table>
                  <thead>
                    <tr>
                      {t.field.columns.map((name) => (
                        <th key={name}>{name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {t.field.value?.slice(0, 3).map((row, i) => (
                      <tr key={i}>
                        {row.map((v, j) => (
                          <td key={j}>{v || "—"}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <select
              aria-label={t.title + " · " + t.field.label + " 用途"}
              value={roles[key(t)] || ""}
              onChange={(e) => {
                const role = e.target.value;
                setRoles({ ...roles, [key(t)]: role });
                if (roles[key(t)] === "conditions" && conditions.length === 1)
                  set({
                    condition_entity: "",
                    condition_batch: "",
                    group: "",
                    pair: "",
                    control: "",
                  });
                else set({});
              }}
            >
              <option value="">不参与</option>
              <option value="readings">读数表</option>
              <option value="conditions">条件表</option>
            </select>
          </div>
        ))}
      </fieldset>
      {conflict && (
        <p className="calc-caution">
          同用途表结构不一致，请核对列名及顺序 ·{" "}
          {conflict.map((t) => t.title).join("、")}
        </p>
      )}
      {field && !conflict && (
        <>
          <p>
            {existing
              ? "已沿用已确认的单表列映射，请核对跨表关系。"
              : "表头匹配仅作候选，请核对各列。"}
            每个实物在同一时点的有效技术重复先取均值。
          </p>
          <fieldset className="calc-fields" disabled={busy}>
            <label>
              测量与配对方式
              <select
                aria-label="测量与配对方式"
                value={spec.mode}
                onChange={(e) => set({ mode: e.target.value, baseline: "" })}
              >
                <option value="">请选择</option>
                <option value="entity">同一实物重复测量</option>
                <option value="source">同来源不同实物</option>
              </select>
            </label>
            {choice("读数表实物编号", "entity", columns, "请选择")}
            {choice(
              "读数表轮次或批次",
              "batch",
              columns,
              "编号不跨批重复",
              (v) => ({ batch: v, ...(!v ? { condition_batch: "" } : {}) }),
            )}
            {conditions.length > 0 &&
              choice("条件表实物编号", "condition_entity", links, "请选择")}
            {conditions.length > 0 &&
              spec.batch &&
              choice("条件表轮次或批次", "condition_batch", links, "请选择")}
            {choice(
              "同来源分组列",
              "pair",
              groupColumns,
              spec.mode === "source" ? "请选择" : "按实物",
            )}
            {choice(
              "处理条件列",
              "group",
              groupColumns,
              spec.mode === "source" ? "请选择" : "不分组",
              (v) => ({ group: v, control: "" }),
            )}
            {spec.group &&
              choice(
                "对照组（各组减此组）",
                "control",
                values(assignments, spec.group),
                "仅计算各组",
              )}
            {choice("读数列", "value", columns, "请选择", (v) => ({
              value: v,
              unit: unitOf(v) || spec.unit,
            }))}
            <label>
              读数单位
              <input
                value={spec.unit}
                placeholder="单位或无量纲"
                onChange={(e) => set({ unit: e.target.value })}
              />
            </label>
            {choice("单位列", "unit_column", metadataColumns)}
            {choice("检测方法列", "method", metadataColumns, "不使用", (v) => ({
              method: v,
              method_value: "",
            }))}
            {spec.method &&
              choice(
                "可比较的方法",
                "method_value",
                values(
                  columns.includes(spec.method) ? readings : conditions,
                  spec.method,
                ),
                "请选择",
              )}
            {choice("质量状态列", "quality", metadataColumns)}
            <label>
              计算指标
              <select
                aria-label="计算指标"
                value={spec.operation}
                onChange={(e) =>
                  set({
                    operation: e.target.value,
                    baseline: "",
                    base_time: "",
                    threshold: null,
                  })
                }
              >
                <option value="mean">读数均值</option>
                <option value="retention">保留率（%）</option>
                <option value="ratio">读数 ÷ 基线</option>
                <option value="difference">读数 − 基线</option>
              </select>
            </label>
            {spec.mode === "entity" &&
              spec.operation !== "mean" &&
              choice(
                "同一行的基线列",
                "baseline",
                columns,
                "按时点找基线",
                (v) => ({ baseline: v, base_time: "" }),
              )}
            {choice("时点列", "time", metadataColumns, "无时点", (v) => ({
              time: v,
              target_time: "",
              base_time: "",
              additional_times: [],
            }))}
            {spec.time &&
              spec.operation !== "mean" &&
              !spec.baseline &&
              choice("基线时点", "base_time", timeValues, "请选择", (v) => ({
                base_time: v,
                additional_times: [],
              }))}
            {spec.time &&
              choice("目标时点", "target_time", timeValues, "请选择", (v) => ({
                target_time: v,
                additional_times: [],
              }))}
            <label>
              各组判据
              <select
                value={spec.direction}
                onChange={(e) => set({ direction: e.target.value })}
              >
                <option value="gte">不低于 ≥</option>
                <option value="lte">不高于 ≤</option>
              </select>
            </label>
            <label>
              判据门槛
              <input
                type="number"
                step="any"
                placeholder="可选，按未舍入值判断"
                value={spec.threshold ?? ""}
                onChange={(e) =>
                  set({
                    threshold:
                      e.target.value === "" ? null : e.target.valueAsNumber,
                  })
                }
              />
            </label>
          </fieldset>
          {spec.target_time &&
            timeValues.some(
              (v) => v !== spec.target_time && v !== spec.base_time,
            ) && (
              <div className="calc-head">
                另核对时点
                {timeValues
                  .filter((v) => v !== spec.target_time && v !== spec.base_time)
                  .map((v) => (
                    <Button
                      key={v}
                      size="small"
                      disabled={busy}
                      aria-pressed={spec.additional_times.includes(v)}
                      type={
                        spec.additional_times.includes(v)
                          ? "primary"
                          : "default"
                      }
                      onClick={() =>
                        set({
                          additional_times: spec.additional_times.includes(v)
                            ? spec.additional_times.filter((x) => x !== v)
                            : [...spec.additional_times, v],
                        })
                      }
                    >
                      {v}
                    </Button>
                  ))}
              </div>
            )}
          <div className="calc-head">
            <Button
              type={preview ? "default" : "primary"}
              disabled={
                busy ||
                !spec.mode ||
                !spec.entity ||
                !spec.value ||
                !spec.unit.trim()
              }
              onClick={() => run(false)}
            >
              预览跨表复算
            </Button>
            {preview && (
              <Button type="primary" loading={busy} onClick={() => run(true)}>
                确认跨表规则与范围
              </Button>
            )}
            {error && <span role="alert">{error}</span>}
          </div>
          {preview && (
            <>
              <strong>预览结果 · 尚未保存</strong>
              <JointResults results={preview} />
            </>
          )}
        </>
      )}
    </>
  );
}

export function JointPanel({ rules, results, ...form }: PanelProps) {
  const [selected, setSelected] = useState<string>();
  const [editing, setEditing] = useState(false);
  const rule =
    selected === undefined ? rules[0] : rules.find((r) => r.id === selected);
  return (
    <>
      {rules.length > 0 && (
        <div className="calc-head">
          <label>
            跨表规则
            <select
              aria-label="跨表规则"
              value={rule?.id || ""}
              onChange={(e) => {
                setSelected(e.target.value);
                setEditing(false);
              }}
            >
              {rules.map((r, i) => (
                <option key={r.id} value={r.id}>
                  {i + 1} · {r.label} · {r.mapping.value} · v{r.version}
                </option>
              ))}
              <option value="">新建跨表规则</option>
            </select>
          </label>
          {rule && (
            <Button size="small" onClick={() => setEditing(!editing)}>
              {editing ? "取消调整" : "调整规则与范围"}
            </Button>
          )}
        </div>
      )}
      {rule && (
        <p>
          已确认跨表规则 v{rule.version} · {rule.readings.length} 张读数表 ·{" "}
          {rule.conditions.length} 张条件表 ·{" "}
          {rule.mapping.mode === "source"
            ? "同来源不同实物"
            : "同一实物重复测量"}
        </p>
      )}
      {rule && !editing ? (
        <JointResults
          results={results.filter((r) => r.mapping_id === rule.id)}
        />
      ) : (
        <JointForm
          key={
            (rule?.id || "") +
            form.tables.map((t) => key(t) + ":" + t.version).join(",")
          }
          {...form}
          rule={rule}
          onSave={(id) => {
            setSelected(id);
            setEditing(false);
          }}
        />
      )}
    </>
  );
}
