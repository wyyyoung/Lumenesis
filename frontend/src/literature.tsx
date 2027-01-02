import { useRef, useState } from "react";
import { Alert, Button, Drawer, Input, Popconfirm, message } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpenText,
  CloudUpload,
  FileText,
  LibraryBig,
  Search,
  Trash2,
} from "lucide-react";
import { api, formatDate } from "./api";
import { CardTitle, Failure, Loading } from "./components";
import {
  libraryPath,
  paperLink,
  useEvidence,
  usePapers,
  type Paper,
  type Passage,
  type RecordEvidence,
} from "./literature-api";
import type { ScoredRecord } from "./insights-api";
import "./literature.css";

export function Citations({
  projectId,
  passages,
}: {
  projectId: string;
  passages: Passage[];
}) {
  return (
    <div className="citations">
      {passages.map((passage, index) => (
        <details key={passage.paper_id + ":" + passage.page + ":" + index}>
          <summary>
            <span className="citation-page">第 {passage.page} 页</span>
            <span>{passage.title}</span>
          </summary>
          <blockquote>{passage.text}</blockquote>
          <div className="citation-foot">
            <span>{passage.matched_terms.slice(0, 6).join(" · ")}</span>
            <a
              href={paperLink(projectId, passage.paper_id, passage.page)}
              target="_blank"
              rel="noopener noreferrer"
            >
              打开原文 <ArrowUpRight size={15} />
            </a>
          </div>
        </details>
      ))}
    </div>
  );
}

export function RecordLiterature({
  projectId,
  recordId,
  onLibrary,
}: {
  projectId: string;
  recordId: string;
  onLibrary?: () => void;
}) {
  const evidence = useEvidence(projectId);
  const row = evidence.data?.items.find((item) => item.record_id === recordId);
  return (
    <section className="card record-literature">
      <CardTitle
        icon={BookOpenText}
        title="文献依据"
        extra={
          onLibrary ? (
            <button className="open-library" type="button" onClick={onLibrary}>
              课题文献库 <ArrowUpRight size={15} />
            </button>
          ) : (
            <Link
              className="graph-link"
              to={"/projects/" + projectId + "?tab=literature"}
            >
              课题文献库 <ArrowUpRight size={15} />
            </Link>
          )
        }
      />
      {evidence.isPending ? (
        <p className="muted">正在检索课题文献…</p>
      ) : evidence.isError ? (
        <Failure error={evidence.error} retry={evidence.refetch} />
      ) : row?.passages.length ? (
        <>
          <p className="evidence-summary">{row.summary}</p>
          <Citations projectId={projectId} passages={row.passages} />
          <small>
            基于已保存的记录 v{row.record_version}{" "}
            检索。命中片段仅作参考，请核对实验条件和原文。
          </small>
        </>
      ) : (
        <p className="muted">
          未检索到匹配片段。可上传相关文献，或补充实验条件后再保存。
        </p>
      )}
    </section>
  );
}

function UploadPapers({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  async function upload(files: File[]) {
    if (progress || !files.length) return;
    setErrors([]);
    const failures: string[] = [];
    for (const [i, file] of files.entries()) {
      setProgress(
        "解析并索引 " + (i + 1) + " / " + files.length + " · " + file.name,
      );
      const body = new FormData();
      body.append("file", file);
      try {
        if (file.size > 20 * 1024 * 1024)
          throw new Error("单个文件不能超过 20 MB");
        await api<Paper>(libraryPath(projectId), { method: "POST", body });
      } catch (error) {
        failures.push(file.name + " · " + (error as Error).message);
      }
    }
    await client.invalidateQueries({ queryKey: ["literature", projectId] });
    setProgress("");
    setErrors(failures);
    if (files.length > failures.length)
      message.success("课题文献库已更新，重复文件自动合并");
  }
  return (
    <>
      <input
        hidden
        aria-label="上传文献文件"
        type="file"
        accept=".pdf,.txt,.md"
        ref={input}
        multiple
        onChange={(event) => {
          upload(Array.from(event.target.files || []));
          event.target.value = "";
        }}
      />
      <button
        className={"library-upload" + (drag ? " dragging" : "")}
        type="button"
        aria-disabled={!!progress}
        onClick={() => !progress && input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDrag(false);
          upload(Array.from(event.dataTransfer.files));
        }}
      >
        <CloudUpload size={36} strokeWidth={1.6} />
        <span>
          <strong aria-live="polite">
            {progress || "上传文献，或拖入文件"}
          </strong>
          <small>
            支持有文字层的 PDF、TXT 和 Markdown，每份最多 20 MB、300 页。
          </small>
        </span>
      </button>
      {errors.length > 0 && (
        <Alert
          type="error"
          showIcon
          message={errors.map((error, i) => (
            <div key={i}>{error}</div>
          ))}
        />
      )}
    </>
  );
}

