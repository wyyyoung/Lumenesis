import { useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, Modal, Select, message } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  ClipboardCheck,
  FolderOpen,
  GitBranch,
  Pencil,
  Plus,
  Search,
  Target,
} from "lucide-react";
import { api, formatDate, params, write, type Project } from "../api";
import {
  CardTitle,
  Empty,
  Failure,
  Loading,
  PageTitle,
  Status,
} from "../components";
import { NotificationPanel, TrackingCard } from "../research";
import { Calculations } from "../calculations";
import { Decisions, DecisionNotices } from "../decisions";
import { ResearchState } from "../research-state";

import { useInsights } from "../insights-api";
import { ThoughtGraph } from "../thought-graph";
import { ValuePanel } from "../value-panel";
import { QuickEntry } from "../quick-entry";
import { usePapers, useEvidence } from "../literature-api";
import { PaperDrawer, ProjectLibrary, RecordLiterature } from "../literature";

const projectStatuses = [
  { value: "", label: "全部状态" },
  { value: "active", label: "进行中" },
  { value: "paused", label: "已暂停" },
  { value: "archived", label: "已归档" },
];
type Fields = Pick<
  Project,
  "name" | "description" | "goal" | "criteria" | "status"
>;

export function ProjectModal({
  open,
  onClose,
  project,
}: {
  open: boolean;
  onClose: () => void;
  project?: Project;
}) {
  const [form] = Form.useForm<Fields>();
  const [changed, setChanged] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const client = useQueryClient();
  const navigate = useNavigate();
  useEffect(() => {
    if (open) {
      form.setFieldsValue(
        project || {
          name: "",
          description: "",
          goal: "",
          criteria: "",
          status: "active",
        },
      );
      requestId.current = crypto.randomUUID();
      setChanged(false);
    }
  }, [open, project, form]);
  const mutation = useMutation({
    mutationFn: (values: Fields) =>
      project
        ? write<Project>("/projects/" + project.id, "PATCH", {
            ...values,
            expected_version: project.version,
          })
        : write<Project>("/projects", "POST", {
            ...values,
            request_id: requestId.current,
          }),
    onSuccess: (saved) => {
      client.invalidateQueries();
      setChanged(false);
      onClose();
      message.success("课题已保存");
      if (!project) navigate("/projects/" + saved.id);
    },
  });
  useEffect(() => {
    if (open) mutation.reset();
  }, [open]);
  const close = () => {
    if (!mutation.isPending) {
      if (changed) setConfirmClose(true);
      else onClose();
    }
  };
  return (
    <>
      <Modal
        title={project ? "编辑课题" : "开启一项新的探索"}
        open={open}
        onCancel={close}
        footer={null}
        width={640}
        destroyOnClose
      >
        <p className="modal-intro">写下研究方向，将实验与思考放在一起。</p>
        {mutation.error && (
          <Alert
            type="error"
            showIcon
            message={mutation.error.message}
            className="form-alert"
          />
        )}
        <Form
          form={form}
          layout="vertical"
          onValuesChange={() => setChanged(true)}
          onFinish={(values) => mutation.mutate(values)}
          disabled={mutation.isPending}
        >
          <Form.Item
            name="name"
            label="课题名称"
            rules={[
              { required: true, whitespace: true, message: "请输入课题名称" },
            ]}
          >
            <Input
              placeholder="例如：可复用净水材料的筛选与验证"
              maxLength={160}
            />
          </Form.Item>
          <Form.Item name="description" label="课题简介">
            <Input.TextArea
              rows={2}
              placeholder="研究背景，以及你希望解决的问题"
              maxLength={10000}
            />
          </Form.Item>
          <Form.Item name="goal" label="研究目标">
            <Input.TextArea
              rows={3}
              placeholder="这项研究希望回答什么？"
              maxLength={10000}
            />
          </Form.Item>
          <Form.Item name="criteria" label="评价标准">
            <Input.TextArea
              rows={2}
              placeholder="用什么指标或证据判断进展？"
              maxLength={10000}
            />
          </Form.Item>
          <Form.Item name="status" label="课题状态">
            <Select options={projectStatuses.slice(1)} />
          </Form.Item>
          <div className="form-footer">
            <Button onClick={close}>取消</Button>
            <Button
              type="primary"
              htmlType="submit"
              loading={mutation.isPending}
            >
              {project ? "保存修改" : "创建课题"}
            </Button>
          </div>
        </Form>
      </Modal>
      <Modal
        title="放弃本次修改？"
        open={confirmClose}
        onCancel={() => setConfirmClose(false)}
        onOk={() => {
          setConfirmClose(false);
          onClose();
        }}
        okText="放弃修改"
        cancelText="继续编辑"
      >
        <p>本次填写的课题内容尚未保存。</p>
      </Modal>
    </>
  );
}

