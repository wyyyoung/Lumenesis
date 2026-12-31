import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Alert,
  Button,
  Collapse,
  Drawer,
  Input,
  Modal,
  Radio,
  Select,
  Tabs,
  message,
} from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCheck,
  Clock3,
  FileText,
  FlaskConical,
  History,
  LayoutList,
  Leaf,
  Paperclip,
  Plus,
  Save,
  Search,
  Sparkles,
} from "lucide-react";
import {
  api,
  emptyDocument,
  formatDate,
  params,
  today,
  write,
  type Project,
  type RecordItem,
  type Revision,
} from "../api";
import {
  CardTitle,
  Empty,
  Failure,
  FeatureCard,
  Loading,
  PageTitle,
  RichEditor,
  Status,
  UnsavedGuard,
} from "../components";
import { AnalysisPanel, NotificationPanel } from "../research";
import {
  ContentPreview,
  kinds,
  recordContent,
  sections,
  type RecordContent,
} from "../record-content";
import { TemplateActions } from "../record-templates";
import { LabFields, invalidNumber } from "../lab-fields";
import { Predecessors } from "../predecessors";
import { RecordValue } from "../value-panel";
import { RecordLiterature } from "../literature";

const statuses = [
  { value: "", label: "全部状态" },
  { value: "draft", label: "草稿" },
  { value: "submitted", label: "已提交" },
];
type Fields = RecordContent &
  Pick<
    RecordItem,
    "title" | "experiment_date" | "project_id" | "predecessor_ids"
  >;
function fields(record: RecordItem): Fields {
  const { title, experiment_date, project_id } = record;
  return {
    title,
    experiment_date,
    project_id,
    predecessor_ids: record.predecessor_ids ?? [],
    ...recordContent(record),
  };
}
function initial(projectId: string | null, from: string | null): Fields {
  return {
    title: "",
    experiment_date: today(),
    project_id: projectId,
    fields: [],
    predecessor_ids: projectId && from ? [from] : [],
    kind: "experiment",
    body: emptyDocument,
    conditions: "",
    results: "",
    thoughts: "",
    next_steps: "",
  };
}

