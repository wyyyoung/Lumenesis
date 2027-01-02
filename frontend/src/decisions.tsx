import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Select,
  Tag,
  message,
} from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, BookMarked, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { api, formatDate, write } from "./api";
import { CardTitle, Failure } from "./components";
import { CalculationSource } from "./calculations";
import "./decisions.css";

type Source = {
  key: string;
  label: string;
  text: string;
  selected: boolean;
  control_id?: string;
  record_id?: string;
  original?: boolean;
};
type Group = { name: string; n: number | null };
type Proposal = {
  explanation: string;
  changes?: string;
  local_only: boolean;
  groups: Group[];
  fixed: string;
  metric: string;
  retain: string;
  revise: string;
  defer: string;
};
type Plan = Omit<Proposal, "explanation"> & {
  confirmed: boolean;
  question: string;
  question_id: string;
  question_version: number;
  original_id: string;
  original_version: number;
  original?: { title: string; text: string };
  joint?: boolean;
  available: number | null;
  resources: string;
  mapping_id: string;
  target: string;
  target_time: string;
  unit: string;
  direction: "gte" | "lte";
  threshold: number | null;
  notification_id: string;
  control_id: string;
  keys: string[];
  sources?: Source[];
  proposal?: Proposal;
};
type Header = { id: string; version: number; created_at: string };
type PlanItem = Header & { kind: "plan"; content: Plan };
type Task = {
  record_id: string;
  version: number;
  title: string;
  reason: string;
  evidence: string;
  limit: string;
  done?: boolean;
};
type Review = {
  id: string;
  version: number;
  record_id: string;
  record_version: number;
  execution_versions?: Record<string, number>;
  decision_version?: number | null;
  deviation: string;
  branch: "revise" | "retain" | "defer";
  recommendation: string;
  gaps: string[];
  observations: Metric[];
  linked: string;
  stale: boolean;
  issue: string;
  candidates: Task[];
  tasks: Task[];
};
type Action = Header & {
  kind: "action";
  content: {
    record_id: string;
    plan_id: string;
    plan_version: number;
    action: keyof typeof acts;
    reason: string;
    deviation: string;
    review: Review;
    active: {
      choice: string;
      version: number;
      reason: string;
      record_version: number;
    } | null;
  };
};
type Experience = {
  task: string;
  trigger: string;
  check: string;
  exception: string;
  checked: string;
  requirement: "plan" | "execution";
  source_field: string;
  source_quote: string;
  source_id: string;
  source_version: number;
  decision_id: string;
  decision_version: number;
  source_title?: string;
  reason?: string;
  state: "enabled" | "disabled" | "note";
};
type Rule = Header & { kind: "experience"; content: Experience };
type Row = {
  id: string;
  version: number;
  title: string;
  reflection: string;
  created_at: string;
};
type Data = {
  locked: number;
  history: (PlanItem | Action | Rule)[];
  reviews: Review[];
  records: Row[];
  issues: Record<string, string>;
  reminders: { id: string; record_id: string }[];
  confirmations: {
    id: string;
    version: number;
    rule_id: string;
    record_id: string;
  }[];
};
type Metric = {
  joint?: boolean;
  versions?: Record<string, number>;
  target_time?: string;
  issues?: string[];
  label: string;
  mapping_id: string;
  id: string;
  record_id: string;
  group: string;
  value: number | null;
  formula: string;
  n: number;
  unit: string;
  threshold: number | null;
  direction: "gte" | "lte";
  rows: number[];
};
type Props = { projectId: string };
const endpoint = (id: string) => "/projects/" + id;
const branches = {
  retain: "保留原安排",
  revise: "修订安排",
  defer: "暂缓判断",
};
const acts = {
  link: "关联执行",
  adopt: "采纳并记录",
  keep: "保留原安排",
  later: "稍后处理",
  undo: "撤销决定",
  retest: "加入复验",
  done: "完成复验",
};
const tag = (item?: Header) =>
  item ? { id: item.id, expected_version: item.version } : {};
const newPlan: Plan = {
  confirmed: false,
  local_only: false,
  question: "",
  question_id: "",
  question_version: 0,
  original_id: "",
  original_version: 0,
  available: null,
  resources: "",
  groups: [],
  fixed: "",
  metric: "",
  mapping_id: "",
  target: "",
  target_time: "",
  unit: "",
  threshold: null,
  direction: "gte",
  retain: "",
  revise: "",
  defer: "",
  keys: [],
  notification_id: "",
  control_id: "",
};

function useDecisions(projectId: string) {
  return useQuery({
    queryKey: ["decisions", projectId],
    queryFn: () => api<Data>(endpoint(projectId) + "/decisions"),
  });
}

function useSave(projectId: string, path: string, onDone?: () => void) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (data: object) =>
      write(endpoint(projectId) + "/" + path, "POST", {
        ...data,
        request_id: crypto.randomUUID(),
      }),
    onSuccess: () => {
      cache.invalidateQueries({ queryKey: ["decisions", projectId] });
      if (path === "plans")
        cache.invalidateQueries({ queryKey: ["questions", projectId] });
      cache.invalidateQueries({ queryKey: ["research"] });
      message.success("已保存，可在课题中回查版本。");
      onDone?.();
    },
    onError: (e) => message.error(e.message),
  });
}

type DesignProps = Props & {
  notificationId?: string;
  questionId?: string;
  questionVersion?: number;
  questionText?: string;
  originalId?: string;
  originalVersion?: number;
  item?: PlanItem;
};

