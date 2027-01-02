import { useState } from "react";
import { Alert, Button, Collapse, Input, Modal, Switch, message } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  Check,
  Clock3,
  Eye,
  Leaf,
  Pause,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { api, formatDate, params, write, type Project } from "./api";
import { CardTitle, Failure } from "./components";
import { DesignButton } from "./decisions";
import { SaveQuestionButton } from "./questions";
import { CalculationSource } from "./calculations";
import "./research.css";

type Tracking = {
  project_id: string;
  enabled: boolean;
  stopped?: boolean;
  focus: string;
  version: number;
};
type Evidence = {
  record_id: string;
  version: number;
  title: string;
  field: string;
  quote: string;
  role?: string;
  question?: {
    id: string;
    version: number;
    question: string;
    current_id: string;
    current_version: number;
    matched: string[];
    covered: string[];
    missing: string[];
    evidence: { record_id: string; version: number; quote: string }[];
  };
  calculation?: {
    id: string;
    mapping_id: string;
    record_id: string;
    version: number;
    formula: string;
    statement?: string;
    fixed?: string[];
    varying?: string[];
    opposite?: { key: string; value: number }[];
    joint?: boolean;
    alternative_control?: string;
    original_control?: string;
    contribution?: string[];
    versions?: Record<string, number>;
    issues?: string[];
    n: number;
    value: number;
    unit: string;
    group: string;
  };
  snapshot: Record<string, unknown>;
};
type Reminder = {
  id: string;
  project_id: string;
  record_id: string;
  title: string;
  reason: string;
  limitations: string;
  suggestion: string;
  evidence: Evidence[];
  status: string;
  validity: string;
  kind: string;
  created_at: string;
};
type Job = {
  id: string;
  record_id: string;
  record_version: number;
  status: string;
  attempts: number;
  error: string;
  source_count: number;
  trace?: {
    searched?: { id: string; title: string; version: number; reason: string }[];
    selected: string[];
    cited?: string[];
    lookup?: string;
  };
  result: { summary?: string };
  created_at: string;
};

