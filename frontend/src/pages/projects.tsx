import { useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, Modal, Select, Tabs, message } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CircleHelp,
  ClipboardCheck,
  FlaskConical,
  FolderOpen,
  GitBranch,
  Leaf,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Target,
} from "lucide-react";
import {
  api,
  formatDate,
  params,
  write,
  type Project,
  type RecordItem,
} from "../api";
import {
  CardTitle,
  Empty,
  Failure,
  FeatureCard,
  Loading,
  PageTitle,
  Status,
} from "../components";
import { NotificationPanel, TrackingCard } from "../research";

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

function ProjectModal({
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
        title="每一个问题，都值得探索。"
        description="围绕研究目标，让实验、证据与思考逐步汇聚。"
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
  const [edit, setEdit] = useState(false);
  const [tab, setTab] = useState("overview");
  const result = useQuery({
    queryKey: ["project", id],
    queryFn: () => api<Project>("/projects/" + id),
  });
  const records = useQuery({
    queryKey: ["records", "project", id],
    queryFn: () => api<RecordItem[]>("/records" + params({ project_id: id })),
  });
  if (result.isPending) return <Loading />;
  if (result.isError)
    return <Failure error={result.error} retry={result.refetch} />;
  const project = result.data;
  const recordsArea = (
    <section className="card">
      <CardTitle
        icon={BookOpen}
        title="课题实验记录"
        extra={
          <Link to={"/records/new?project=" + id}>
            <Button icon={<Plus size={15} />}>记录实验</Button>
          </Link>
        }
      />
      {records.isPending ? (
        <Loading />
      ) : records.isError ? (
        <Failure error={records.error} retry={records.refetch} />
      ) : records.data.length ? (
        <div className="recent-records">
          {records.data.map((record) => (
            <Link
              className="record-row"
              to={"/records/" + record.id}
              key={record.id}
            >
              <span className="row-icon">
                <BookOpen size={19} />
              </span>
              <div className="row-main">
                <h3>{record.title}</h3>
                <p>
                  {record.experiment_date} · {record.excerpt || "实验记录"}
                </p>
              </div>
              <Status value={record.status} />
              <ArrowUpRight size={16} />
            </Link>
          ))}
        </div>
      ) : (
        <Empty
          title="在这里积累课题的第一条证据"
          to={"/records/new?project=" + id}
          action="记录一次实验"
        />
      )}
    </section>
  );
  return (
    <>
      <Link className="back-link" to="/projects">
        <ArrowLeft size={15} />
        全部课题
      </Link>
      <PageTitle
        eyebrow="RESEARCH PROJECT"
        title={project.name}
        description={project.description}
        action={
          <Button icon={<Pencil size={15} />} onClick={() => setEdit(true)}>
            编辑课题
          </Button>
        }
      />
      <div className="detail-meta">
        <Status value={project.status} />
        <span>建立于 {formatDate(project.created_at)}</span>
        <span>{records.data?.length ?? "—"} 条实验记录</span>
      </div>
      <TrackingCard project={project} />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: "overview", label: "课题概览" },
          { key: "experiments", label: "实验与计划" },
          { key: "questions", label: "研究问题与判断" },
          { key: "methods", label: "方法与经验" },
        ]}
      />
      {tab === "overview" && (
        <>
          <div className="two-columns">
            <section className="card goal-card">
              <CardTitle icon={Target} title="研究目标" />
              <p className="long-text">
                {project.goal || "从这个课题中，你希望找到怎样的答案？"}
              </p>
            </section>
            <section className="card">
              <CardTitle icon={ClipboardCheck} title="评价标准" />
              <p className="long-text">
                {project.criteria || "记录用来评价实验结果的指标与条件。"}
              </p>
            </section>
          </div>
          <div className="detail-columns">
            <div>{recordsArea}</div>
            <NotificationPanel projectId={project.id} />
          </div>
        </>
      )}
      {tab === "experiments" && (
        <>
          {recordsArea}
          <div className="two-columns spaced">
            <FeatureCard icon={FlaskConical} title="验证计划" tall />
            <FeatureCard icon={GitBranch} title="实验流程" tall />
          </div>
        </>
      )}
      {tab === "questions" && (
        <div className="two-columns">
          <FeatureCard icon={CircleHelp} title="待验证的研究问题" tall />
          <FeatureCard icon={GitBranch} title="判断与证据" tall />
          <FeatureCard icon={ClipboardCheck} title="验证结果" />
          <FeatureCard icon={Target} title="影响复查" />
        </div>
      )}
      {tab === "methods" && (
        <div className="two-columns">
          <FeatureCard icon={Leaf} title="研究方法" tall />
          <FeatureCard icon={Sparkles} title="已积累的经验" tall />
        </div>
      )}
      <ProjectModal
        open={edit}
        onClose={() => setEdit(false)}
        project={project}
      />
    </>
  );
}
