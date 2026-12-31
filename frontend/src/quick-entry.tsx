import { useState } from "react";
import { flushSync } from "react-dom";
import { Alert, App, Button, Input, Select } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, SlidersHorizontal } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  api,
  emptyDocument,
  today,
  write,
  type Document,
  type LabField,
  type Project,
  type RecordItem,
} from "./api";
import { Failure, RichEditor, UnsavedGuard } from "./components";
import { LabFields, firstAnswer, invalidNumber } from "./lab-fields";
import { Predecessors } from "./predecessors";
import { kinds, sections } from "./record-content";
import { TemplateActions } from "./record-templates";
import "./quick-entry.css";

function blank() {
  return {
    title: "",
    experiment_date: today(),
    fields: [] as LabField[],
    predecessor_ids: [] as string[],
    kind: "experiment",
    body: emptyDocument,
    conditions: "",
    results: "",
    thoughts: "",
    next_steps: "",
  };
}

function bodyText(node: Document): string {
  if (node.type === "text") return node.text || "";
  if (node.type === "hardBreak") return "\n";
  const text = node.content?.map(bodyText).join("") || "";
  return ["paragraph", "heading", "codeBlock"].includes(node.type)
    ? text + "\n"
    : text;
}

export function QuickEntry({
  projectId,
  onCreated,
}: {
  projectId?: string;
  onCreated?: (record: RecordItem) => void;
}) {
  const [draft, setDraft] = useState(blank);
  const [project, setProject] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const { message } = App.useApp();
  const client = useQueryClient();
  const navigate = useNavigate();
  const projects = useQuery({
    queryKey: ["projects"],
    enabled: !projectId,
    queryFn: () => api<Project[]>("/projects"),
  });
  const target = projectId || project || null;
  const body = bodyText(draft.body).trim();
  const content =
    body ||
    sections.map(([key]) => draft[key].trim()).find(Boolean) ||
    firstAnswer(draft.fields);
  const fallback = Array.from(content?.split(/\r?\n/, 1)[0] || "")
    .slice(0, 200)
    .join("");

  const save = useMutation({
    networkMode: "always",
    mutationFn: () =>
      write<RecordItem>("/records", "POST", {
        ...draft,
        title: draft.title.trim() || fallback,
        project_id: target,
        request_id: requestId,
      }),
    async onSuccess(record) {
      client.setQueryData(["record", record.id], record);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["dashboard"] }),
        client.invalidateQueries({ queryKey: ["records"] }),
        client.invalidateQueries({ queryKey: ["insights", record.project_id] }),
        client.invalidateQueries({
          queryKey: ["literature", record.project_id, "evidence"],
        }),
      ]);
    },
  });

  function submit() {
    if (save.isPending || !content) return;
    if (!draft.experiment_date) {
      setExpanded(true);
      message.warning("请选择实验日期");
      return;
    }
    const bad = invalidNumber(draft.fields);
    if (bad) {
      setExpanded(true);
      message.warning("请在「" + bad.label + "」填写有效数值。");
      return;
    }
    save.mutate(undefined, {
      onSuccess(record) {
        flushSync(() => {
          setDraft(blank());
          setExpanded(false);
          setEditorKey((key) => key + 1);
          setRequestId(crypto.randomUUID());
        });
        message.success("已保存为草稿");
        if (onCreated) onCreated(record);
        else
          navigate(
            record.project_id
              ? "/projects/" + record.project_id + "?record=" + record.id
              : "/records/" + record.id,
          );
      },
    });
  }

  return (
    <section className="quick-entry" aria-label="快速记录实验">
      <UnsavedGuard
        dirty={
          !!(
            content ||
            draft.title.trim() ||
            draft.fields.length ||
            draft.predecessor_ids.length
          )
        }
      />
      <div className="quick-body">
        {!body &&
          draft.body.content?.length === 1 &&
          !draft.body.content[0].content?.length && (
            <span className="quick-placeholder">
              写下实验过程、观察结果或新的想法…
            </span>
          )}
        <RichEditor
          key={editorKey}
          value={draft.body}
          readOnly={save.isPending}
          onChange={(body) => setDraft((prev) => ({ ...prev, body }))}
        />
      </div>
      {expanded && (
        <fieldset className="quick-fields" disabled={save.isPending}>
          <label>
            记录标题
            <Input
              aria-label="记录标题"
              placeholder={fallback || "留空时使用正文首行"}
              maxLength={200}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            记录类型
            <Select
              aria-label="记录类型"
              value={draft.kind}
              options={kinds}
              disabled={save.isPending}
              onChange={(kind) => setDraft({ ...draft, kind })}
            />
          </label>
          <label>
            实验日期
            <Input
              aria-label="实验日期"
              type="date"
              value={draft.experiment_date}
              onChange={(e) =>
                setDraft({ ...draft, experiment_date: e.target.value })
              }
            />
          </label>
          {sections.map(([key, label, placeholder]) => (
            <label key={key}>
              {label}
              <Input.TextArea
                aria-label={label}
                value={draft[key]}
                maxLength={30000}
                placeholder={placeholder}
                autoSize={{ minRows: 2, maxRows: 5 }}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
      )}
      {expanded && target && (
        <Predecessors
          projectId={target}
          value={draft.predecessor_ids}
          disabled={save.isPending}
          onChange={(predecessor_ids) =>
            setDraft((prev) => ({ ...prev, predecessor_ids }))
          }
        />
      )}
      {expanded && (
        <LabFields
          fields={draft.fields}
          disabled={save.isPending}
          onChange={(fields) => setDraft((prev) => ({ ...prev, fields }))}
        />
      )}
      {!projectId && projects.isError && (
        <Failure error={projects.error} retry={projects.refetch} />
      )}
      {save.error && (
        <Alert
          type="error"
          showIcon
          message={save.error.message}
          action={
            <Button onClick={submit} disabled={!content}>
              重试保存
            </Button>
          }
        />
      )}
      <div className="quick-footer">
        <div className="quick-actions">
          <TemplateActions
            value={draft}
            projectName={
              projectId
                ? client.getQueryData<Project>(["project", projectId])?.name ||
                  "当前课题"
                : projects.data?.find((item) => item.id === project)?.name ||
                  "独立记录"
            }
            disabled={save.isPending}
            onApply={(content) => {
              setDraft((prev) => ({ ...prev, ...content }));
              setEditorKey((key) => key + 1);
              setExpanded(true);
            }}
          />
          <Button
            size="small"
            aria-expanded={expanded}
            icon={<SlidersHorizontal size={14} />}
            onClick={() => setExpanded(!expanded)}
          >
            实验信息
          </Button>
        </div>
        {!projectId && (
          <Select
            aria-label="所属课题"
            className="quick-project"
            loading={projects.isFetching}
            disabled={save.isPending}
            value={project}
            options={[
              { value: "", label: "独立记录" },
              ...(projects.data || []).map(({ id, name }) => ({
                value: id,
                label: name,
              })),
            ]}
            onChange={(id) => {
              setProject(id);
              setDraft((prev) => ({ ...prev, predecessor_ids: [] }));
            }}
          />
        )}
        <div className="quick-submit">
          <span>{target ? "存草稿 · 本地评估" : "保存草稿"}</span>
          <Button
            type="primary"
            shape="circle"
            aria-label={target ? "保存并评估" : "保存草稿"}
            title={target ? "保存草稿并在本地评估，不发送给模型" : "保存草稿"}
            icon={<ArrowUp size={21} />}
            loading={save.isPending}
            disabled={!content}
            onClick={submit}
          />
        </div>
      </div>
    </section>
  );
}
