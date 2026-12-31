import { useState } from "react";
import { App, Alert, Button, Drawer, InputNumber, Modal, Slider } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChartNoAxesColumn,
  FileSpreadsheet,
  GitBranch,
  PencilLine,
  SlidersHorizontal,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError, api, write, type RecordItem } from "./api";
import { ContentPreview } from "./record-content";
import { Failure, Loading } from "./components";
import {
  factors,
  useInsights,
  type Insights,
  type ScoredRecord,
} from "./insights-api";

export function RecordValue({
  projectId,
  recordId,
}: {
  projectId: string;
  recordId: string;
}) {
  const result = useInsights(projectId);
  const item = result.data?.items.find((row) => row.record_id === recordId);
  return result.data && item ? (
    <ValuePanel data={result.data} item={item} compact />
  ) : null;
}

export function ValuePanel({
  data,
  item,
  compact = false,
}: {
  data: Insights;
  item: ScoredRecord;
  compact?: boolean;
}) {
  const [details, setDetails] = useState(false);
  const [edit, setEdit] = useState<{
    model: Insights;
    record: ScoredRecord;
    score: number;
  }>();
  const client = useQueryClient();
  const { message } = App.useApp();
  const key = ["insights", data.project_id];
  const correction = useMutation({
    networkMode: "always",
    mutationFn: (change: NonNullable<typeof edit>) =>
      write<Insights>(
        "/projects/" +
          change.model.project_id +
          "/insights/" +
          change.record.record_id,
        "PATCH",
        {
          score: change.score,
          expected_version: change.record.record_version,
          expected_project_version: change.model.project_version,
          expected_model_version: change.model.model_version,
        },
      ),
    onSuccess: async (updated) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, updated);
      setEdit(undefined);
      message.success("已保存评分，并重新校准本课题的评估模型");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        client.invalidateQueries({ queryKey: key });
        client.invalidateQueries({ queryKey: ["project", data.project_id] });
      }
    },
  });
  const manual = item.manual_score !== null;
  const dimensions = Object.keys(factors) as (keyof typeof factors)[];
  const weight = (key: keyof typeof factors) =>
    Number((data.weights[key] * 100).toFixed(2)) + "%";
  return (
    <section
      className={"card value-panel" + (compact ? " compact" : "")}
      aria-label="实验价值"
    >
      <header>
        <h2>
          <ChartNoAxesColumn size={18} />
          实验价值
        </h2>
        <Button
          type="text"
          size="small"
          icon={<SlidersHorizontal size={14} />}
          onClick={() => setDetails(true)}
        >
          评分依据
        </Button>
      </header>
      {!compact && (
        <Link className="score-title" to={"/records/" + item.record_id}>
          {item.title} <ArrowUpRight size={15} />
        </Link>
      )}
      <div className="score-total">
        <div className="score-gauge">
          {!compact && (
            <svg viewBox="0 0 104 104" aria-hidden="true">
              <circle cx="52" cy="52" r="48" stroke="var(--line)" />
              <circle
                cx="52"
                cy="52"
                r="48"
                stroke="var(--accent)"
                pathLength={100}
                strokeDasharray={item.score + " 100"}
                strokeLinecap="round"
              />
            </svg>
          )}
          <strong aria-label="当前价值分">{item.score}</strong>
          <span> / 100</span>
        </div>
        <Button
          size="small"
          icon={<PencilLine size={14} />}
          onClick={() => {
            correction.reset();
            setEdit({ model: data, record: item, score: item.score });
          }}
        >
          修改评分
        </Button>
      </div>
      <div className="score-source">
        {manual ? (
          <>
            我的评分 · 初评 {item.original_agent_score} · 当前预测{" "}
            {item.agent_score}
          </>
        ) : (
          "本地 Agent 评估"
        )}
      </div>
      {!compact && (
        <div className="factor-list">
          {dimensions.map((key) => (
            <div className="factor-line" key={key}>
              <span>{factors[key]}</span>
              <div>
                <i style={{ width: item.factors[key] + "%" }} />
              </div>
              <strong>{item.factors[key]}</strong>
            </div>
          ))}
        </div>
      )}
      {compact ? (
        <Link
          className="graph-link"
          to={"/projects/" + data.project_id + "?record=" + item.record_id}
        >
          查看 3D 思维链 <ArrowUpRight size={14} />
        </Link>
      ) : (
        <div className="score-meta">
          <span>课题模型 v{data.model_version}</span>
          <span>记录版本 {item.record_version}</span>
        </div>
      )}
      {!compact && <RecordSource data={data} item={item} />}
      <Modal
        open={details}
        title="评分依据与权重"
        width={560}
        footer={null}
        onCancel={() => setDetails(false)}
      >
        <p className="model-note">
          本地 Agent
          根据记录与课题的关键词、实验条件、结果和计划计算各项得分。评分供回顾时参考，不能证明实验结论成立。
        </p>
        {dimensions.map((key, index) => (
          <div className="factor-detail" key={key}>
            <h3>
              {factors[key]} · {item.factors[key]} 分{" "}
              <span>权重 {weight(key)}</span>
            </h3>
            <p>{item.reasons[index]}</p>
          </div>
        ))}
        <p className="model-note">
          课题模型 v{data.model_version} · 校准值 {Number(data.bias.toFixed(2))}{" "}
          · 当前预测 {item.agent_score} 分。
          各项按权重相加再校准，缺少全部线索时记为 0
          分。改分只影响本课题，实质修改记录后会重新评估。
        </p>
      </Modal>
      <Modal
        open={!!edit}
        title="修改评分"
        okText="保存并校准"
        cancelText="取消"
        okButtonProps={{
          disabled:
            !edit ||
            edit.score === edit.record.score ||
            !Number.isInteger(edit.score) ||
            edit.score < 0 ||
            edit.score > 100,
        }}
        confirmLoading={correction.isPending}
        onCancel={() => !correction.isPending && setEdit(undefined)}
        onOk={() => edit && correction.mutate(edit)}
      >
        {edit && (
          <>
            <p className="model-note">
              {edit.record.title} · 当前 {edit.record.score} 分
            </p>
            <div className="score-control">
              <Slider
                disabled={correction.isPending}
                min={0}
                max={100}
                value={edit.score}
                onChange={(score) => setEdit({ ...edit, score })}
              />
              <InputNumber
                aria-label="我的评分"
                disabled={correction.isPending}
                min={0}
                max={100}
                precision={0}
                value={edit.score}
                onChange={(score) =>
                  score !== null && setEdit({ ...edit, score })
                }
              />
            </div>
            <p className="model-note">
              保存后，本课题将根据你的评分重新计算权重，其他记录和今后的推荐分也会更新。实验原文不会被改动。
            </p>
            {correction.error && (
              <Alert type="error" showIcon message={correction.error.message} />
            )}
          </>
        )}
      </Modal>
    </section>
  );
}

