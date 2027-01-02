import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Alert, Modal, Input, Select, Tag, message } from "antd";
import { History, ScanSearch } from "lucide-react";
import { Link } from "react-router-dom";
import { api, write, type RecordItem } from "./api";
import { CardTitle, Failure } from "./components";
import { SavedQuestions } from "./questions";

type Fact = {
  kind: string;
  field: string;
  quote: string;
  table?: string;
  row?: number;
};
type Entry = Pick<
  RecordItem,
  "id" | "title" | "version" | "experiment_date" | "updated_at"
> & {
  facts: Fact[];
  objects: string[];
  question: string;
};
type Anchor = {
  record_id: string;
  version: number;
  name: string;
  field: string;
  quote: string;
};
type Relation = { id: string; source: Anchor; target: Anchor; kind: string };
type Submission = {
  record_id: string;
  version: number;
  at: string;
  goal: string;
  criteria: string;
  count: number;
};
type Clue = { record_id: string; version: number; text: string; kind: string };
type State = {
  questions: {
    question: string;
    decisions: Clue[];
    open: Clue[];
    evidence: Clue[];
  }[];
  records: Entry[];
  links: Relation[];
  history: Submission[];
  possible: string[];
  goal: string;
  criteria: string;
};
const labels: Record<string, string> = {
  title: "标题",
  plain_text: "正文与表格",
  results: "结果",
  thoughts: "想法",
  conditions: "条件",
  next_steps: "下一步",
};

function ChooseSource({
  label,
  records,
  value,
  set,
}: {
  label: string;
  records: Entry[];
  value: Anchor;
  set: (a: Anchor) => void;
}) {
  const row = records.find((r) => r.id === value.record_id);
  const fragments = row
    ? [{ field: "title", quote: row.title }, ...row.facts]
    : [];
  return (
    <fieldset>
      <legend>{label}</legend>
      <Select
        aria-label={label + "记录"}
        placeholder="选择正式记录"
        showSearch
        optionFilterProp="label"
        value={row?.id}
        options={records.map((r) => ({
          value: r.id,
          label: r.title + " · v" + r.version,
        }))}
        onChange={(id) => {
          const r = records.find((r) => r.id === id)!;
          set({
            record_id: r.id,
            version: r.version,
            name: "",
            field: "title",
            quote: r.title,
          });
        }}
      />
      {row && (
        <>
          <Select
            aria-label={label + "原句"}
            value={fragments.findIndex(
              (f) => f.field === value.field && f.quote === value.quote,
            )}
            options={fragments.map((f, i) => ({
              value: i,
              label: labels[f.field] + " · " + f.quote,
            }))}
            onChange={(i) =>
              set({
                ...value,
                field: fragments[i].field,
                quote: fragments[i].quote,
                name: "",
              })
            }
          />
          <blockquote>{value.quote}</blockquote>
          <Input
            aria-label={label + "标识"}
            placeholder="填写上方原文中的对象名或编号"
            maxLength={100}
            value={value.name}
            onChange={(e) => set({ ...value, name: e.target.value })}
          />
        </>
      )}
    </fieldset>
  );
}

function LinkEditor({
  records,
  save,
  busy,
}: {
  records: Entry[];
  save: (v: object) => void;
  busy: boolean;
}) {
  const blank = { record_id: "", version: 0, field: "", name: "", quote: "" };
  const [a, setA] = useState(blank),
    [b, setB] = useState(blank);
  const [kind, setKind] = useState("别名");
  const valid = [a, b].every(
    (end) => end.name.trim() && end.quote.includes(end.name),
  );
  return (
    <div className="rs-link">
      <p>
        分别选择两份来源，填写原文中的对象。确认后用于检索，保留手填的前序关系。
      </p>
      <ChooseSource label="起点" value={a} set={setA} records={records} />
      <Select
        aria-label="对象关系"
        value={kind}
        options={[
          "别名",
          "分装",
          "来自",
          "测量",
          "沿用",
          "用于验证",
          "技术重复",
        ].map((value) => ({ value }))}
        onChange={setKind}
      />
      <ChooseSource label="终点" value={b} set={setB} records={records} />
      <Button
        type="primary"
        disabled={!valid}
        loading={busy}
        onClick={() =>
          save({ source: a, target: b, kind, request_id: crypto.randomUUID() })
        }
      >
        确认关联
      </Button>
    </div>
  );
}

function Snapshot({
  path,
  entry,
  close,
}: {
  path: string;
  entry: Submission;
  close: () => void;
}) {
  const result = useQuery({
    queryKey: ["research", path, entry.record_id, entry.version],
    queryFn: () =>
      api<{
        sources: RecordItem[];
        unavailable: number;
        project: { focus: string };
      }>(path + "/" + entry.record_id + "/" + entry.version),
  });
  return (
    <Modal
      open
      onCancel={close}
      footer={null}
      title="提交当时的依据"
      width={700}
    >
      <div className="rs-body">
        <p>
          {new Date(entry.at).toLocaleString("zh-CN")} · 目标{" "}
          {entry.goal || "未填写"}
        </p>
        <p>评价标准 · {entry.criteria || "未设定"}</p>
        <p>跟进重点 · {result.data?.project.focus || "未开启或未设定"}</p>
        {result.isError && (
          <Failure error={result.error} retry={result.refetch} />
        )}
        {!!result.data?.unavailable && (
          <p>其中 {result.data.unavailable} 份资料已不在当前范围。</p>
        )}
        {result.data?.sources.map((row) => (
          <details key={row.id} open={row.id === entry.record_id}>
            <summary>
              {row.title} · v{row.version} · 实验日 {row.experiment_date}
            </summary>
            {(
              [
                "plain_text",
                "conditions",
                "results",
                "thoughts",
                "next_steps",
              ] as const
            ).map(
              (k) =>
                row[k] && (
                  <p key={k}>
                    <strong>{labels[k]}</strong>　{row[k]}
                  </p>
                ),
            )}
          </details>
        ))}
      </div>
    </Modal>
  );
}