export function DesignButton(props: DesignProps) {
  const { item } = props;
  const [open, setOpen] = useState(false);
  const title = item
    ? item.content.confirmed
      ? "另建新版"
      : "继续编辑"
    : "设计验证";
  return (
    <>
      <Button onClick={() => setOpen(true)} type={item ? "default" : "primary"}>
        {title}
      </Button>
      {open && <PlanEditor {...props} close={() => setOpen(false)} />}
    </>
  );
}

function PlanEditor({
  projectId,
  notificationId = "",
  questionId = "",
  questionVersion = 0,
  questionText = "",
  originalId = "",
  originalVersion = 0,
  item,
  close,
}: DesignProps & { close: () => void }) {
  const [p, update] = useState<Plan>({
    ...newPlan,
    notification_id: notificationId,
    question_id: questionId,
    question_version: questionVersion,
    question: questionText,
    original_id: originalId,
    original_version: originalVersion,
    ...item?.content,
    local_only: !!(item?.content.local_only || item?.content.control_id),
  });
  const [keys, select] = useState<string[] | undefined>(item?.content.keys);
  const [control, setControl] = useState(item?.content.control_id || "");
  const [candidate, pick] = useState<string>();
  const controls = useQuery({
    queryKey: ["decisions", projectId, "controls"],
    queryFn: () =>
      api<{
        grant: (Header & { content: { control_id: string } }) | null;
        projects: { id: string; name: string }[];
      }>(endpoint(projectId) + "/controls"),
  });
  const granted = controls.data?.grant?.content.control_id;
  const permission = useSave(projectId, "controls", () =>
    switchControl(granted ? "" : candidate || ""),
  );
  const link = {
    notification_id: p.notification_id,
    question_id: p.question_id,
    question_version: p.question_version,
    original_id: p.original_id,
    original_version: p.original_version,
    control_id: control,
  };
  const cards = useQuery({
    queryKey: ["design", projectId, link, controls.data?.grant?.version],
    enabled: !control || granted === control,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: () =>
      api<Source[]>(
        endpoint(projectId) +
          "/design-context?" +
          new URLSearchParams({
            ...link,
            question_version: String(link.question_version),
            original_version: String(link.original_version),
          }),
      ),
  });
  const calculations = useQuery({
    queryKey: ["decisions", projectId, "metrics"],
    queryFn: () =>
      api<{ calculations: Metric[] }>(endpoint(projectId) + "/calculations"),
  });
  const metrics = calculations.data?.calculations || [];
  const original = cards.data?.find((c) => c.original);
  const chosen = (cards.data || []).filter((c) =>
    keys ? keys.includes(c.key) : c.selected,
  );
  const included = chosen.map((c) => c.key);
  const change = (values: Partial<Plan>) =>
    update((old) => ({ ...old, ...values }));
  const refresh = (values: Partial<Plan>) =>
    change({ ...values, proposal: undefined });
  function resetSources(next: string[]) {
    select(next);
    if (!p.proposal) return;
    const draft = p.proposal;
    // Discard generated defaults when a source is removed, preserving manual edits.
    const fields: Partial<Plan> = {};
    for (const field of [
      "fixed",
      "metric",
      "retain",
      "revise",
      "defer",
    ] as const) {
      if (p[field] === draft[field]) fields[field] = "";
    }
    if (JSON.stringify(p.groups) === JSON.stringify(draft.groups))
      fields.groups = [];
    refresh(fields);
  }
  function switchControl(id: string) {
    setControl(id);
    resetSources(chosen.filter((c) => !c.control_id).map((c) => c.key));
  }
  const design = useMutation({
    mutationFn: () =>
      write<Proposal>(endpoint(projectId) + "/design", "POST", {
        question: p.question,
        available: p.available,
        resources: p.resources,
        keys: included,
        ...link,
      }),
    onSuccess: (proposal) => {
      const { explanation, changes, ...fields } = proposal;
      change({
        ...fields,
        proposal,
        local_only: p.local_only || proposal.local_only,
      });
    },
  });
  const save = useSave(projectId, "plans", close);
  const store = (confirmed: boolean) => {
    const fields = Object.fromEntries(
      Object.keys(newPlan).map((k) => [k, p[k as keyof Plan]]),
    );
    save.mutate({
      ...fields,
      proposal: p.proposal,
      keys: included,
      ...link,
      confirmed,
      ...tag(item),
    });
  };
  const total = p.groups.reduce((n, g) => n + (g.n ?? 0), 0);
  const pending =
    p.groups.some((g) => g.n == null) ||
    (p.threshold != null && (p.available == null || !p.groups.length));
  const over = p.available != null && total > p.available;
  const changed = !!cards.data && !!keys && included.length < keys.length;
  const disabled =
    design.isPending ||
    save.isPending ||
    permission.isPending ||
    !cards.data ||
    cards.isFetching ||
    cards.isError ||
    changed ||
    (!!control && granted !== control);
  return (
    <Modal
      open
      title="设计验证 · 独立讨论"
      width={710}
      footer={null}
      onCancel={close}
      maskClosable={false}
    >
      <div className="gw-decision">
        <fieldset
          disabled={design.isPending || save.isPending || permission.isPending}
        >
          {p.question_id && (
            <Tag color="blue">
              已保存问题 {p.question_id.slice(0, 8)} · v{p.question_version}
            </Tag>
          )}
          <label>
            待验证的问题或行动
            <Input.TextArea
              rows={2}
              readOnly={!!p.question_id}
              value={p.question}
              onChange={(e) => refresh({ question: e.target.value })}
              placeholder="例如，是否需要恢复独立分装？"
            />
          </label>
          {original && (
            <div className="gw-review">
              <strong>{original.label}</strong>
              <p>{original.text}</p>
              <small>确认后另存关联方案，保留原计划原文。</small>
            </div>
          )}
          <div className="gw-pair">
            <label>
              可用独立样品数
              <InputNumber
                min={0}
                precision={0}
                value={p.available}
                onChange={(v) => refresh({ available: v })}
                placeholder="待定"
              />
            </label>
            <label>
              资源限制
              <Input
                value={p.resources}
                onChange={(e) => refresh({ resources: e.target.value })}
                placeholder="时间、设备、可变条件"
              />
            </label>
          </div>
          {!!controls.data?.projects.length && (
            <details>
              <summary>
                查找其他课题的旧对照{granted ? " · 已授权" : ""}
              </summary>
              <p>
                仅在本次设计中勾选后才会发送，不加入自动跟进。撤回后，依赖这些对照的方案将封存。
              </p>
              <div className="gw-buttons">
                {granted ? (
                  <>
                    <span>
                      {
                        controls.data.projects.find((p) => p.id === granted)
                          ?.name
                      }
                    </span>
                    {!control && (
                      <Button onClick={() => switchControl(granted)}>
                        预览旧对照
                      </Button>
                    )}
                    <Button
                      onClick={() =>
                        permission.mutate({
                          ...tag(controls.data.grant!),
                          control_id: "",
                        })
                      }
                    >
                      撤回授权
                    </Button>
                  </>
                ) : (
                  <>
                    <Select
                      placeholder="选择一个课题"
                      options={controls.data.projects.map((p) => ({
                        value: p.id,
                        label: p.name + " · " + p.id.slice(0, 8),
                      }))}
                      value={candidate}
                      onChange={pick}
                    />
                    <Button
                      disabled={!candidate}
                      onClick={() =>
                        permission.mutate({
                          ...tag(controls.data.grant || undefined),
                          control_id: candidate,
                        })
                      }
                    >
                      授权并预览正式记录
                    </Button>
                  </>
                )}
              </div>
            </details>
          )}
          <details open>
            <summary>发送预览 · 已选 {included.length} 份</summary>
            <p>
              仅当点击发送时，模型才会收到上方的问题、资源和勾选的完整内容。不会自动添加历史对话或其他文献。
            </p>
            {cards.error && (
              <Alert type="error" message={cards.error.message} />
            )}
            {changed && (
              <Alert
                type="warning"
                message="部分资料已变化，请重新确认来源。"
                action={
                  <Button size="small" onClick={() => resetSources(included)}>
                    移除失效资料
                  </Button>
                }
              />
            )}
            <div className="gw-sources">
              {cards.data?.map((c) => (
                <div key={c.key}>
                  <Checkbox
                    checked={included.includes(c.key)}
                    onChange={(e) => {
                      resetSources(
                        e.target.checked
                          ? [...included, c.key]
                          : included.filter((k) => k !== c.key),
                      );
                    }}
                  >
                    {c.label}
                  </Checkbox>
                  {included.includes(c.key) && !c.original && <p>{c.text}</p>}
                </div>
              ))}
            </div>
          </details>
          <Button
            disabled={disabled || !p.question.trim()}
            loading={design.isPending}
            onClick={() => design.mutate()}
          >
            确认发送并生成方案
          </Button>
          {design.error && (
            <Alert type="warning" message={design.error.message} />
          )}
          {p.proposal && (
            <Alert
              type="info"
              message="建议增加或修改 · 待本人确认"
              description={
                <>
                  {p.proposal.changes && <p>{p.proposal.changes}</p>}
                  <strong>为什么需要改</strong>
                  <p>{p.proposal.explanation}</p>
                </>
              }
            />
          )}
          {(p.local_only || chosen.some((c) => c.control_id)) && (
            <Alert
              type="info"
              message="引用其他课题对照后，本方案及后续版本仅供手动复核，不加入自动跟进，也不作为经验的来源决定。"
            />
          )}
          <h4>确认前可调整，离线时可直接手动填写</h4>
          <label>
            固定条件与分组目的
            <Input
              value={p.fixed}
              onChange={(e) => change({ fixed: e.target.value })}
            />
          </label>
          {p.groups.map((g, i) => (
            <div key={i} className="gw-group">
              <Input
                aria-label={"第" + (i + 1) + "组名称"}
                placeholder="组名，对应原表组别"
                value={g.name}
                onChange={(e) =>
                  change({
                    groups: p.groups.map((v, j) =>
                      i === j ? { ...v, name: e.target.value } : v,
                    ),
                  })
                }
              />
              <InputNumber
                aria-label={"第" + (i + 1) + "组独立样品数"}
                min={1}
                placeholder="待定"
                precision={0}
                value={g.n}
                onChange={(v) =>
                  change({
                    groups: p.groups.map((g, j) =>
                      i === j ? { ...g, n: v } : g,
                    ),
                  })
                }
              />
              <Button
                type="text"
                onClick={() =>
                  change({ groups: p.groups.filter((_, j) => j !== i) })
                }
              >
                移除
              </Button>
            </div>
          ))}
          <div className="gw-buttons">
            <Button
              icon={<Plus size={14} />}
              disabled={p.groups.length >= 12}
              onClick={() =>
                change({ groups: [...p.groups, { name: "", n: null }] })
              }
            >
              添加分组
            </Button>
            <span>
              共 {p.groups.length} 组，
              {pending || !p.groups.length
                ? "样品数待定"
                : "需 " + total + " 份独立样品"}
            </span>
          </div>
          {over && (
            <Alert
              type="warning"
              message="已超出样品余量，请缩小验证范围或保留草稿。"
            />
          )}
          {pending && (
            <Alert
              type="info"
              message="数量待定时可保存草稿。确认定量方案前请填写可用样品数及各组数量。"
            />
          )}
          {p.proposal &&
            JSON.stringify(p.proposal.groups) !== JSON.stringify(p.groups) && (
              <Alert
                type="warning"
                message="分组已调整，请核实是否仍能区分原先的两种解释。"
              />
            )}
          <label>
            观察指标
            <Input
              value={p.metric}
              onChange={(e) => change({ metric: e.target.value })}
            />
          </label>
          <label>
            复算规则与核查组
            <Select
              allowClear
              placeholder="请先在原表确认映射，不选择时只作定性复核"
              value={
                metrics.find(
                  (m) =>
                    m.mapping_id === p.mapping_id &&
                    m.group === p.target &&
                    (m.target_time || "") === p.target_time,
                )?.id
              }
              options={metrics.map((m) => ({
                label:
                  (m.joint ? "联合 · " : "") +
                  [m.label, m.group, m.target_time, m.unit]
                    .filter(Boolean)
                    .join(" · "),
                value: m.id,
              }))}
              onChange={(id) => {
                const m = metrics.find((x) => x.id === id);
                change({
                  mapping_id: m?.mapping_id || "",
                  target: m?.group || "",
                  target_time: m?.target_time || "",
                  unit: m?.unit || "",
                  threshold: m?.threshold ?? null,
                  direction: m?.direction || "gte",
                });
              }}
            />
          </label>
          {p.mapping_id && (
            <div className="gw-pair">
              <label>
                达标方向
                <Select
                  value={p.direction}
                  onChange={(direction) => change({ direction })}
                  options={[
                    { label: "不低于", value: "gte" },
                    { label: "不高于", value: "lte" },
                  ]}
                />
              </label>
              <label>
                事前门槛 {p.unit}
                <InputNumber
                  value={p.threshold}
                  onChange={(threshold) => change({ threshold })}
                />
              </label>
            </div>
          )}
          {(["retain", "revise", "defer"] as const).map((key, i) => (
            <label key={key}>
              {
                [
                  "符合判据的预期与行动",
                  "相反预期与行动",
                  "意外结果或证据不足时",
                ][i]
              }
              <Input.TextArea
                autoSize
                value={p[key]}
                onChange={(e) => change({ [key]: e.target.value })}
              />
            </label>
          ))}
          <div className="gw-buttons">
            <Button onClick={close}>取消</Button>
            <Button disabled={disabled} onClick={() => store(false)}>
              保存草稿
            </Button>
            <Button
              type="primary"
              disabled={disabled || over || pending}
              onClick={() => store(true)}
            >
              确认方案
            </Button>
          </div>
        </fieldset>
      </div>
    </Modal>
  );
}

