import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "antd";
import { Calculator } from "lucide-react";
import { Link } from "react-router-dom";
import { api, write } from "./api";
import { CardTitle, Failure, Loading } from "./components";
import {
  JointPanel,
  JointResults,
  type JointResult,
  type JointRule,
} from "./jointCalculations";
import "./calculations.css";

type Table = { label: string; columns: string[]; value?: string[][] };
type Origin = {
  id: string;
  mapping_id: string;
  record_id: string;
  version: number;
  joint?: boolean;
  versions?: Record<string, number>;
  alternative_control?: string;
};
export type Result = Origin & {
  group: string;
  mapping: Mapping;
  field_index: number;
  n: number;
  value: number | null;
  unit: string;
  status: string;
  formula: string;
  threshold: number | null;
  passed: boolean | null;
  direction: string;
  samples: {
    entity: string;
    rows: number[];
    value: number;
    opposite?: boolean;
  }[];
  issues: string[];
  excluded: { rows: number[]; category: string; reason: string }[];
  conflicts: {
    row: number;
    column: string;
    reported: string;
    computed: number;
  }[];
};
export type Mapping = {
  entity: string;
  value: string;
  unit: string;
  group: string;
  comparison: string;
  comparison_entity: string;
  control: string;
  pair: string;
  operation: string;
  baseline: string;
  time: string;
  base_time: string;
  target_time: string;
  method: string;
  method_value: string;
  quality: string;
  unit_column: string;
  reported: string;
  comparison_reported: string;
  threshold: number | null;
  direction: string;
};
export type SourceTable = {
  record_id: string;
  version: number;
  title: string;
  field_index: number;
  field: Table;
  mapping: Mapping | null;
  mapping_version: number;
  results: string;
};
type Data = {
  tables: SourceTable[];
  calculations: Result[];
  rules: JointRule[];
};

const endpoint = (projectId: string) =>
  "/projects/" + projectId + "/calculations";
const digits = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 });
const format = (value: number) => digits.format(value);

function unitOf(column: string) {
  return column.match(/[（(［[]([^）)\]］]+)[）)\]］]$/)?.[1] || "";
}

// Header guesses are only editable defaults. Calculation requires an explicit preview.
function suggest(field: Table): Mapping {
  const names = field.columns;
  const find = (pattern: RegExp) => names.find((c) => pattern.test(c)) || "";
  const baseline = find(/基线|初始|第?0天|baseline/i);
  const numeric = names.filter(
    (c) => c !== baseline && /读数|浓度|测量值|结果值|数值|value/i.test(c),
  );
  const value = numeric.at(-1) || "";
  const comparison =
    numeric.length === 2 && baseline && unitOf(value) === unitOf(numeric[0])
      ? numeric[0]
      : "";
  const entities = names.filter(
    (c) => /样品|样本|实物|对象|sample/i.test(c) && !numeric.includes(c),
  );
  const pair = find(/配对|pair/i);
  const rates = names.filter((c) => /保留率|retention/i.test(c));
  return {
    entity: entities.at(-1) || pair || find(/编号|\bid\b/i),
    value,
    unit: unitOf(value),
    group: comparison ? "" : find(/组别|处理组|^group$/i),
    comparison,
    comparison_entity: comparison && entities.length === 2 ? entities[0] : "",
    pair: comparison ? pair : "",
    control: "",
    operation: baseline ? (rates.length ? "retention" : "difference") : "mean",
    baseline,
    time: find(/^(时间|时点|轮次|time)/i),
    target_time: "",
    base_time: "",
    method: find(/检测方法|测量方法|^方法$|method/i),
    method_value: "",
    quality: find(/质量状态|有效性|quality/i),
    unit_column: find(/^单位$|^unit$/i),
    reported: baseline ? rates.at(-1) || "" : "",
    comparison_reported: comparison && rates.length === 2 ? rates[0] : "",
    direction: "gte",
    threshold: null,
  };
}