export function TrackingCard({ project }: { project: Project }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState("");
  const result = useQuery({
    queryKey: ["tracking", project.id],
    queryFn: () => api<Tracking>("/projects/" + project.id + "/tracking"),
  });
  const config = useQuery({
    queryKey: ["assistant-config"],
    enabled: open,
    queryFn: () =>
      api<{ configured: boolean; model: string }>("/assistant/config"),
  });
  const scope = useQuery({
    queryKey: ["research", "scope", project.id],
    enabled: open,
    queryFn: () =>
      api<{ records: { id: string; title: string; version: number }[] }>(
        "/projects/" + project.id + "/research-state",
      ),
  });
  const save = useMutation({
    mutationFn: (enabled: boolean | "stop") =>
      write<Tracking>("/projects/" + project.id + "/tracking", "PATCH", {
        enabled: enabled === true,
        stop: enabled === "stop",
        focus: enabled === "stop" ? "" : enabled ? focus : result.data!.focus,
        expected_version: result.data!.version,
      }),
    onSuccess: (value) => {
      client.setQueryData(["tracking", project.id], value);
      client.invalidateQueries({ queryKey: ["research"] });
      setOpen(false);
      message.success(
        value.enabled
          ? "已开启 AI 跟进"
          : value.stopped
            ? "已停止跟进并撤回授权"
            : "已暂停 AI 跟进",
      );
    },
  });
  const configure = () => {
    setFocus(result.data?.focus || project.goal);
    save.reset();
    setOpen(true);
  };
  return (
    <section
      className={
        "card tracking-card" + (result.data?.enabled ? " enabled" : "")
      }
    >
      <div className="tracking-top">
        <CardTitle icon={Sparkles} title="AI 课题跟进" />
        <Switch
          aria-label="AI 跟进开关"
          checked={result.data?.enabled || false}
          loading={result.isPending || save.isPending}
          disabled={!result.data}
          onChange={(enabled) => (enabled ? configure() : save.mutate(false))}
        />
      </div>
      {result.isError ? (
        <Failure error={result.error} retry={result.refetch} />
      ) : (
        <>
          <p>
            {result.data?.enabled
              ? "每次提交实验后，结合课题目标与历史依据核查值得关注的变化。"
              : "围绕研究目标，持续核对实验中的新观察。"}
          </p>
          {result.data?.enabled && (
            <div className="tracking-focus">
              <Leaf size={14} />
              <span>{result.data.focus || project.goal}</span>
            </div>
          )}
          <div className="tracking-bottom">
            <span className={result.data?.enabled ? "tracking-on" : ""}>
              <i />
              {result.data?.enabled
                ? "正在跟进 · 本课题已提交记录"
                : result.data?.stopped
                  ? "已撤回授权"
                  : "跟进已暂停"}
            </span>
            <Button
              type="text"
              size="small"
              icon={<Settings2 size={13} />}
              disabled={!result.data}
              onClick={configure}
            >
              设置重点
            </Button>
            {!!result.data?.version && !result.data.stopped && (
              <Button
                type="text"
                size="small"
                disabled={save.isPending}
                onClick={() => save.mutate("stop")}
              >
                停止并撤权
              </Button>
            )}
          </div>
        </>
      )}
      {save.error && !open && (
        <Alert type="error" message={save.error.message} showIcon />
      )}
      <Modal
        title="开启 AI 课题跟进"
        open={open}
        onCancel={() => !save.isPending && setOpen(false)}
        onOk={() => save.mutate(true)}
        confirmLoading={save.isPending}
        okButtonProps={{ disabled: !scope.data || !config.data?.configured }}
        okText="确认开启"
        cancelText="取消"
      >
        {config.data?.configured ? (
          <p>将使用 {config.data.model}</p>
        ) : (
          <Alert
            type="info"
            message="未连接模型。仍可在本地核对依据、复算原表、手工保存方案和检查方法。"
          />
        )}
        <p className="tracking-consent">
          确认后，允许将本课题目标、标准、跟进重点、相关正式记录、确认的对象关系、计算、方案和适用经验发送至当前配置的模型。草稿不参与。资料不足时可在同一范围内补查一次。
        </p>
        <details className="tracking-consent">
          <summary>
            预览授权范围 · {scope.data?.records.length ?? "…"}{" "}
            条正式记录及今后的提交
          </summary>
          <p>
            {project.goal} {project.criteria}
          </p>
          {scope.data?.records.map((row) => (
            <p key={row.id}>
              <Link target="_blank" to={"/records/" + row.id}>
                {row.title} · v{row.version}
              </Link>
            </p>
          ))}
          {scope.isError && <p>无法查看范围，请重新打开后再确认。</p>}
        </details>
        <label className="tracking-label">
          跟进重点
          <Input.TextArea
            aria-label="AI 跟进重点"
            rows={4}
            maxLength={4000}
            value={focus}
            onChange={(event) => setFocus(event.target.value)}
            placeholder="例如：关注连续使用表现，以及处理条件对结果的影响"
          />
        </label>
        <p className="tracking-consent">
          首次开启会先复核最近一条已提交记录，之后在新提交或修订时自动分析。可以随时暂停，恢复时补查未处理的变更。
        </p>
        {save.error && (
          <Alert type="error" showIcon message={save.error.message} />
        )}
      </Modal>
    </section>
  );
}

