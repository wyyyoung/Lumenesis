import { useRef, useState, type ComponentProps } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  Popconfirm,
  Tag,
  message,
} from "antd";
import { Link } from "react-router-dom";
import { api, formatDate, write } from "./api";
import { CalculationSource } from "./calculations";
import { Failure, Loading } from "./components";
import { DesignButton } from "./decisions";

type Evidence = {
  index: number;
  title: string;
  record_id: string;
  version: number;
  role: string;
  quote: string;
  calculation?: ComponentProps<typeof CalculationSource>["result"];
};
type Origin = {
  title: string;
  reason: string;
  limitations: string;
  suggestion: string;
  question: string;
  evidence: Evidence[];
  desired: string[];
};
type Saved = Pick<Origin, "question" | "desired" | "evidence"> & {
  id: string;
  version: number;
  notification_id: string;
  status: "active" | "withdrawn" | "resolved";
  created_at: string;
  plans: {
    id: string;
    version: number;
    confirmed: boolean;
    question_version: number;
  }[];
  matches: {
    current_id: string;
    current_version: number;
    title: string;
    missing: string[];
  }[];
};
type Props = { projectId: string; notificationId: string };
const path = (projectId: string) => "/projects/" + projectId + "/questions";
const labels = { active: "待验证", resolved: "已解决", withdrawn: "已撤回" };

function useSave(projectId: string, done?: () => void) {
  const client = useQueryClient();
  const retry = useRef({ body: "", id: "" });
  return useMutation({
    mutationFn: (data: object) => {
      const body = JSON.stringify(data);
      if (retry.current.body !== body)
        retry.current = { body, id: crypto.randomUUID() };
      return write(path(projectId), "POST", {
        ...data,
        request_id: retry.current.id,
      });
    },
    onSuccess: () => {
      for (const queryKey of [
        ["questions", projectId],
        ["decisions", projectId],
        ["research"],
      ])
        client.invalidateQueries({ queryKey });
      message.success("研究问题已更新，可在“研究问题与判断”中查看。");
      done?.();
    },
    onError: (error) => message.error(error.message),
  });
}

function Citation({
  projectId,
  refItem,
}: {
  projectId: string;
  refItem: Evidence;
}) {
  return (
    <blockquote>
      <Tag>{refItem.role}</Tag>
      <Link to={"/records/" + refItem.record_id}>
        {refItem.title} · v{refItem.version}
      </Link>
      <div>{refItem.quote}</div>
      {refItem.calculation && (
        <CalculationSource projectId={projectId} result={refItem.calculation} />
      )}
    </blockquote>
  );
}

function Editor({
  projectId,
  notificationId,
  item,
  close,
}: Props & { item?: Saved; close: () => void }) {
  const preview = useQuery({
    queryKey: ["questions", projectId, "origin", notificationId],
    queryFn: () => api<Origin>(path(projectId) + "/origin/" + notificationId),
    gcTime: 0,
  });
  const save = useSave(projectId, close);
  const [text, setText] = useState(item?.question);
  const [terms, setTerms] = useState(item?.desired.join("、"));
  const [selection, select] = useState(item?.evidence.map((e) => e.index));
  const source = preview.data;
  const question = text ?? source?.question ?? "";
  const desired = terms ?? source?.desired.join("、") ?? "";
  const indices = selection ?? source?.evidence.map((e) => e.index) ?? [];
  return (
    <Modal
      open
      width={660}
      title={item ? "编辑研究问题" : "保存为研究问题"}
      okText="确认保存"
      onCancel={close}
      confirmLoading={save.isPending}
      okButtonProps={{
        disabled: preview.isError || !indices.length || !question.trim(),
      }}
      onOk={() =>
        save.mutate({
          id: item?.id,
          expected_version: item?.version ?? 0,
          notification_id: notificationId,
          question,
          desired: desired
            .split(/[，,、；;\n]+/)
            .map((x) => x.trim())
            .filter(Boolean),
          indices,
        })
      }
    >
      {preview.isError && (
        <Failure error={preview.error} retry={preview.refetch} />
      )}
      {preview.isPending && <Loading />}
      {source && (
        <div className="rs-body">
          <label>
            研究问题
            <Input.TextArea
              value={question}
              maxLength={2000}
              rows={3}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p>
            确认后加入本人保存的问题。仅在本课题开启跟进时，系统才会自动核对后续相关计划。
          </p>
          <label>
            待核对的对照或指标
            <Input
              value={desired}
              onChange={(e) => setTerms(e.target.value)}
              placeholder="选填，按计划中的名称填写，多项用顿号分隔"
            />
          </label>
          <p>请检查预填项，删去与本问题无关的内容。最多 12 项。</p>
          <strong>来源发现 · {source.title}</strong>
          <p>{source.reason}</p>
          <p>限制 · {source.limitations}</p>
          <p>建议 · {source.suggestion}</p>
          <strong>选择依据 · 至少一项</strong>
          {source.evidence.map((ref) => (
            <div key={ref.index}>
              <Checkbox
                checked={indices.includes(ref.index)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...indices, ref.index]
                      : indices.filter((i) => i !== ref.index),
                  )
                }
              >
                引用依据 {ref.index + 1}
              </Checkbox>
              <Citation projectId={projectId} refItem={ref} />
            </div>
          ))}
          {save.isError && <Alert type="error" message={save.error.message} />}
        </div>
      )}
    </Modal>
  );
}