function PlanReview({
  projectId,
  plan,
  data,
}: Props & { plan: PlanItem; data: Data }) {
  const [record, setRecord] = useState("");
  const [additional, setAdditional] = useState<string[]>();
  const [deviation, setDeviation] = useState<string>();
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const p = plan.content;
  const save = useSave(projectId, "decisions", () => {
    setChoice("");
    setReason("");
  });
  const available = data.reviews.filter(
    (r) => r.id === plan.id && r.version === plan.version,
  );
  const row = data.records.find(
    (r) => r.id === (record || available[0]?.record_id),
  );
  const review = available.find((r) => r.record_id === row?.id);
  const linked = Object.keys(review?.execution_versions || {}).filter(
    (id) => id !== row?.id,
  );
  const selected = additional ?? linked;
  const modified =
    selected.length !== linked.length ||
    selected.some((id) => !linked.includes(id));
  const unsaved =
    modified ||
    (deviation !== undefined && deviation.trim() !== (review?.deviation ?? ""));
  const log = data.history.filter(
    (v): v is Action => v.kind === "action" && review?.linked === v.id,
  );
  const last = log.at(-1);
  const active = last?.content.active;
  const old =
    active && (active.record_version !== row?.version || review?.stale);
  const act = (action: keyof typeof acts, task?: Task) => {
    if (!row) return;
    save.mutate({
      ...tag(last),
      plan_id: plan.id,
      plan_version: plan.version,
      record_id: row.id,
      record_version: row.version,
      execution_versions:
        p.joint && action === "link"
          ? Object.fromEntries(
              data.records
                .filter((r) => r.id === row.id || selected.includes(r.id))
                .map((r) => [r.id, r.version]),
            )
          : undefined,
      action,
      reason,
      choice,
      candidate_id: task?.record_id,
      candidate_version: task?.version,
      deviation: deviation ?? review?.deviation ?? "",
    });
  };
  return (
    <>
      <p>
        <strong>原先约定</strong>　{p.metric}　
        {p.threshold == null ? (
          "定性观察，不自动判定达标"
        ) : (
          <>
            {p.target} {p.target_time} {p.direction === "gte" ? "≥" : "≤"}{" "}
            {p.threshold} {p.unit}
          </>
        )}
      </p>
      <details>
        <summary>查看预测、资源与保存的依据</summary>
        <p>
          {p.resources}　
          {p.groups.map((g) => g.name + " × " + (g.n ?? "待定")).join("、")}　
          {p.fixed}
        </p>
        <p>符合　{p.retain}</p>
        <p>相反　{p.revise}</p>
        <p>不足　{p.defer}</p>
        {p.proposal && (
          <p>
            原始建议　{p.proposal.changes}　{p.proposal.explanation}　
            {p.proposal.groups
              .map((g) => g.name + " × " + (g.n ?? "待定"))
              .join("、")}
          </p>
        )}
        {p.sources?.map((c) => (
          <details key={c.key}>
            <summary>{c.label}</summary>
            <p>{c.text}</p>
            {c.record_id && (
              <Link to={"/records/" + c.record_id}>打开原始依据 ↗</Link>
            )}
          </details>
        ))}
      </details>
      <label>
        {p.joint ? "实际执行记录 · 主记录" : "实际执行记录"}
        <Select
          value={row?.id}
          options={data.records.map((r) => ({
            value: r.id,
            label:
              (available.some((a) => a.record_id === r.id) ? "已匹配 · " : "") +
              (r.created_at <= plan.created_at ? "事后补充 · " : "") +
              r.title +
              " · v" +
              r.version,
          }))}
          placeholder="请选一篇正式手记"
          onChange={(id) => {
            setRecord(id);
            setAdditional(undefined);
            setDeviation(undefined);
            setChoice("");
            setReason("");
          }}
        />
      </label>
      {p.joint && row && (
        <label>
          本次联合复核的其他执行记录
          <Select
            mode="multiple"
            value={selected}
            options={data.records
              .filter((r) => r.id !== row.id && r.created_at > plan.created_at)
              .map((r) => ({
                value: r.id,
                label: r.title + " · v" + r.version,
              }))}
            placeholder="勾选本次读数和条件表，仅按所选记录复算"
            onChange={setAdditional}
          />
        </label>
      )}
      {row && row.created_at <= plan.created_at && (
        <Alert
          type="warning"
          message="事后补充 · 记录早于本版方案，不能作为新实验结果。"
        />
      )}
      {row && (
        <div className="gw-buttons">
          <Input
            aria-label="执行偏差"
            value={deviation ?? review?.deviation ?? ""}
            placeholder="如有执行偏差请注明，按方案执行可留空"
            onChange={(e) => setDeviation(e.target.value)}
          />
          <Button
            disabled={save.isPending || !!review?.issue}
            onClick={() => act("link")}
          >
            {last ? "更新执行记录" : "确认关联执行"}
          </Button>
        </div>
      )}
      {review && (
        <div className="gw-review">
          {unsaved && (
            <Alert
              type="warning"
              message="执行记录或偏差已修改。请先保存，再根据新的复核结果决定。"
            />
          )}
          <p>
            <Tag color={review.gaps.length ? "orange" : "blue"}>
              {branches[review.branch]}
            </Tag>
            {review.recommendation}
          </p>
          {review.observations.map((m) => (
            <p key={m.id}>
              {m.group}　{m.value ?? "未复算"} {m.unit} · n={m.n}　{m.formula}
              {!p.joint &&
                !!m.rows.length &&
                "　原表第 " + m.rows.map((i) => i + 1).join("、") + " 行"}
              {!!m.issues?.length && "　" + m.issues.join("。")}
              {!!p.mapping_id && (!p.joint || m.versions) && (
                <CalculationSource
                  projectId={projectId}
                  result={{
                    id: m.id,
                    mapping_id: p.mapping_id,
                    joint: p.joint,
                    versions: m.versions,
                    record_id: review.record_id,
                    version: review.record_version,
                  }}
                />
              )}
            </p>
          ))}
          {review.gaps.length > 0 && <p>{review.gaps.join("。")}</p>}
          {review.stale && (
            <Alert
              type="warning"
              message="原始资料已经变化。旧判断待复核，更新执行记录后再操作。"
            />
          )}
          <div className="gw-buttons">
            {Object.entries(
              review.execution_versions ?? {
                [review.record_id]: review.record_version,
              },
            ).map(([id, version]) => (
              <Link key={id} to={"/records/" + id}>
                {data.records.find((r) => r.id === id)?.title || "打开执行手记"}{" "}
                v{version} ↗
              </Link>
            ))}
          </div>
          {active && (
            <p>
              <strong>{old ? "旧决定 · 待复核" : "本人决定"}</strong>　
              {active.choice}　{active.reason}
            </p>
          )}
          {last && (
            <>
              <label>
                实际采纳的部分
                <Input
                  value={choice}
                  onChange={(e) => setChoice(e.target.value)}
                  placeholder={review.recommendation}
                />
              </label>
              <label>
                我的理由
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="gw-buttons">
                {(["adopt", "keep", "later", "undo"] as const).map((action) => (
                  <Button
                    key={action}
                    type={action === "adopt" ? "primary" : "default"}
                    onClick={() => act(action)}
                    disabled={
                      save.isPending ||
                      unsaved ||
                      (action === "undo" && !active) ||
                      (action === "adopt" &&
                        (review.stale || !!review.gaps.length)) ||
                      (action === "keep" && review.stale)
                    }
                  >
                    {acts[action]}
                  </Button>
                ))}
              </div>
              {review.candidates.map((c) => {
                const task = review.tasks.find(
                  (t) => t.record_id === c.record_id,
                );
                return (
                  <div key={c.record_id}>
                    <p>
                      曾经搁置　
                      <Link to={"/records/" + c.record_id}>{c.title}</Link>　
                      {c.reason}
                    </p>
                    <p>
                      {c.evidence}　{c.limit}
                    </p>
                    <Button
                      size="small"
                      disabled={
                        task?.done || save.isPending || review.stale || unsaved
                      }
                      onClick={() => act(task ? "done" : "retest", c)}
                    >
                      {task?.done
                        ? "复验已完成"
                        : task
                          ? "标为已复验"
                          : "加入复验清单"}
                    </Button>
                  </div>
                );
              })}
              <details>
                <summary>查看执行与决定历史 · {log.length} 版</summary>
                {log.map((v) => (
                  <p key={v.version}>
                    v{v.version} · {formatDate(v.created_at, true)} ·{" "}
                    {acts[v.content.action]}　{v.content.reason}　
                    {v.content.active?.choice}
                    <br />
                    原始手记 v{v.content.review.record_version} ·{" "}
                    {v.content.deviation || "按方案执行"} ·{" "}
                    {v.content.review.recommendation}
                    {v.content.review.observations.map(
                      (m) =>
                        "　" + m.group + " " + (m.value ?? "未知") + m.unit,
                    )}
                  </p>
                ))}
              </details>
            </>
          )}
        </div>
      )}
    </>
  );
}