export function NotificationPanel({
  projectId,
  recordId,
  compact = false,
}: {
  projectId?: string;
  recordId?: string;
  compact?: boolean;
}) {
  const client = useQueryClient();
  const [selectedId, setSelected] = useState<string>();
  const [handled, setHandled] = useState(false);
  const result = useQuery({
    queryKey: ["research", "notifications", projectId, recordId, handled],
    queryFn: () =>
      api<Reminder[]>(
        "/notifications" +
          params({
            project_id: projectId,
            record_id: recordId,
            include_handled: handled ? "true" : undefined,
          }),
      ),
    refetchInterval: 4000,
  });
  const action = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      write<Reminder>("/notifications/" + id, "PATCH", { action }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["research"] }),
    onError: (error) => message.error(error.message),
  });
  const selected = result.data?.find((item) => item.id === selectedId);
  const question = selected?.evidence[0]?.question;
  const show = (item: Reminder) => {
    setSelected(item.id);
    if (item.status === "unread")
      action.mutate({ id: item.id, action: "read" });
  };
  const unread =
    result.data?.filter(
      (item) => item.status === "unread" && item.validity === "valid",
    ).length || 0;
  return (
    <section
      className={"card research-reminders" + (compact ? " compact" : "")}
    >
      <CardTitle
        icon={Bell}
        title={
          recordId
            ? "研究发现"
            : projectId
              ? "课题研究发现"
              : "值得关注的研究线索"
        }
        extra={
          <span className="reminder-count">
            {unread > 0 ? unread + " 条未读" : ""}
          </span>
        }
      />
      <div className="reminder-filter">
        <button aria-pressed={!handled} onClick={() => setHandled(false)}>
          待关注
        </button>
        <button aria-pressed={handled} onClick={() => setHandled(true)}>
          全部提醒
        </button>
      </div>
      {result.isError ? (
        <Failure error={result.error} retry={result.refetch} />
      ) : result.isPending ? (
        <p className="research-empty">正在核对研究线索…</p>
      ) : !result.data.length ? (
        <div className="research-empty">
          <Bell size={24} strokeWidth={1} />
          <p>目前没有需要处理的提醒</p>
        </div>
      ) : (
        <div className="reminder-list">
          {result.data.map((item) => (
            <article className={"reminder-item " + item.validity} key={item.id}>
              <div className="reminder-meta">
                <span>
                  {
                    (
                      {
                        goal_gap: "目标偏差",
                        decision_review: "判断复核",
                        comparability: "比较条件",
                        missing_evidence: "证据缺项",
                      } as Record<string, string>
                    )[item.kind]
                  }
                </span>
                <small>{formatDate(item.created_at, true)}</small>
                {item.status === "unread" && <i />}
              </div>
              <button className="reminder-title" onClick={() => show(item)}>
                {item.title}
                <ArrowUpRight size={14} />
              </button>
              <p>{item.reason}</p>
              {!compact && (
                <>
                  <p>建议 · {item.suggestion}</p>
                  <p>限制 · {item.limitations}</p>
                </>
              )}
              {item.validity === "stale" && (
                <div className="stale-note">依据已有更新，需重新核对</div>
              )}
              <div className="reminder-actions">
                <button onClick={() => show(item)}>
                  <Eye size={12} />
                  查看依据 · {item.evidence.length}
                </button>
                {item.status !== "dismissed" && (
                  <>
                    <button
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate({ id: item.id, action: "snooze" })
                      }
                    >
                      <Clock3 size={12} />
                      稍后
                    </button>
                    <button
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate({ id: item.id, action: "dismiss" })
                      }
                    >
                      <X size={12} />
                      忽略
                    </button>
                  </>
                )}
                {item.status === "dismissed" && (
                  <button
                    onClick={() =>
                      action.mutate({ id: item.id, action: "reopen" })
                    }
                  >
                    重新关注
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      <Modal
        title={selected?.title}
        open={!!selected}
        onCancel={() => setSelected(undefined)}
        width={780}
        footer={
          selected && (
            <>
              {selected.validity === "valid" && (
                <>
                  <SaveQuestionButton
                    projectId={selected.project_id}
                    notificationId={selected.id}
                  />
                  <DesignButton
                    projectId={selected.project_id}
                    notificationId={selected.id}
                    questionId={question?.id}
                    questionVersion={question?.version}
                    questionText={question?.question || selected.suggestion}
                    originalId={question?.current_id}
                    originalVersion={question?.current_version}
                  />
                </>
              )}
              <Link
                to={"/projects/" + selected.project_id}
                onClick={() => setSelected(undefined)}
              >
                <Button>查看课题</Button>
              </Link>
              <Link
                to={"/records/" + selected.record_id}
                onClick={() => setSelected(undefined)}
              >
                <Button type="primary">打开实验记录</Button>
              </Link>
            </>
          )
        }
      >
        {selected && (
          <div className="reminder-detail">
            {selected.validity === "stale" && (
              <Alert
                type="warning"
                showIcon
                message="依据已有更新，请核对当前记录后再使用这条建议。"
              />
            )}
            {question && (
              <section>
                <h3>你此前保存的问题 · v{question.version}</h3>
                <p>{question.question}</p>
                <p>
                  本次任务涉及 {question.matched.join("、")}。
                  {question.covered.length
                    ? "已安排 " + question.covered.join("、")
                    : "尚未明确安排待补测量"}
                  。
                </p>
                {!!question.missing.length && (
                  <p>还缺 {question.missing.join("、")}</p>
                )}
                {question.evidence.map((e, i) => (
                  <blockquote key={i}>
                    <Link to={"/records/" + e.record_id}>
                      问题依据 · v{e.version}
                    </Link>
                    　{e.quote}
                  </blockquote>
                ))}
              </section>
            )}
            <section>
              <h3>为什么值得关注</h3>
              <p>{selected.reason}</p>
            </section>
            <section>
              <h3>还不能确定什么</h3>
              <p>{selected.limitations}</p>
            </section>
            <section>
              <h3>建议下一步</h3>
              <p>{selected.suggestion}</p>
            </section>
            <h3>原始依据</h3>
            {selected.evidence.map((source, index) => (
              <div className="evidence-card" key={index}>
                <div>
                  <BookOpen size={15} />
                  <strong>{source.title}</strong>
                  <small>
                    {source.role || "依据"} · 版本 {source.version}
                  </small>
                </div>
                <blockquote>{source.quote}</blockquote>
                {source.calculation && (
                  <section>
                    <p>
                      {source.calculation.statement ||
                        source.calculation.group +
                          " · " +
                          source.calculation.value +
                          " " +
                          source.calculation.unit +
                          " · n=" +
                          source.calculation.n}
                      {" · "}
                      {source.calculation.formula}
                    </p>
                    {source.calculation.joint && (
                      <>
                        <p>
                          {source.calculation.contribution?.length
                            ? "本次提交提供 " +
                              source.calculation.contribution.join("、")
                            : "历史比较"}
                          。共引用{" "}
                          {
                            Object.keys(source.calculation.versions || {})
                              .length
                          }{" "}
                          份记录。
                        </p>
                        {!!source.calculation.alternative_control && (
                          <p>
                            原对照为「{source.calculation.original_control}
                            」。本次另用「
                            {source.calculation.alternative_control}
                            」做探索性比较，保留原判断标准。
                          </p>
                        )}
                        {!!source.calculation.fixed?.length && (
                          <p>已对齐　{source.calculation.fixed.join("、")}</p>
                        )}
                        {!!source.calculation.varying?.length && (
                          <p>
                            仍有差异或待核对　
                            {source.calculation.varying.join("、")}
                          </p>
                        )}
                        {!!source.calculation.opposite?.length && (
                          <p>
                            反向样本{" "}
                            {source.calculation.opposite
                              .map((o) => o.key)
                              .join("、")}
                          </p>
                        )}
                        {source.calculation.issues?.map((issue) => (
                          <p key={issue}>{issue}</p>
                        ))}
                      </>
                    )}
                    <CalculationSource
                      projectId={selected.project_id}
                      result={source.calculation}
                    />
                  </section>
                )}
                <Collapse
                  ghost
                  items={[
                    {
                      key: "snapshot",
                      label: "查看这份依据的记录快照",
                      children: (
                        <div className="evidence-snapshot">
                          {(
                            [
                              "plain_text",
                              "conditions",
                              "results",
                              "thoughts",
                              "next_steps",
                            ] as const
                          ).map((field, fieldIndex) =>
                            source.snapshot[field] ? (
                              <section key={field}>
                                <h4>
                                  {
                                    [
                                      "实验正文",
                                      "实验条件",
                                      "结果与观察",
                                      "想法与解释",
                                      "下一步",
                                    ][fieldIndex]
                                  }
                                </h4>
                                <p>{String(source.snapshot[field])}</p>
                              </section>
                            ) : null,
                          )}
                          <Link
                            target="_blank"
                            to={"/records/" + source.record_id}
                          >
                            打开当前记录 <ArrowUpRight size={12} />
                          </Link>
                        </div>
                      ),
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        )}
      </Modal>
    </section>
  );
}

export function AnalysisPanel({
  recordId,
  projectId,
  status,
}: {
  recordId?: string;
  projectId?: string | null;
  status?: string;
}) {
  const client = useQueryClient();
  const jobs = useQuery({
    queryKey: ["research", "jobs", recordId],
    enabled: !!recordId,
    queryFn: () => api<Job[]>("/analysis/jobs?record_id=" + recordId),
    refetchInterval: 3000,
  });
  const tracking = useQuery({
    queryKey: ["tracking", projectId],
    enabled: !!projectId,
    queryFn: () => api<Tracking>("/projects/" + projectId + "/tracking"),
    refetchInterval: 5000,
  });
  const retry = useMutation({
    mutationFn: (id: string) =>
      write("/analysis/jobs/" + id + "/retry", "POST", {}),
    onSuccess: () => client.invalidateQueries({ queryKey: ["research"] }),
    onError: (error) => message.error(error.message),
  });
  const job = jobs.data?.[0];
  return (
    <section className="card record-analysis">
      <CardTitle icon={Sparkles} title="AI 分析" />
      {!recordId || status === "draft" ? (
        <p className="analysis-copy">
          正式提交后，结合所属课题的跟进目标核查实验。
        </p>
      ) : !projectId ? (
        <p className="analysis-copy">关联课题后，可开启持续跟进。</p>
      ) : tracking.data && !tracking.data.enabled ? (
        <p className="analysis-copy">
          课题跟进已暂停。
          <Link to={"/projects/" + projectId}>前往课题设置</Link>
        </p>
      ) : jobs.isError ? (
        <Failure error={jobs.error} retry={jobs.refetch} />
      ) : !job ? (
        <p className="analysis-copy">课题中的实验提交后会进入分析队列。</p>
      ) : (
        <>
          <div className={"analysis-state " + job.status}>
            <i />
            {(
              {
                queued: "等待分析",
                running: "正在核查历史记录与证据",
                succeeded: "本次分析已完成",
                failed: "分析未完成",
                stale: "依据已变化，待最新结果",
              } as Record<string, string>
            )[job.status] || job.status}
          </div>
          {job.status === "succeeded" && job.result.summary && (
            <p className="analysis-copy">{job.result.summary}</p>
          )}
          {job.source_count > 0 && (
            <small className="analysis-count">
              本次核对 {job.source_count} 条已提交记录
            </small>
          )}
          {job.trace?.searched && (
            <details className="analysis-copy">
              <summary>检索范围与证据选择</summary>
              {job.trace.lookup && <p>已补查一次 · {job.trace.lookup}</p>}
              {job.trace.searched.map((s) => (
                <p key={s.id}>
                  {job.trace?.cited?.includes(s.id)
                    ? "已引用"
                    : job.trace?.selected.includes(s.id)
                      ? "已选"
                      : "已检索"}{" "}
                  · {s.title} v{s.version} · {s.reason}
                </p>
              ))}
            </details>
          )}
          {job.error && ["failed", "queued"].includes(job.status) && (
            <p className="analysis-error">{job.error}</p>
          )}
          {job.status === "failed" && (
            <Button
              size="small"
              icon={<RefreshCw size={13} />}
              loading={retry.isPending}
              onClick={() => retry.mutate(job.id)}
            >
              重试分析
            </Button>
          )}
        </>
      )}
    </section>
  );
}