export function SaveQuestionButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>保存为研究问题</Button>
      {open && <Editor {...props} close={() => setOpen(false)} />}
    </>
  );
}

export function SavedQuestions({ projectId }: { projectId: string }) {
  const [item, edit] = useState<Saved>();
  const saved = useQuery({
    queryKey: ["questions", projectId],
    queryFn: () => api<Saved[]>(path(projectId)),
  });
  const save = useSave(projectId);
  if (saved.isError)
    return <Failure error={saved.error} retry={saved.refetch} />;
  if (saved.isPending) return <Loading />;
  return (
    <>
      <h3>本人保存的问题 · {saved.data.length}</h3>
      {!saved.data.length && (
        <p>在发现详情中选择“保存为研究问题”，确认后可在这里继续跟进。</p>
      )}
      {saved.data.map((q) => {
        const active = q.status === "active";
        const design = {
          projectId,
          questionId: q.id,
          questionVersion: q.version,
          questionText: q.question,
        };
        return (
          <details id={"question-" + q.id} key={q.id}>
            <summary>
              <Tag color={active ? "blue" : undefined}>{labels[q.status]}</Tag>
              {q.question}
            </summary>
            <p>
              本人保存 · v{q.version} · {formatDate(q.created_at, true)}
            </p>
            {!!q.desired.length && <p>待核对 · {q.desired.join("、")}</p>}
            {q.evidence.length ? (
              <details>
                <summary>查看依据 · {q.evidence.length}</summary>
                {q.evidence.map((ref) => (
                  <Citation
                    key={ref.index}
                    projectId={projectId}
                    refItem={ref}
                  />
                ))}
              </details>
            ) : (
              <p>来源或授权已变化，仅保留问题原文。请核对最新发现。</p>
            )}
            {q.plans.map((p) => {
              const anchor = "plan-" + p.id + "-" + p.version;
              return (
                <p key={anchor}>
                  <a
                    href={"#" + anchor}
                    onClick={() => {
                      const node = document.getElementById(anchor);
                      if (node instanceof HTMLDetailsElement) node.open = true;
                    }}
                  >
                    问题 v{p.question_version} ·{" "}
                    {p.confirmed ? "已确认方案" : "方案草稿"} v{p.version}
                  </a>
                </p>
              );
            })}
            {q.matches.map((m) => (
              <blockquote key={m.current_id}>
                相关计划 ·{" "}
                <Link to={"/records/" + m.current_id}>
                  {m.title} · v{m.current_version}
                </Link>
                {!!m.missing.length && (
                  <p>计划中待核对 · {m.missing.join("、")}</p>
                )}
                <DesignButton
                  {...design}
                  originalId={m.current_id}
                  originalVersion={m.current_version}
                />
              </blockquote>
            ))}
            {active && !!q.evidence.length && (
              <>
                <Button onClick={() => edit(q)}>编辑问题</Button>
                <DesignButton {...design} />
              </>
            )}
            {active &&
              (["resolved", "withdrawn"] as const).map((status) => {
                const action =
                  status === "resolved" ? "标记已解决" : "撤回问题";
                return (
                  <Popconfirm
                    key={status}
                    title={action + "后将停止跟进这个问题，是否继续？"}
                    onConfirm={() =>
                      save.mutateAsync({
                        id: q.id,
                        expected_version: q.version,
                        status,
                      })
                    }
                  >
                    <Button disabled={save.isPending}>{action}</Button>
                  </Popconfirm>
                );
              })}
          </details>
        );
      })}
      {item && (
        <Editor
          projectId={projectId}
          notificationId={item.notification_id}
          item={item}
          close={() => edit(undefined)}
        />
      )}
    </>
  );
}