function PlanSection({ projectId, data }: Props & { data: Data }) {
  const plans = data.history.filter((v): v is PlanItem => v.kind === "plan");
  useEffect(() => {
    if (!location.hash.startsWith("#plan-")) return;
    const plan = document.getElementById(location.hash.slice(1));
    if (plan instanceof HTMLDetailsElement) {
      plan.open = true;
      plan.scrollIntoView();
    }
  }, [projectId]);
  return (
    <>
      <CardTitle
        icon={ClipboardCheck}
        title="验证方案与决定"
        extra={<DesignButton projectId={projectId} />}
      />
      <p>
        先确认预期与判据，再关联实际执行。不同结果会分别给出建议，由你决定是否采纳。
      </p>
      {!!data.locked && (
        <Alert
          type="warning"
          message={
            "旧对照或授权已变化，已封存 " +
            data.locked +
            " 版关联方案。请重新选择依据。"
          }
        />
      )}
      {plans
        .slice()
        .reverse()
        .map((item) => (
          <details
            className="gw-version"
            key={item.id + item.version}
            id={`plan-${item.id}-${item.version}`}
          >
            <summary>
              <Tag color={item.content.confirmed ? "blue" : "default"}>
                {!item.content.confirmed
                  ? "草稿"
                  : data.reviews.some(
                        (r) =>
                          r.id === item.id &&
                          r.version === item.version &&
                          r.linked,
                      )
                    ? "已关联执行"
                    : "待实验"}{" "}
                · v{item.version}
              </Tag>
              {item.content.question}
              {(item.content.local_only || item.content.control_id) && (
                <Tag>仅手动复核</Tag>
              )}
            </summary>
            <div className="gw-buttons">
              <span>{formatDate(item.created_at, true)}</span>
              {item.content.question_id && (
                <a
                  href={"#question-" + item.content.question_id}
                  onClick={() => {
                    const q = document.getElementById(
                      "question-" + item.content.question_id,
                    );
                    if (q instanceof HTMLDetailsElement) q.open = true;
                  }}
                >
                  返回问题 · v{item.content.question_version}
                </a>
              )}
              {!plans.some(
                (p) => p.id === item.id && p.version > item.version,
              ) && <DesignButton projectId={projectId} item={item} />}
            </div>
            {item.content.original && (
              <details>
                <summary>
                  原计划已有安排 · {item.content.original.title} · v
                  {item.content.original_version}
                </summary>
                <p>{item.content.original.text}</p>
                <Link to={"/records/" + item.content.original_id}>
                  打开原计划 ↗
                </Link>
              </details>
            )}
            {!item.content.confirmed &&
              item.content.groups.map((g) => (
                <p key={g.name}>
                  {g.name} · 独立样品数 {g.n ?? "待定"}
                </p>
              ))}
            {item.content.confirmed && (
              <PlanReview projectId={projectId} data={data} plan={item} />
            )}
          </details>
        ))}
    </>
  );
}