export function ResearchState({ projectId }: { projectId: string }) {
  const [linking, setLinking] = useState(false);
  const [past, setPast] = useState<Submission>();
  const cache = useQueryClient();
  const base = "/projects/" + projectId,
    path = base + "/research-state";
  const query = useQuery({
    queryKey: ["research", path],
    queryFn: () => api<State>(path),
  });
  const save = useMutation({
    mutationFn: (body: object | string) =>
      typeof body === "string"
        ? write(base + "/research-links/" + body, "DELETE", {})
        : write(base + "/research-links", "POST", body),
    onSuccess: () => {
      setLinking(false);
      cache.invalidateQueries({ queryKey: ["research"] });
      message.success("对象关系已更新");
    },
    onError: (e) => message.error(e.message),
  });
  if (query.isError)
    return <Failure error={query.error} retry={query.refetch} />;
  const data = query.data;
  if (!data) return null;
  return (
    <section className="card rs-body">
      <CardTitle
        title="研究进展与依据"
        icon={ScanSearch}
        extra={
          <Button
            size="small"
            disabled={!data.records.length}
            onClick={() => setLinking(true)}
          >
            关联对象
          </Button>
        }
      />
      <p>
        {data.goal || "可在课题中填写研究目标"}
        {data.criteria && " · " + data.criteria}
      </p>
      <SavedQuestions key={projectId} projectId={projectId} />
      <h3>自动整理的线索</h3>
      {data.questions.map((group) => {
        const clues = [...group.decisions, ...group.open, ...group.evidence];
        return (
          clues.length > 0 && (
            <details key={group.question}>
              <summary>
                {group.question} · {group.decisions.length} 条决定记录 ·{" "}
                {group.open.length} 条计划或假设 · {group.evidence.length}{" "}
                份依据
              </summary>
              {clues.map((clue, i) => {
                const entry = data.history.find(
                  (item) =>
                    item.record_id === clue.record_id &&
                    item.version === clue.version,
                );
                return (
                  <blockquote key={i}>
                    <Tag>{clue.kind}</Tag>
                    {clue.text}　
                    {entry ? (
                      <Button
                        type="link"
                        size="small"
                        onClick={() => setPast(entry)}
                      >
                        核对原文 v{entry.version}
                      </Button>
                    ) : (
                      <Link to={"/records/" + clue.record_id}>
                        核对原文 v{clue.version}
                      </Link>
                    )}
                  </blockquote>
                );
              })}
            </details>
          )
        );
      })}
      {data.possible.length > 0 && (
        <p>
          多处出现的标识 · {data.possible.slice(0, 12).join("、")}
          。仅供核对，不能单凭同名配对。
        </p>
      )}
      {data.links.map((link) => (
        <details key={link.id}>
          <summary>
            已确认 · {link.source.name} → {link.kind} → {link.target.name}
          </summary>
          {[link.source, link.target].map((end, i) => (
            <blockquote key={i}>
              <Link to={"/records/" + end.record_id}>
                {end.name} · v{end.version}
              </Link>
              　{end.quote}
            </blockquote>
          ))}
          <Button loading={save.isPending} onClick={() => save.mutate(link.id)}>
            解除关联
          </Button>
        </details>
      ))}
      <details open={data.records.length <= 5}>
        <summary>正式手记中的事实与意图 · {data.records.length} 条记录</summary>
        <p>
          以下为按原文提取的线索，分类需要研究者核对。展开可查看原句、版本与当时的资料。
        </p>
        {data.records.map((row) => (
          <details key={row.id}>
            <summary>
              {row.title} · v{row.version} {row.question}
            </summary>
            <p>
              实验日 {row.experiment_date}　提交或修订于{" "}
              {new Date(row.updated_at).toLocaleString("zh-CN")}
            </p>
            <Link to={"/records/" + row.id}>打开当前手记 ↗</Link>
            {row.facts.map((fact, i) => (
              <blockquote key={i}>
                <Tag
                  color={
                    fact.kind === "实测"
                      ? "cyan"
                      : fact.kind === "本人决定"
                        ? "green"
                        : "default"
                  }
                >
                  {fact.kind}
                </Tag>
                <small>
                  {fact.table && fact.row != null
                    ? fact.table + " · 第 " + (fact.row + 1) + " 行"
                    : labels[fact.field]}
                  　
                </small>
                {fact.quote}
              </blockquote>
            ))}
            {data.history
              .filter((s) => s.record_id === row.id)
              .map((s) => (
                <Button
                  key={s.version}
                  icon={<History size={14} />}
                  onClick={() => setPast(s)}
                >
                  当时依据 · v{s.version} · {s.count} 份
                </Button>
              ))}
            {!data.history.some((s) => s.record_id === row.id) && (
              <Alert
                type="info"
                message="历史手记未保存提交时的资料范围。不能用今天的资料代替当时依据。"
              />
            )}
          </details>
        ))}
      </details>
      {linking && (
        <Modal
          open
          title="核对对象关系"
          footer={null}
          onCancel={() => setLinking(false)}
        >
          <LinkEditor
            records={data.records}
            save={(v) => save.mutate(v)}
            busy={save.isPending}
          />
        </Modal>
      )}
      {past && (
        <Snapshot path={path} entry={past} close={() => setPast(undefined)} />
      )}
    </section>
  );
}