function RecordSource({ data, item }: { data: Insights; item: ScoredRecord }) {
  const [open, setOpen] = useState(false);
  const id = item.record_id;
  const result = useQuery({
    queryKey: ["record", id],
    queryFn: () => api<RecordItem>("/records/" + id),
    enabled: open,
  });
  const sources = data.items.filter((row) =>
    item.predecessor_ids?.includes(row.record_id),
  );
  return (
    <>
      <div className="source-actions">
        <Button
          icon={<FileSpreadsheet size={16} />}
          onClick={() => setOpen(true)}
        >
          完整记录与数据
        </Button>
        <Link to={"/records/new?project=" + data.project_id + "&from=" + id}>
          <GitBranch size={15} />
          接续实验
        </Link>
      </div>
      <Drawer
        title="完整记录与数据"
        open={open}
        width="min(900px,100vw)"
        onClose={() => setOpen(false)}
      >
        {result.isPending ? (
          <Loading />
        ) : result.isError ? (
          <Failure error={result.error} retry={result.refetch} />
        ) : (
          <article className="template-sheet source-sheet">
            <header>
              <span>
                {item.experiment_date} · 版本 {result.data.version}
              </span>
              <Link to={"/records/" + id}>
                编辑记录 <ArrowUpRight size={14} />
              </Link>
            </header>
            <h2>{item.title}</h2>
            {sources.length > 0 && (
              <div className="source-refs">
                前序记录{" "}
                {sources.map((row) => (
                  <Link key={row.record_id} to={"/records/" + row.record_id}>
                    {row.title}
                  </Link>
                ))}
              </div>
            )}
            <div className="template-fields">
              <ContentPreview value={result.data} />
            </div>
          </article>
        )}
      </Drawer>
    </>
  );
}