const recapFields: Record<string, string> = {
  next_steps: "下一步",
  thoughts: "想法",
  results: "结果",
  plain_text: "正文与实验信息",
  conditions: "条件",
};

const emptyRule: Experience = {
  task: "",
  trigger: "",
  check: "",
  exception: "",
  checked: "",
  requirement: "execution",
  source_field: "",
  source_quote: "",
  source_id: "",
  source_version: 0,
  decision_id: "",
  decision_version: 0,
  state: "enabled",
};

function RuleEditor({
  projectId,
  data,
  item,
  close,
}: Props & { data: Data; item?: Rule; close: () => void }) {
  const save = useSave(projectId, "experiences", close);
  const [rule, set] = useState<Experience>({ ...emptyRule, ...item?.content });
  const change = (fields: Partial<Experience>) =>
    set((rule) => ({ ...rule, ...fields }));
  const source = data.records.find(
    (r) => r.id === rule.source_id && r.version === rule.source_version,
  );
  const preview = useQuery({
    enabled: !!source,
    queryKey: ["recap", projectId, source?.id, source?.version],
    queryFn: () =>
      api<{ version: number } & Record<string, string>>(
        "/records/" + source!.id,
      ),
  });
  const original =
    preview.data?.version === source?.version ? preview.data : undefined;
  const fields = Object.keys(recapFields).filter((k) => original?.[k]?.trim());
  const field = rule.source_field || fields[0] || "";
  const text = original?.[field] || "";
  const quote = rule.source_field
    ? rule.source_quote
    : item &&
        rule.source_id === item.content.source_id &&
        item.content.source_version === rule.source_version
      ? item.content.reason || ""
      : source?.reflection || "";
  const valid =
    !!quote.trim() &&
    text.includes(quote.trim()) &&
    quote.trim().length <= 2000;
  const choose = (key: string, fragment: string) =>
    change({
      source_field: key,
      source_quote: fragment,
      ...(!item && (rule.check === quote || !rule.check)
        ? { check: fragment }
        : {}),
    });
  const selectQuote = (el: HTMLTextAreaElement) => {
    const part = el.value.slice(el.selectionStart, el.selectionEnd).trim();
    if (part) choose(field, part);
  };
  const extract = useMutation({
    mutationFn: () =>
      write<
        Pick<Experience, "task" | "trigger" | "check" | "checked" | "exception">
      >(endpoint(projectId) + "/extract-check", "POST", {
        source_id: source!.id,
        source_version: source!.version,
        source_field: field,
        source_quote: quote.trim(),
      }),
    onSuccess: change,
  });
  const store = (state: Experience["state"]) => {
    const fields = Object.fromEntries(
      Object.keys(emptyRule).map((k) => [k, rule[k as keyof Experience]]),
    );
    save.mutate({
      ...tag(item),
      ...fields,
      source_field: field,
      source_quote: quote.trim(),
      state,
    });
  };
  const decisions = data.history.filter(
    (v): v is Action =>
      v.kind === "action" &&
      v.content.record_id === rule.source_id &&
      v.content.active?.version === v.version &&
      v.content.active?.record_version === rule.source_version &&
      data.reviews.some(
        (r) => r.linked === v.id && r.decision_version === v.version,
      ),
  );
  return (
    <Modal
      open
      title="把复盘整理为检查方法"
      onCancel={close}
      footer={null}
      maskClosable={false}
    >
      <div className="gw-decision">
        <label>
          复盘来源
          <Select
            disabled={extract.isPending}
            placeholder="选择正式手记"
            value={rule.source_id || undefined}
            options={data.records.map((row) => ({
              value: row.id,
              label: row.title + " · v" + row.version,
            }))}
            onChange={(id) => {
              const row = data.records.find((r) => r.id === id)!;
              change({
                source_id: id,
                source_version: row.version,
                source_field: "",
                source_quote: "",
                decision_id: "",
                decision_version: 0,
                check: item ? rule.check : row.reflection,
              });
            }}
          />
        </label>
        {preview.error && (
          <Alert type="warning" message={preview.error.message} />
        )}
        {source && !preview.isLoading && !fields.length && (
          <Alert
            type="warning"
            message="来源已更新或没有可提炼的原文，请重新选择。"
          />
        )}
        {source && !!fields.length && (
          <div>
            <label>
              原文字段
              <Select
                disabled={extract.isPending}
                value={field}
                options={fields.map((k) => ({
                  value: k,
                  label: recapFields[k],
                }))}
                onChange={(key) =>
                  choose(key, original![key].trim().slice(0, 2000))
                }
              />
            </label>
            <label>
              在原文中选中要保留的连续句子
              <Input.TextArea
                aria-readonly="true"
                onBeforeInput={(e) => e.preventDefault()}
                rows={4}
                value={text}
                disabled={extract.isPending}
                onSelect={(e) => selectQuote(e.currentTarget)}
                onChange={() => {
                  /* 保留原文，允许键盘选区 */
                }}
              />
            </label>
            <label>
              提炼和保存的原句 · v{source.version}
              <Input.TextArea
                rows={3}
                value={quote}
                disabled={extract.isPending}
                onChange={(e) => choose(field, e.target.value)}
              />
            </label>
            {!valid && (
              <Alert
                type="warning"
                message="请从该字段选择不超过 2000 字的连续原文。"
              />
            )}
            <Button
              disabled={!valid}
              loading={extract.isPending}
              onClick={() => extract.mutate()}
            >
              只发送上方原句，生成待确认的方法
            </Button>
            {extract.error && (
              <Alert type="warning" message={extract.error.message} />
            )}
          </div>
        )}
        {!!decisions.length && (
          <label>
            来源决定
            <Select
              allowClear
              placeholder="可选"
              value={
                rule.decision_id
                  ? rule.decision_id + rule.decision_version
                  : undefined
              }
              options={decisions.map((a) => ({
                value: a.id + a.version,
                label: a.content.active!.choice,
              }))}
              onChange={(key) => {
                const a = decisions.find((a) => a.id + a.version === key);
                change({
                  decision_id: a?.id || "",
                  decision_version: a?.version || 0,
                });
              }}
            />
          </label>
        )}
        <p>
          填写能在新计划中找到的任务与条件关键词。空格或逗号分隔，需同时满足。命中任一例外就跳过。
        </p>
        <label>
          什么时候停止提醒
          <Select
            value={rule.requirement}
            options={[
              { value: "execution", label: "实际执行完成或本人确认" },
              { value: "plan", label: "计划已安排这项检查" },
            ]}
            onChange={(requirement) => change({ requirement })}
          />
        </label>
        {(["task", "trigger", "check", "exception", "checked"] as const).map(
          (field, i) => (
            <label key={field}>
              {
                [
                  "任务目的",
                  "触发条件",
                  "下次先检查什么",
                  "不适用的情况",
                  "已经完成检查的标志",
                ][i]
              }
              <Input.TextArea
                autoSize
                disabled={extract.isPending}
                value={rule[field]}
                onChange={(e) => change({ [field]: e.target.value })}
              />
            </label>
          ),
        )}
        <div className="gw-buttons">
          <Button onClick={close}>放弃</Button>
          <Button
            disabled={!valid || save.isPending || extract.isPending}
            onClick={() => store("note")}
          >
            仅作手记
          </Button>
          <Button
            type="primary"
            disabled={!valid || save.isPending || extract.isPending}
            onClick={() => store("enabled")}
          >
            确认启用
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function RuleSection({ projectId, data }: Props & { data: Data }) {
  const save = useSave(projectId, "experiences");
  const mark = useSave(projectId, "check-status");
  const [edit, set] = useState<Rule | null | undefined>();
  const rules = data.history.filter((v): v is Rule => v.kind === "experience");
  return (
    <>
      <CardTitle
        icon={BookMarked}
        title="本人确认的检查方法"
        extra={
          <Button disabled={!data.records.length} onClick={() => set(null)}>
            从复盘提炼
          </Button>
        }
      />
      <p>
        仅在当前课题的后续正式记录中使用。例外或已经完成的检查不会重复提醒。
      </p>
      {rules
        .filter(
          (r) => !rules.some((v) => v.id === r.id && v.version > r.version),
        )
        .map((r) => {
          const c = r.content;
          const issue = data.issues[r.id];
          return (
            <div className="gw-version" key={r.id}>
              <p>
                <Tag
                  color={c.state === "enabled" && !issue ? "green" : "default"}
                >
                  {c.state === "note"
                    ? "仅作手记"
                    : c.state === "disabled"
                      ? "已停用"
                      : issue
                        ? "待复核"
                        : "已启用"}{" "}
                  · v{r.version}
                </Tag>
                {c.task} · {c.trigger}　<strong>{c.check}</strong>
              </p>
              {issue && c.state === "enabled" && <p>{issue}</p>}
              <p>
                来源　
                <Link to={"/records/" + c.source_id}>
                  {c.source_title} · v{c.source_version}
                </Link>
                　{recapFields[c.source_field]} · {c.reason}
              </p>
              {data.confirmations
                .filter((hit) => hit.rule_id === r.id)
                .map((hit) => {
                  const row = data.records.find(
                    (record) => record.id === hit.record_id,
                  )!;
                  return (
                    <p key={hit.id}>
                      {row.title} · v{row.version}　本人已确认
                      {c.requirement === "plan" ? "安排" : "完成"}
                      <Button
                        size="small"
                        disabled={mark.isPending}
                        onClick={() =>
                          mark.mutate({
                            id: hit.id,
                            expected_version: hit.version,
                            rule_id: r.id,
                            rule_version: r.version,
                            record_id: row.id,
                            record_version: row.version,
                            confirmed: false,
                          })
                        }
                      >
                        撤销确认
                      </Button>
                    </p>
                  );
                })}
              <div className="gw-buttons">
                <Button onClick={() => set(r)}>编辑与复核</Button>
                {c.state === "enabled" && (
                  <Button
                    aria-label="停用"
                    disabled={save.isPending}
                    onClick={() => {
                      save.mutate({
                        ...Object.fromEntries(
                          Object.keys(emptyRule).map((k) => [
                            k,
                            c[k as keyof Experience],
                          ]),
                        ),
                        ...tag(r),
                        state: "disabled",
                      });
                    }}
                  >
                    停用
                  </Button>
                )}
              </div>
              <details>
                <summary>更新历史</summary>
                {rules
                  .filter((v) => v.id === r.id)
                  .map((v) => (
                    <p key={v.version}>
                      v{v.version} · {formatDate(v.created_at, true)}　
                      {v.content.task} · {v.content.trigger}　{v.content.check}
                      　{v.content.exception}
                      <br />
                      {v.content.source_title} · v{v.content.source_version}　
                      {recapFields[v.content.source_field]}　{v.content.reason}
                    </p>
                  ))}
              </details>
            </div>
          );
        })}
      {edit !== undefined && (
        <RuleEditor
          projectId={projectId}
          data={data}
          item={edit || undefined}
          close={() => set(undefined)}
        />
      )}
    </>
  );
}

export function Decisions({
  projectId,
  section = "questions",
}: Props & { section?: "questions" | "methods" }) {
  const query = useDecisions(projectId);
  if (query.error) return <Failure error={query.error} retry={query.refetch} />;
  if (!query.data) return null;
  const Section = section === "methods" ? RuleSection : PlanSection;
  return (
    <section className="card gw-decision">
      <Section projectId={projectId} data={query.data} />
    </section>
  );
}

export function DecisionNotices({ projectId }: Props) {
  const mark = useSave(projectId, "check-status");
  const { data } = useDecisions(projectId);
  if (!data) return null;
  const pending = data.reviews.filter((r) => !r.linked || r.stale);
  if (!pending.length && !data.reminders.length) return null;
  return (
    <div className="gw-decision">
      {!!pending.length && (
        <Alert
          type="info"
          showIcon
          message={
            pending.length +
            " 项执行与验证方案需要核对，请在“研究问题与判断”中确认。"
          }
        />
      )}
      {data.reminders.map((hit) => {
        const rule = data.history
          .filter((v): v is Rule => v.kind === "experience" && v.id === hit.id)
          .at(-1)!;
        const c = rule.content;
        return (
          <Alert
            key={hit.id + hit.record_id}
            showIcon
            type="info"
            message={"按你确认的经验 · v" + rule.version + "　" + c.check}
            description={
              <>
                <Link to={"/records/" + hit.record_id}>
                  {data.records.find((r) => r.id === hit.record_id)?.title}
                </Link>{" "}
                匹配「{c.task} · {c.trigger}」。依据{" "}
                <Link to={"/records/" + c.source_id}>{c.source_title}</Link>　
                {c.reason}
                <Button
                  size="small"
                  disabled={mark.isPending}
                  onClick={() =>
                    mark.mutate({
                      rule_id: rule.id,
                      rule_version: rule.version,
                      record_id: hit.record_id,
                      record_version: data.records.find(
                        (r) => r.id === hit.record_id,
                      )!.version,
                      confirmed: true,
                    })
                  }
                >
                  {c.requirement === "plan"
                    ? "本人确认已安排"
                    : "本人确认已完成"}
                </Button>
              </>
            }
          />
        );
      })}
    </div>
  );
}