export default function RecordsPage() {
  const [url, setUrl] = useSearchParams();
  const [mode, setMode] = useState("list");
  const q = url.get("q") || "";
  const projectId = url.get("project") || "";
  const status = url.get("status") || "";
  function filter(key: string, value: string) {
    const next = new URLSearchParams(url);
    if (value) next.set(key, value);
    else next.delete(key);
    setUrl(next, { replace: true });
  }
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  const result = useQuery({
    queryKey: ["records", q, projectId, status],
    queryFn: () =>
      api<RecordItem[]>(
        "/records" + params({ q, project_id: projectId, status }),
      ),
  });
  const projectName = (id: string | null) =>
    projects.data?.find((project) => project.id === id)?.name || "独立记录";
  const groups = new Map<string, RecordItem[]>();
  result.data?.forEach((record) =>
    groups.set(record.experiment_date, [
      ...(groups.get(record.experiment_date) || []),
      record,
    ]),
  );
  function recordCard(record: RecordItem) {
    return (
      <Link
        className="notebook-card"
        to={"/records/" + record.id}
        key={record.id}
      >
        <div className="notebook-icon">
          <BookOpen size={21} strokeWidth={1.4} />
        </div>
        <div className="row-main">
          <div className="record-card-meta">
            <span>
              {kinds.find((kind) => kind.value === record.kind)?.label}
            </span>
            <span>·</span>
            <span>{record.experiment_date}</span>
          </div>
          <h3>{record.title}</h3>
          <p>{record.excerpt || record.results || "实验过程与观察"}</p>
          <div className="notebook-bottom">
            <span>
              <Leaf size={13} />
              {projectName(record.project_id)}
            </span>
            <span>版本 {record.version}</span>
          </div>
        </div>
        <Status value={record.status} />
        <ArrowUpRight size={18} />
      </Link>
    );
  }
  return (
    <>
      <PageTitle
        eyebrow="LAB NOTEBOOK"
        title="实验记录"
        description="查找实验、观察和草稿，或用模板开始一条新记录。"
        action={
          <Link
            to={"/records/new" + (projectId ? "?project=" + projectId : "")}
          >
            <Button type="primary" icon={<Plus size={16} />}>
              新建记录
            </Button>
          </Link>
        }
      />
      <div className="filter-bar records-filters">
        <Input
          aria-label="搜索实验记录"
          value={q}
          onChange={(e) => filter("q", e.target.value)}
          prefix={<Search size={17} />}
          placeholder="搜索标题、正文或实验结果"
          allowClear
        />
        <Select
          aria-label="所属课题筛选"
          value={projectId}
          onChange={(value) => filter("project", value)}
          options={[
            { value: "", label: "全部课题" },
            ...(projects.data || []).map((project) => ({
              value: project.id,
              label: project.name,
            })),
          ]}
        />
        <Select
          aria-label="记录状态筛选"
          value={status}
          onChange={(value) => filter("status", value)}
          options={statuses}
        />
        <Radio.Group
          value={mode}
          onChange={(event) => setMode(event.target.value)}
          optionType="button"
          options={[
            {
              value: "list",
              label: (
                <span className="icon-label">
                  <LayoutList size={15} />
                  列表
                </span>
              ),
            },
            {
              value: "date",
              label: (
                <span className="icon-label">
                  <CalendarDays size={15} />
                  按日期
                </span>
              ),
            },
          ]}
        />
      </div>
      <div className="section-caption">
        <span>{result.data?.length ?? "—"} 条记录</span>
        <span>每一次观察，都是下一步的起点</span>
      </div>
      {result.isPending ? (
        <Loading />
      ) : result.isError ? (
        <Failure error={result.error} retry={result.refetch} />
      ) : !result.data.length ? (
        <div className="card">
          <Empty
            title={
              q || projectId || status
                ? "没有找到相关记录"
                : "实验本的第一页，留给今天"
            }
            description={
              q || projectId || status
                ? "调整筛选条件，寻找你的实验记录。"
                : "记录一个现象，保存一次尝试，留住一个灵感。"
            }
            to="/records/new"
          />
        </div>
      ) : mode === "list" ? (
        <div className="notebook-list">{result.data.map(recordCard)}</div>
      ) : (
        <div className="date-groups">
          {[...groups].map(([date, records]) => (
            <section key={date}>
              <h2 className="date-heading">
                <CalendarDays size={17} />
                {formatDate(date)}
                <small>{records.length} 条</small>
              </h2>
              <div className="notebook-list">{records.map(recordCard)}</div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

export function RecordPage() {
  const { id } = useParams();
  const result = useQuery({
    queryKey: ["record", id],
    enabled: !!id,
    queryFn: () => api<RecordItem>("/records/" + id),
  });
  if (id && result.isPending) return <Loading />;
  if (id && result.isError)
    return <Failure error={result.error} retry={result.refetch} />;
  return <RecordEditor key={id || "new"} record={result.data} />;
}

function RecordEditor({ record }: { record?: RecordItem }) {
  const [url] = useSearchParams();
  const [value, setValue] = useState<Fields>(() =>
    record ? fields(record) : initial(url.get("project"), url.get("from")),
  );
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(
      record ? fields(record) : initial(url.get("project"), url.get("from")),
    ),
  );
  const [saved, setSaved] = useState(record);
  const [editorKey, setEditorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [selectedRevision, setSelectedRevision] = useState<Revision>();
  const [pendingSubmit, setPendingSubmit] = useState(false);
  const createId = useRef(crypto.randomUUID());
  const inFlight = useRef(false);
  const submitAttempt = useRef<
    { version: number; request_id: string } | undefined
  >(undefined);
  const client = useQueryClient();
  const navigate = useNavigate();
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  const revisions = useQuery({
    queryKey: ["revisions", saved?.id],
    enabled: historyOpen && !!saved,
    queryFn: () => api<Revision[]>("/records/" + saved!.id + "/revisions"),
  });
  const dirty = JSON.stringify(value) !== baseline;
  function change<K extends keyof Fields>(key: K, data: Fields[K]) {
    setValue((previous) => ({ ...previous, [key]: data }));
  }
  async function save(submit = false) {
    if (inFlight.current) return;
    if (!value.title.trim()) {
      setError("请为这条记录填写标题。");
      document.getElementById("record-title")?.focus();
      return;
    }
    if (!value.experiment_date) {
      setError("请选择实验日期。");
      return;
    }
    const bad = invalidNumber(value.fields);
    if (bad) {
      setError("请在「" + bad.label + "」填写有效数值，例如 0.45 或 1.2e-3。");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      let next = saved;
      if (!next)
        next = await write<RecordItem>("/records", "POST", {
          ...value,
          request_id: createId.current,
        });
      else if (dirty)
        next = await write<RecordItem>("/records/" + next.id, "PATCH", {
          ...value,
          expected_version: next.version,
        });
      setSaved(next);
      setBaseline(JSON.stringify(value));
      if (submit && next.status !== "submitted") {
        if (submitAttempt.current?.version !== next.version)
          submitAttempt.current = {
            version: next.version,
            request_id: crypto.randomUUID(),
          };
        next = await write<RecordItem>(
          "/records/" + next.id + "/submit",
          "POST",
          {
            expected_version: next.version,
            request_id: submitAttempt.current!.request_id,
          },
        );
      }
      client.setQueryData(["record", next.id], next);
      flushSync(() => {
        setSaved(next);
        setValue(fields(next!));
        setBaseline(JSON.stringify(fields(next!)));
      });
      await client.invalidateQueries();
      message.success(submit ? "记录已正式提交" : "记录已保存");
      if (!record) navigate("/records/" + next.id, { replace: true });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "保存未完成，输入已保留。",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
      setPendingSubmit(false);
    }
  }
  const textLength = JSON.stringify(value.body).length;
  return (
    <>
      <UnsavedGuard dirty={dirty} />
      <Link
        className="back-link"
        to={
          value.project_id
            ? "/projects/" +
              value.project_id +
              (saved ? "?record=" + saved.id : "")
            : "/records"
        }
      >
        <ArrowLeft size={15} />
        {value.project_id ? "返回课题" : "全部实验记录"}
      </Link>
      <div className="record-header">
        <div>
          <div className="eyebrow">
            LAB NOTEBOOK / {saved ? "RECORD" : "NEW ENTRY"}
          </div>
          <h1>{saved ? "实验记录" : "新建实验记录"}</h1>
          <div className="save-indicator" role="status">
            {busy ? (
              <>
                <Clock3 size={14} />
                正在保存…
              </>
            ) : dirty ? (
              <>
                <span className="unsaved-dot" />
                有修改待保存
              </>
            ) : saved ? (
              <>
                <CheckCheck size={15} />
                已保存 · {formatDate(saved.updated_at, true)} · 版本{" "}
                {saved.version}
              </>
            ) : (
              <>
                <Leaf size={14} />
                从一次观察开始
              </>
            )}
          </div>
        </div>
        <div className="record-actions">
          {saved && (
            <Button
              icon={<History size={16} />}
              onClick={() => setHistoryOpen(true)}
              disabled={busy}
            >
              历史版本
            </Button>
          )}
          <Button
            icon={<Save size={16} />}
            onClick={() => save()}
            loading={busy}
            disabled={!!saved && !dirty}
          >
            {" "}
            {saved ? "保存修改" : "保存草稿"}
          </Button>
          <Button
            type="primary"
            icon={<Check size={16} />}
            disabled={busy || (saved?.status === "submitted" && !dirty)}
            onClick={() => setPendingSubmit(true)}
          >
            {saved?.status === "submitted" ? "已提交" : "正式提交"}
          </Button>
        </div>
      </div>
      {error && (
        <Alert
          className="form-alert"
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => save()}>重试保存</Button>}
        />
      )}
      <div className="editor-layout">
        <div className="editor-main">
          <section className="card entry-card">
            <div className="entry-top">
              <span className="icon-label">
                <BookOpen size={16} />
                实验手记
                {saved && <Status value={saved.status} />}
              </span>
              <TemplateActions
                value={value}
                projectName={
                  value.project_id
                    ? projects.data?.find(
                        (item) => item.id === value.project_id,
                      )?.name || "当前课题"
                    : "独立记录"
                }
                disabled={busy}
                onApply={(content) => {
                  setValue((previous) => ({ ...previous, ...content }));
                  setEditorKey((key) => key + 1);
                }}
              />
            </div>
            <label className="sr-only" htmlFor="record-title">
              记录标题
            </label>
            <Input
              id="record-title"
              className="record-title-input"
              placeholder="为这次实验写一个标题…"
              maxLength={200}
              value={value.title}
              disabled={busy}
              onChange={(e) => change("title", e.target.value)}
            />
            <fieldset className="record-fields" disabled={busy}>
              <label>
                实验日期
                <Input
                  aria-label="实验日期"
                  type="date"
                  value={value.experiment_date}
                  onChange={(e) => change("experiment_date", e.target.value)}
                />
              </label>
              <label>
                所属课题
                <Select
                  aria-label="所属课题"
                  value={value.project_id || ""}
                  disabled={busy}
                  onChange={(data) =>
                    setValue((previous) => ({
                      ...previous,
                      project_id: data || null,
                      predecessor_ids: [],
                    }))
                  }
                  options={[
                    { value: "", label: "独立记录" },
                    ...(projects.data || []).map((project) => ({
                      value: project.id,
                      label: project.name,
                    })),
                  ]}
                />
              </label>
              <label>
                记录类型
                <Select
                  aria-label="记录类型"
                  disabled={busy}
                  value={value.kind}
                  onChange={(data) => change("kind", data)}
                  options={kinds}
                />
              </label>
            </fieldset>
            {value.project_id && (
              <Predecessors
                projectId={value.project_id}
                recordId={saved?.id}
                value={value.predecessor_ids}
                disabled={busy}
                onChange={(ids) => change("predecessor_ids", ids)}
              />
            )}
            <LabFields
              fields={value.fields}
              disabled={busy}
              onChange={(fields) => change("fields", fields)}
            />
            <RichEditor
              key={editorKey}
              value={value.body}
              onChange={(data) => change("body", data)}
              readOnly={busy}
            />
            <div className="editor-footnote">
              <span>留住过程，也留住当时的想法。</span>
              <span>{textLength > 0 ? "手动保存" : ""}</span>
            </div>
          </section>
          <section className="card structured-card">
            <CardTitle icon={FlaskConical} title="实验信息" />
            <Collapse
              key={editorKey}
              ghost
              defaultActiveKey={sections
                .filter(
                  ([key]) =>
                    key === "conditions" || key === "results" || value[key],
                )
                .map(([key]) => key)}
              items={sections.map(([key, label, placeholder]) => ({
                key,
                label,
                children: (
                  <Input.TextArea
                    aria-label={label}
                    value={value[key]}
                    disabled={busy}
                    rows={3}
                    maxLength={30000}
                    placeholder={placeholder}
                    onChange={(e) => change(key, e.target.value)}
                  />
                ),
              }))}
            />
          </section>
          {saved?.project_id && (
            <RecordLiterature
              projectId={saved.project_id}
              recordId={saved.id}
            />
          )}
        </div>
        <aside className="editor-side">
          {saved?.project_id && !dirty && (
            <RecordValue projectId={saved.project_id} recordId={saved.id} />
          )}
          <AnalysisPanel
            recordId={saved?.id}
            projectId={saved?.project_id}
            status={saved?.status}
          />
          {saved ? (
            <NotificationPanel recordId={saved.id} compact />
          ) : (
            <FeatureCard icon={Leaf} title="研究发现" />
          )}
          <FeatureCard icon={FlaskConical} title="关联样品" />
          <FeatureCard icon={Paperclip} title="原始资料" />
        </aside>
      </div>
      <Modal
        title="正式提交这条记录？"
        open={pendingSubmit}
        onCancel={() => !busy && setPendingSubmit(false)}
        onOk={() => save(true)}
        confirmLoading={busy}
        okText="确认提交"
        cancelText="继续编辑"
      >
        <p>
          正文与实验信息将一并保存。提交后可以继续修订，历史版本将完整保留。
        </p>
      </Modal>
      <Drawer
        title="记录修订历史"
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        width={Math.min(640, window.innerWidth)}
      >
        {revisions.isPending ? (
          <Loading />
        ) : revisions.isError ? (
          <Failure error={revisions.error} retry={revisions.refetch} />
        ) : (
          <div className="revision-list">
            {revisions.data?.map((revision) => (
              <button
                key={revision.id}
                onClick={() => setSelectedRevision(revision)}
              >
                <span className="revision-dot" />
                <div>
                  <strong>版本 {revision.version}</strong>
                  <p>
                    {
                      (
                        {
                          created: "创建记录",
                          edited: "修订内容",
                          submitted: "正式提交",
                        } as Record<string, string>
                      )[revision.action]
                    }
                  </p>
                  <small>{formatDate(revision.created_at, true)}</small>
                </div>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        )}
      </Drawer>
      <Modal
        title={"版本 " + selectedRevision?.version}
        open={!!selectedRevision}
        onCancel={() => setSelectedRevision(undefined)}
        footer={
          <Button onClick={() => setSelectedRevision(undefined)}>关闭</Button>
        }
        width={800}
        destroyOnClose
      >
        {selectedRevision && (
          <div className="revision-preview">
            <h2>{selectedRevision.snapshot.title}</h2>
            <p className="muted">
              {selectedRevision.snapshot.experiment_date} ·{" "}
              {
                kinds.find(
                  (item) => item.value === selectedRevision.snapshot.kind,
                )?.label
              }
            </p>
            <ContentPreview value={selectedRevision.snapshot} />
          </div>
        )}
      </Modal>
    </>
  );
}