export function ProjectLibrary({
  projectId,
  onPaper,
}: {
  projectId: string;
  onPaper: (id: string) => void;
}) {
  const client = useQueryClient();
  const papers = usePapers(projectId);
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const hits = useQuery({
    queryKey: ["literature", projectId, "search", q],
    enabled: !!q,
    queryFn: ({ signal }) =>
      api<Passage[]>(
        libraryPath(projectId) + "/search?q=" + encodeURIComponent(q),
        { signal },
      ),
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(libraryPath(projectId) + "/" + id, { method: "DELETE" }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["literature", projectId] }),
    onError: (error) => message.error(error.message),
  });
  return (
    <section className="project-library">
      <UploadPapers projectId={projectId} />
      <p className="library-note">
        仅检索本课题的文献。保存或补充实验记录后，Agent
        会重新查找相关段落。对话时，选入课题或记录会把相关片段一起发给已配置的模型。
      </p>
      <form
        className="literature-search"
        onSubmit={(event) => {
          event.preventDefault();
          setQ(input.trim());
        }}
      >
        <Input
          aria-label="检索课题文献"
          placeholder="输入研究问题或关键词，查找原文段落"
          allowClear
          maxLength={500}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (!e.target.value.trim()) setQ("");
          }}
        />
        <Button
          htmlType="submit"
          icon={<Search size={16} />}
          type="primary"
          loading={hits.isFetching}
        >
          检索
        </Button>
      </form>
      {q && (
        <section className="card library-results">
          <CardTitle
            icon={BookOpenText}
            title={"检索结果 · " + q}
            extra={
              <Button
                type="text"
                size="small"
                onClick={() => {
                  setInput("");
                  setQ("");
                }}
              >
                清除
              </Button>
            }
          />
          {hits.isError ? (
            <Failure error={hits.error} retry={hits.refetch} />
          ) : hits.isPending ? (
            "正在查找…"
          ) : hits.data.length ? (
            <Citations projectId={projectId} passages={hits.data} />
          ) : (
            <p className="muted">未找到匹配段落，请调整关键词。</p>
          )}
        </section>
      )}
      <CardTitle
        icon={LibraryBig}
        title={"本课题文献 · " + (papers.data?.length ?? "…") + " 篇"}
      />
      {papers.isPending ? (
        <Loading />
      ) : papers.isError ? (
        <Failure error={papers.error} retry={papers.refetch} />
      ) : papers.data.length ? (
        <div className="library-shelf">
          {papers.data.map((paper) => (
            <article className="card library-volume" key={paper.id}>
              <div className="volume-cover">
                <FileText size={28} strokeWidth={1.45} />
                <span>
                  {paper.filename.toLowerCase().endsWith(".pdf")
                    ? "PDF"
                    : paper.details?.source_url
                      ? "链接"
                      : paper.filename.split(".").pop()?.toUpperCase()}
                </span>
              </div>
              <div>
                <button
                  className="volume-title"
                  title={paper.title}
                  onClick={() => onPaper(paper.id)}
                >
                  {paper.title}
                </button>
                <p>
                  {paper.details?.source_url &&
                  !paper.filename.toLowerCase().endsWith(".pdf")
                    ? "期刊文献"
                    : `${paper.pages} 页`}{" "}
                  · {formatDate(paper.created_at)} 加入
                </p>
                <div className="volume-links">
                  <a
                    href={paperLink(projectId, paper.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    打开原文 <ArrowUpRight size={14} />
                  </a>
                  <button onClick={() => onPaper(paper.id)}>关联记录</button>
                  <Popconfirm
                    title="从本课题移除文献？"
                    description="原文件和检索索引将从本库删除，已发送的对话快照保留。"
                    okText="移除"
                    cancelText="取消"
                    onConfirm={() => remove.mutate(paper.id)}
                  >
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<Trash2 size={15} />}
                      disabled={remove.isPending}
                      aria-label={"移除文献 " + paper.title}
                    />
                  </Popconfirm>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="muted">
          还没有文献。上传后，每篇文献都会以独立节点出现在 3D 思维链中。
        </p>
      )}
    </section>
  );
}

export function PaperDrawer({
  paper,
  projectId,
  records,
  evidence,
  onClose,
}: {
  paper?: Paper;
  projectId: string;
  records: ScoredRecord[];
  evidence: RecordEvidence[];
  onClose: () => void;
}) {
  const links = records.flatMap((record) => {
    const row = evidence.find((item) => item.record_id === record.record_id);
    const passages = row?.passages.filter((hit) => hit.paper_id === paper?.id);
    return passages?.length ? [{ record, passages }] : [];
  });
  return (
    <Drawer title="文献与关联记录" width={530} open={!!paper} onClose={onClose}>
      {paper && (
        <div className="paper-drawer">
          <h2>{paper.title}</h2>
          <p>
            {[
              paper.details?.authors,
              paper.details?.year,
              paper.details?.journal,
            ]
              .filter(Boolean)
              .join(" · ") || `${paper.filename} · ${paper.pages} 页`}
          </p>
          {paper.details?.doi && <p>DOI · {paper.details.doi}</p>}
          <Button
            type="primary"
            href={paperLink(projectId, paper.id)}
            target="_blank"
            rel="noopener noreferrer"
            icon={<ArrowUpRight size={16} />}
          >
            打开原文
          </Button>
          {paper.details?.abstract && (
            <section>
              <h3>文献概况</h3>
              <p>{paper.details.abstract}</p>
            </section>
          )}
          {paper.details?.relevance && (
            <section>
              <h3>与本课题的关系</h3>
              <p>{paper.details.relevance}</p>
            </section>
          )}
          {paper.details?.scope && (
            <p className="muted">{paper.details.scope}</p>
          )}
          <h3>关联实验记录 · {links.length} 条</h3>
          {links.length ? (
            links.map(({ record, passages }) => (
              <section key={record.record_id}>
                <Link to={"/records/" + record.record_id}>
                  {record.title} <ArrowUpRight size={15} />
                </Link>
                <Citations projectId={projectId} passages={passages} />
              </section>
            ))
          ) : (
            <p>当前还没有匹配的记录。可在文献库中检索关键词。</p>
          )}
        </div>
      )}
    </Drawer>
  );
}