function OriginalRows({ field, rows }: { field: Table; rows: number[] }) {
  return (
    <div className="calc-scroll">
      <table>
        <thead>
          <tr>
            <th>原行</th>
            {field.columns.map((name) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((index) => (
            <tr key={index}>
              <th>{index + 1}</th>
              {field.value?.[index]?.map((v, i) => (
                <td key={i}>{v || "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Results({ results, field }: { results: Result[]; field: Table }) {
  return (
    <div className="calc-results">
      {results.map((r) => (
        <article key={r.id}>
          <h4>{r.group}</h4>
          <span className="calc-score" title={r.value?.toString()}>
            {r.value === null ? "未复算" : format(r.value) + " " + r.unit}
          </span>
          <p>
            {r.formula} · {r.n}{" "}
            {r.formula.includes("配对") ? "对" : "个独立样本"}
          </p>
          {r.status !== "ok" ? (
            <p className="calc-caution">部分依据待核对，暂缓判断</p>
          ) : r.threshold === null ? (
            <p>可直接比较 · 未设门槛</p>
          ) : (
            <p className={r.passed ? "calc-pass" : "calc-caution"}>
              {r.passed ? "达到" : "未达到"}判据{" "}
              {r.direction === "gte" ? "≥" : "≤"} {r.threshold} {r.unit}
            </p>
          )}
          {r.issues.map((v, i) => (
            <p key={i} className="calc-caution">
              {v}
            </p>
          ))}
          {r.conflicts.map((c) => (
            <p className="calc-caution" key={c.row}>
              第 {c.row + 1} 行「{c.column}」原填 {c.reported}，复算{" "}
              {format(c.computed)}，请核对。
            </p>
          ))}
          {r.samples.some((item) => item.opposite) && (
            <p className="calc-caution">
              存在与平均差值方向相反的独立观测，已保留。
            </p>
          )}
          <details>
            <summary>核对计算与原行</summary>
            <p>
              样本按「{r.mapping.entity}」合并，取「{r.mapping.value}
              」的有效读数。
              {r.mapping.comparison &&
                "同一行对照取「" + r.mapping.comparison + "」。"}
              {r.mapping.pair && "配对键为「" + r.mapping.pair + "」。"}
              {r.mapping.baseline && "基线取「" + r.mapping.baseline + "」。"}
              {r.mapping.time &&
                "时点为 " +
                  (r.mapping.base_time ? r.mapping.base_time + " → " : "") +
                  r.mapping.target_time +
                  "。"}
              {r.mapping.method && "仅采用 " + r.mapping.method_value + "。"}
              {r.threshold !== null && "按未舍入均值判定。"}
            </p>
            {r.samples.map((item) => (
              <details key={item.entity}>
                <summary>
                  {item.entity} · {format(item.value)} {r.unit}
                  {item.opposite && " · 反向观测"} · 第{" "}
                  {item.rows.map((i) => i + 1).join("、")} 行
                </summary>
                <OriginalRows field={field} rows={item.rows} />
              </details>
            ))}
            {r.excluded.map((item, i) => (
              <details key={i}>
                <summary>
                  {item.category} · {item.reason} · 第{" "}
                  {item.rows.map((n) => n + 1).join("、")} 行
                </summary>
                <OriginalRows field={field} rows={item.rows} />
              </details>
            ))}
          </details>
        </article>
      ))}
    </div>
  );
}

export function CalculationSource({
  projectId,
  result,
}: {
  projectId: string;
  result: Origin;
}) {
  const [open, setOpen] = useState(false);
  const path =
    endpoint(projectId) +
    "/" +
    result.mapping_id +
    "/records/" +
    result.record_id +
    "/versions/" +
    result.version;
  const source = useQuery({
    queryKey: [
      "calculation-source",
      path,
      result.id,
      result.versions,
      result.alternative_control,
    ],
    enabled: open,
    queryFn: async () => {
      if (result.joint || result.versions) {
        const { id, mapping_id, versions } = result;
        const joint = await write<JointResult>(
          endpoint(projectId) + "/joint/source",
          "POST",
          {
            id,
            mapping_id,
            versions,
            alternative_control: result.alternative_control,
          },
        );
        return { joint };
      }
      return api<{ title: string; field: Table; calculations: Result[] }>(path);
    },
  });
  const item =
    source.data &&
    "calculations" in source.data &&
    source.data.calculations.find((x) => x.id === result.id);
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>
        查看计算依据
      </Button>
      <Modal
        title={
          result.joint || result.versions
            ? "跨记录复算 · 原始依据"
            : "原表复算 · 记录 v" + result.version
        }
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        width={680}
      >
        {source.isError ? (
          <Failure error={source.error} retry={source.refetch} />
        ) : source.isPending || source.isFetching ? (
          <Loading />
        ) : "joint" in source.data ? (
          <JointResults results={[source.data.joint]} />
        ) : item && source.data.field ? (
          <>
            <p>
              {source.data.title} · {source.data.field.label}
            </p>
            <Results field={source.data.field} results={[item]} />
          </>
        ) : (
          <p>原始版本无法对应，请重新核对。</p>
        )}
      </Modal>
    </>
  );
}

function MappingForm({
  projectId,
  source,
  results,
}: {
  projectId: string;
  source: SourceTable;
  results: Result[];
}) {
  const client = useQueryClient();
  const field = source.field;
  const [spec, setSpec] = useState<Mapping>(() =>
    source.mapping && !results.some((item) => item.formula === "未复算")
      ? source.mapping
      : suggest(field),
  );
  const [preview, setPreview] = useState<Result[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(!source.mapping);
  const set = (changes: Partial<Mapping>) => {
    setSpec({ ...spec, ...changes });
    setPreview(undefined);
    setError("");
  };
  function choice(
    label: string,
    key: keyof Mapping,
    values = field.columns,
    empty = "不使用",
    onChange?: (v: string) => void,
  ) {
    return (
      <label>
        {label}
        <select
          aria-label={label}
          value={String(spec[key])}
          onChange={(e) =>
            onChange ? onChange(e.target.value) : set({ [key]: e.target.value })
          }
        >
          <option value="">{empty}</option>
          {values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const values = (column: string) =>
    Array.from(
      new Set(
        (field.value || [])
          .map((row) => row[field.columns.indexOf(column)]?.trim())
          .filter(Boolean),
      ),
    );
  async function run(save: boolean) {
    setBusy(true);
    setError("");
    try {
      const payload = {
        record_id: source.record_id,
        field_index: source.field_index,
        expected_version: source.version,
        expected_mapping_version: source.mapping_version,
        mapping: spec,
        request_id: crypto.randomUUID(),
      };
      if (!save)
        setPreview(
          await write<Result[]>(
            endpoint(projectId) + "/preview",
            "POST",
            payload,
          ),
        );
      else {
        await write(endpoint(projectId), "POST", payload);
        await client.invalidateQueries();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="calc-head">
        <span>
          记录 v{source.version} ·{" "}
          {source.mapping ? "已确认映射 v" + source.mapping_version : "未复算"}{" "}
          · {field.value?.length || 0} 行
        </span>
        <Link to={"/records/" + source.record_id}>打开原始手记 ↗</Link>
        {source.mapping && (
          <Button
            size="small"
            onClick={() => {
              setEditing(!editing);
              setPreview(undefined);
            }}
          >
            {editing ? "查看已确认结果" : "调整列和判据"}
          </Button>
        )}
      </div>
      {editing && (
        <>
          <p>
            先核对表头和样例。相同组别、时点及样本标识的有效读数按技术重复取均值。
          </p>
          <OriginalRows
            field={field}
            rows={(field.value || []).slice(0, 3).map((_, i) => i)}
          />
          <fieldset className="calc-fields" disabled={busy}>
            {choice("独立样本列", "entity", field.columns, "请选择")}
            {choice("读数列", "value", field.columns, "请选择", (v) =>
              set({ value: v, unit: unitOf(v) || spec.unit }),
            )}
            <label>
              读数单位
              <input
                aria-label="读数单位"
                value={spec.unit}
                placeholder="单位或无量纲"
                onChange={(e) => set({ unit: e.target.value })}
              />
            </label>
            <label>
              计算指标
              <select
                aria-label="计算指标"
                value={spec.operation}
                onChange={(e) =>
                  set({
                    operation: e.target.value,
                    ...(e.target.value === "mean"
                      ? { baseline: "", base_time: "" }
                      : {}),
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
            {spec.operation !== "mean" &&
              choice(
                "同一行的基线列",
                "baseline",
                field.columns,
                "按时点找基线",
                (v) => set({ baseline: v, base_time: "" }),
              )}
            {!spec.group &&
              choice(
                "同一行的对照读数",
                "comparison",
                field.columns,
                "不使用",
                (v) =>
                  set({
                    comparison: v,
                    ...(!v
                      ? {
                          comparison_entity: "",
                          comparison_reported: "",
                          pair: "",
                        }
                      : {}),
                  }),
              )}
            {!spec.comparison &&
              choice("分组列", "group", field.columns, "不分组", (v) =>
                set({ group: v, pair: "", control: "" }),
              )}
            {spec.group &&
              choice(
                "分行配对的对照组",
                "control",
                values(spec.group),
                "仅计算各组",
                (v) => set({ control: v, pair: "" }),
              )}
            {spec.comparison &&
              choice(
                "对照样本列",
                "comparison_entity",
                field.columns,
                "沿用同一行样本标识",
              )}
            {(spec.comparison || spec.control) &&
              choice(
                "配对键",
                "pair",
                field.columns,
                spec.control ? "请选择" : "按同一行样本标识",
              )}
            {choice("时间或轮次列", "time", field.columns, "不区分时点", (v) =>
              set({ time: v, target_time: "", base_time: "" }),
            )}
            {spec.time &&
              choice("目标时点", "target_time", values(spec.time), "请选择")}
            {spec.time &&
              spec.operation !== "mean" &&
              !spec.baseline &&
              choice("基线时点", "base_time", values(spec.time), "请选择")}
            {choice("检测方法列", "method", field.columns, "不使用", (v) =>
              set({ method: v, method_value: "" }),
            )}
            {spec.method &&
              choice(
                "可比较的方法",
                "method_value",
                values(spec.method),
                "请选择",
              )}
            {choice("单位列", "unit_column")}
            {choice("质量状态列", "quality")}
            {choice("原填汇总列", "reported")}
            {spec.comparison && choice("对照原填汇总列", "comparison_reported")}
            <label>
              各组判据
              <select
                aria-label="各组判据"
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
                aria-label="判据门槛"
                step="any"
                placeholder="留空只做比较"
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
          {spec.quality && (
            <p>
              质量列只纳入“有效、正常、合格、通过、OK、valid”，其他读数单列供复核。
            </p>
          )}
          <p>
            门槛按每组指标的未舍入均值判断，不用于组间差值。基线和对照须与读数同单位。
          </p>
          <div className="calc-head">
            <Button
              type={preview ? "default" : "primary"}
              disabled={
                busy || !spec.unit.trim() || !spec.value || !spec.entity
              }
              onClick={() => run(false)}
            >
              预览复算
            </Button>
            {preview && (
              <Button type="primary" loading={busy} onClick={() => run(true)}>
                确认列映射与判据
              </Button>
            )}
            {error && <span role="alert">{error}</span>}
          </div>
        </>
      )}
      {preview && <strong>预览结果 · 尚未确认</strong>}
      {(!editing || preview) && (
        <Results field={field} results={preview || results} />
      )}
      {source.results && (
        <details>
          <summary>手记原文中的结果与观察 · 仅供对照</summary>
          <p>{source.results}</p>
        </details>
      )}
    </>
  );
}

export function Calculations({ projectId }: { projectId: string }) {
  const [selected, setSelected] = useState("");
  const [joint, setJoint] = useState<boolean>();
  const data = useQuery({
    queryKey: ["calculations", projectId],
    queryFn: () => api<Data>(endpoint(projectId)),
  });
  if (data.isPending) return <Loading />;
  if (data.isError) return <Failure error={data.error} retry={data.refetch} />;
  const { tables, calculations, rules = [] } = data.data;
  const multi = joint ?? rules.length > 0;
  const key = (source: SourceTable) =>
    source.record_id + ":" + source.field_index;
  const source = tables.find((t) => key(t) === selected) || tables[0];
  return (
    <section className="card calc-panel" aria-label="原表复算">
      <CardTitle icon={Calculator} title="原表复算" />
      {(source || rules.length > 0) && (
        <div className="calc-head">
          <Button
            type={!multi ? "primary" : "default"}
            aria-pressed={!multi}
            onClick={() => setJoint(false)}
          >
            单表复算
          </Button>
          <Button
            type={multi ? "primary" : "default"}
            aria-pressed={multi}
            onClick={() => setJoint(true)}
          >
            跨记录复算
          </Button>
        </div>
      )}
      {multi ? (
        <JointPanel
          key={projectId}
          tables={tables}
          endpoint={endpoint(projectId) + "/joint"}
          rules={rules}
          results={calculations.filter(
            (r): r is JointResult => r.joint === true,
          )}
          suggest={suggest}
          unitOf={unitOf}
        />
      ) : source ? (
        <>
          <label>
            已提交的表格
            <select
              aria-label="已提交的表格"
              value={key(source)}
              onChange={(e) => setSelected(e.target.value)}
            >
              {tables.map((t) => (
                <option key={key(t)} value={key(t)}>
                  {t.title} · {t.field.label}
                  {t.mapping ? " · 已确认" : ""}
                </option>
              ))}
            </select>
          </label>
          <MappingForm
            projectId={projectId}
            key={
              key(source) + ":" + source.version + ":" + source.mapping_version
            }
            source={source}
            results={calculations.filter(
              (r) =>
                r.record_id === source.record_id &&
                r.field_index === source.field_index,
            )}
          />
        </>
      ) : (
        <p>正式提交含表格的实验记录后，可在此确认样本、对照及判据。</p>
      )}
    </section>
  );
}