export default function ProjectsPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState(false);
  const result = useQuery({
    queryKey: ["projects", q, status],
    queryFn: () => api<Project[]>("/projects" + params({ q, status })),
  });
  return (
    <>
      <PageTitle
        eyebrow="RESEARCH PROJECTS"
        title="我的课题"
        description="选择课题，记录实验并查看 3D 思维链与价值评分。"
        action={
          <Button
            type="primary"
            icon={<Plus size={16} />}
            onClick={() => setOpen(true)}
          >
            新建课题
          </Button>
        }
      />
      <div className="filter-bar">
        <Input
          aria-label="搜索课题"
          prefix={<Search size={17} />}
          placeholder="搜索课题名称或研究目标"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          allowClear
        />
        <Select
          aria-label="课题状态筛选"
          value={status}
          onChange={setStatus}
          options={projectStatuses}
        />
        <span className="result-count">
          {result.data?.length ?? "—"} 项课题
        </span>
      </div>
      {result.isPending ? (
        <Loading />
      ) : result.isError ? (
        <Failure error={result.error} retry={result.refetch} />
      ) : result.data.length ? (
        <div className="project-grid">
          {result.data.map((project, index) => (
            <Link
              className="project-card card"
              to={"/projects/" + project.id}
              key={project.id}
            >
              <div className="project-top">
                <span className={"project-icon tone-" + (index % 4)}>
                  <FolderOpen size={24} strokeWidth={1.4} />
                </span>
                <Status value={project.status} />
              </div>
              <h2>{project.name}</h2>
              <p>
                {project.description ||
                  project.goal ||
                  "从日常实验中积累观察与证据。"}
              </p>
              <div className="project-goal">
                <Target size={15} />
                <span>{project.goal || "研究目标"}</span>
              </div>
              <div className="project-bottom">
                <span>{formatDate(project.updated_at)} 更新</span>
                <ArrowUpRight size={19} />
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="card">
          <Empty
            title={q || status ? "没有找到相关课题" : "从一个好问题开始"}
            description={
              q || status
                ? "试试调整关键词或筛选条件。"
                : "创建课题，逐步积累你的研究目标、实验和发现。"
            }
          />
          {!q && !status && (
            <div className="empty-action">
              <Button
                type="primary"
                onClick={() => setOpen(true)}
                icon={<Plus size={15} />}
              >
                创建第一个课题
              </Button>
            </div>
          )}
        </div>
      )}
      <ProjectModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function ProjectDetailPage() {
  const { id } = useParams();
  const result = useQuery({
    queryKey: ["project", id],
    queryFn: () => api<Project>("/projects/" + id),
  });
  if (result.isPending) return <Loading />;
  if (result.isError)
    return <Failure error={result.error} retry={result.refetch} />;
  return <ProjectSpace key={id} project={result.data} />;
}

function ProjectSpace({ project }: { project: Project }) {
  const [url, setUrl] = useSearchParams();
  const [edit, setEdit] = useState(false);
  const [tab, setTab] = useState(url.get("tab") || "overview");
  const focus = url.get("record");
  function setFocus(id: string) {
    const next = new URLSearchParams(url);
    next.set("record", id);
    next.delete("tab");
    // The continuation link must already target this node on the next click.
    setUrl(next, { replace: true, preventScrollReset: true, flushSync: true });
  }
  const [paperId, setPaperId] = useState<string>();
  const library = usePapers(project.id);
  const evidence = useEvidence(project.id);
  const papers = library.data ?? [];
  const insights = useInsights(project.id);
  const items = insights.data?.items || [];
  const selected = items.find((item) => item.record_id === focus) ?? items[0];
  const isOverview = tab === "overview";
  const section =
    tab === "questions" ? "thoughts" : tab === "methods" ? "conditions" : null;
  const rows = section
    ? items.filter((item) => item.excerpts?.[section] || item[section].trim())
    : items;

  function changeTab(key: string) {
    setTab(key);
    const next = new URLSearchParams(url);
    if (key === "overview") next.delete("tab");
    else next.set("tab", key);
    setUrl(next, { replace: true, preventScrollReset: true });
  }

  function focusRecord(id: string) {
    setFocus(id);
    setTab("overview");
    requestAnimationFrame(() =>
      document
        .getElementById("project-chain")
        ?.scrollIntoView({ block: "nearest" }),
    );
  }

  return (
    <div className="project-space">
      <Link className="back-link" to="/projects">
        <ArrowLeft size={15} />
        全部课题
      </Link>
      <div className="project-heading">
        <h1>{project.name}</h1>
        <Status value={project.status} />
        <Button
          icon={<Pencil size={15} />}
          type="text"
          onClick={() => setEdit(true)}
        >
          编辑课题
        </Button>
      </div>
      {project.description && (
        <p className="project-about">{project.description}</p>
      )}
      <div className="project-tabs" role="tablist" aria-label="课题内容">
        {[
          { key: "overview", label: "课题概览" },
          { key: "experiments", label: "实验与计划 · " + items.length },
          { key: "literature", label: "文献库 · " + papers.length },
          { key: "questions", label: "研究问题与判断" },
          { key: "methods", label: "方法与经验" },
          { key: "calculations", label: "原表复算" },
        ].map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => changeTab(key)}
            onKeyDown={(event) => {
              const button = event.currentTarget;
              const next =
                event.key === "ArrowRight"
                  ? (button.nextElementSibling ??
                    button.parentElement?.firstElementChild)
                  : event.key === "ArrowLeft"
                    ? (button.previousElementSibling ??
                      button.parentElement?.lastElementChild)
                    : undefined;
              if (next instanceof HTMLButtonElement) {
                next.focus();
                next.click();
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div hidden={tab === "literature" || tab === "calculations" || !!section}>
        <QuickEntry
          projectId={project.id}
          onCreated={(record) => focusRecord(record.id)}
        />
      </div>
      <PaperDrawer
        paper={papers.find((paper) => paper.id === paperId)}
        projectId={project.id}
        records={items}
        evidence={evidence.data?.items || []}
        onClose={() => setPaperId(undefined)}
      />
      {tab === "questions" && <ResearchState projectId={project.id} />}
      {(tab === "questions" || tab === "methods") && (
        <Decisions key={tab} projectId={project.id} section={tab} />
      )}
      {tab === "calculations" ? (
        <Calculations projectId={project.id} />
      ) : tab === "literature" ? (
        <ProjectLibrary projectId={project.id} onPaper={setPaperId} />
      ) : insights.isPending ? (
        <Loading />
      ) : insights.isError ? (
        <Failure error={insights.error} retry={insights.refetch} />
      ) : (
        <>
          {isOverview && (
            <section id="project-chain">
              <CardTitle
                icon={GitBranch}
                title="3D 思维链"
                extra={
                  <button
                    type="button"
                    className="open-library"
                    onClick={() => changeTab("literature")}
                  >
                    <BookOpen size={15} /> {papers.length} 篇文献 ·{" "}
                    {items.length} 条记录 <ArrowUpRight size={14} />
                  </button>
                }
              />
              <div className="insight-grid">
                <ThoughtGraph
                  project={project}
                  items={items}
                  selectedId={selected?.record_id}
                  onSelect={setFocus}
                  papers={papers}
                  evidence={evidence.data?.items || []}
                  onPaper={setPaperId}
                />
                {selected ? (
                  <ValuePanel
                    key={selected.record_id}
                    data={insights.data}
                    item={selected}
                  />
                ) : (
                  <section className="card value-start">
                    <CardTitle icon={ClipboardCheck} title="实验价值" />
                    <p>
                      写下第一条实验记录，保存后即可查看它与课题的联系和价值评分。
                    </p>
                    <p>
                      本地 Agent
                      从课题相关性、结果与证据、可复现性、解释与下一步四方面评估。你可以随时改分，校准本课题的评分权重。
                    </p>
                  </section>
                )}
              </div>
              {selected && !!papers.length && (
                <RecordLiterature
                  key={selected.record_id}
                  projectId={project.id}
                  recordId={selected.record_id}
                  onLibrary={() => changeTab("literature")}
                />
              )}
            </section>
          )}
          <section className="project-log">
            <CardTitle
              icon={BookOpen}
              title={
                section === "thoughts"
                  ? "想法与解释"
                  : section === "conditions"
                    ? "实验条件与方法"
                    : "课题实验记录"
              }
              extra={
                <Link
                  className="graph-link"
                  to={"/records/new?project=" + project.id}
                >
                  <Plus size={16} />
                  记录实验
                </Link>
              }
            />
            {rows.length ? (
              rows.map((item) => (
                <div
                  className={
                    "project-line" +
                    (isOverview && selected?.record_id === item.record_id
                      ? " selected"
                      : "")
                  }
                  key={item.record_id}
                >
                  <Link className="row-main" to={"/records/" + item.record_id}>
                    <h3>{item.title}</h3>
                    <p>
                      {item.experiment_date} ·{" "}
                      {section
                        ? item.excerpts?.[section] || item[section]
                        : item.results ||
                          item.plain_text ||
                          item.conditions ||
                          "实验记录"}
                    </p>
                  </Link>
                  <Status value={item.status} />
                  <button
                    type="button"
                    onClick={() => focusRecord(item.record_id)}
                    aria-label={
                      "查看评分 " + item.title + " " + item.score + " 分"
                    }
                  >
                    <span>
                      {item.manual_score === null ? "Agent" : "我的评分"}
                    </span>
                    <strong>{item.score} 分</strong>
                    <ArrowUpRight size={14} />
                  </button>
                </div>
              ))
            ) : (
              <p className="muted">
                {section
                  ? "还没有填写此项的记录。"
                  : "你也可以点击“记录实验”进入完整编辑器。"}
              </p>
            )}
          </section>
        </>
      )}
      {isOverview && (
        <>
          <div className="two-columns project-context">
            <section className="card">
              <CardTitle icon={Target} title="研究目标" />
              <p className="long-text">
                {project.goal || "编辑课题，添加研究目标。"}
              </p>
              <CardTitle icon={ClipboardCheck} title="评价标准" />
              <p className="long-text">
                {project.criteria || "添加评价指标和判定条件。"}
              </p>
            </section>
            <TrackingCard project={project} />
          </div>
          <DecisionNotices projectId={project.id} />
          <NotificationPanel projectId={project.id} />
        </>
      )}
      <ProjectModal
        open={edit}
        onClose={() => setEdit(false)}
        project={project}
      />
    </div>
  );
}
