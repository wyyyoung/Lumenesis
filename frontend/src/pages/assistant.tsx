import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Alert,
  Button,
  Drawer,
  Input,
  Modal,
  Select,
  Tabs,
  Tooltip,
  message,
} from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  FileText,
  FolderOpen,
  History,
  Leaf,
  PanelRight,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  X,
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
  streamChat,
  type ChatMessage,
  type Conversation,
  type Source,
} from "../assistant-api";
import { Failure, Loading, UnsavedGuard } from "../components";
import "../assistant.css";

import { Citations } from "../literature";

function referenceKey(source: Source) {
  return source.kind + ":" + source.id;
}
function loadDraft(key: string): {
  input: string;
  sources: Source[];
  requestId?: string;
} {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return {
      input: typeof value.input === "string" ? value.input : "",
      sources: Array.isArray(value.sources) ? value.sources : [],
      requestId:
        typeof value.requestId === "string" ? value.requestId : undefined,
    };
  } catch {
    return { input: "", sources: [] };
  }
}

export default function AssistantPage() {
  const { id } = useParams();
  const location = useLocation();
  const explicitNew = location.pathname === "/assistant/new";
  const resume = useQuery({
    queryKey: ["assistant-resume"],
    enabled: !id && !explicitNew,
    queryFn: () => api<{ conversation_id: string | null }>("/assistant/resume"),
    refetchOnMount: "always",
  });
  const conversation = useQuery({
    queryKey: ["conversation", id],
    enabled: !!id,
    queryFn: () => api<Conversation>("/assistant/conversations/" + id),
    refetchInterval: (query) =>
      query.state.data?.messages.some((item) => item.status === "streaming")
        ? 1200
        : false,
  });
  if (!id && !explicitNew) {
    if (resume.isPending || resume.isFetching) return <Loading />;
    if (resume.isError)
      return <Failure error={resume.error} retry={resume.refetch} />;
    if (resume.data?.conversation_id)
      return (
        <Navigate to={"/assistant/" + resume.data.conversation_id} replace />
      );
  }
  if (id && conversation.isPending) return <Loading />;
  if (id && conversation.isError)
    return <Failure error={conversation.error} retry={conversation.refetch} />;
  return (
    <ChatWorkspace
      key={location.state?.sessionKey || id || location.state?.newKey || "new"}
      conversation={conversation.data}
    />
  );
}

function ChatWorkspace({ conversation }: { conversation?: Conversation }) {
  const navigate = useNavigate();
  const location = useLocation();
  const sessionKey = useRef(
    location.state?.sessionKey ||
      conversation?.id ||
      location.state?.newKey ||
      "new",
  );
  const client = useQueryClient();
  const storageKey = "gewulab:assistant:draft:" + (conversation?.id || "new");
  const draft = useRef(loadDraft(storageKey));
  if (
    draft.current.requestId &&
    conversation?.messages.some(
      (item) =>
        item.role === "user" && item.request_id === draft.current.requestId,
    )
  ) {
    draft.current = { input: "", sources: [] };
  }
  const [input, setInput] = useState(draft.current.input);
  const [sources, setSources] = useState<Source[]>(draft.current.sources);
  const [messages, setMessages] = useState<ChatMessage[]>(
    conversation?.messages || [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [preview, setPreview] = useState<Source>();
  const controller = useRef<AbortController | undefined>(undefined);
  const runningId = useRef<string | undefined>(undefined);
  const conversationId = useRef(conversation?.id);
  const sending = useRef(false);
  const mounted = useRef(true);
  const pending = useRef<
    { text: string; sources: Source[]; requestId: string } | undefined
  >(undefined);
  const scrollArea = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const config = useQuery({
    queryKey: ["assistant-config"],
    queryFn: () =>
      api<{ configured: boolean; model: string }>("/assistant/config"),
  });
  const history = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api<Conversation[]>("/assistant/conversations"),
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          input,
          sources,
          requestId: pending.current?.requestId,
        }),
      );
    } catch {
      /* Conversation messages remain server-side. */
    }
  }, [input, sources, storageKey]);
  useEffect(() => {
    if (!busy && conversation) setMessages(conversation.messages);
  }, [conversation, busy]);
  useEffect(() => {
    if (!conversation?.id) return;
    void write(
      "/assistant/conversations/" + conversation.id + "/activate",
      "POST",
      {},
    )
      .then(() => client.invalidateQueries({ queryKey: ["assistant-resume"] }))
      .catch(() => {});
  }, [conversation?.id, client]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (nearBottom.current && scrollArea.current)
      scrollArea.current.scrollTop = scrollArea.current.scrollHeight;
  }, [messages]);

  function toggleSource(source: Source) {
    setSources((previous) =>
      previous.some((item) => referenceKey(item) === referenceKey(source))
        ? previous.filter((item) => referenceKey(item) !== referenceKey(source))
        : [...previous, source],
    );
  }
  async function stop() {
    if (conversationId.current && runningId.current) {
      await write(
        "/assistant/conversations/" +
          conversationId.current +
          "/messages/" +
          runningId.current +
          "/cancel",
        "POST",
        {},
      ).catch(() => {});
    }
    controller.current?.abort();
  }
  async function run(retryId?: string) {
    if (sending.current || (!retryId && !input.trim())) return;
    sending.current = true;
    setBusy(true);
    setError("");
    nearBottom.current = true;
    const abort = new AbortController();
    controller.current = abort;
    let assistantId = retryId || "";
    let attemptedRequestId = "";
    try {
      if (
        !retryId &&
        (!pending.current ||
          pending.current.text !== input.trim() ||
          JSON.stringify(pending.current.sources) !== JSON.stringify(sources))
      ) {
        pending.current = {
          text: input.trim(),
          sources,
          requestId: crypto.randomUUID(),
        };
      }
      if (!conversationId.current) {
        const created = await write<Conversation>(
          "/assistant/conversations",
          "POST",
          { request_id: crypto.randomUUID() },
        );
        conversationId.current = created.id;
        try {
          localStorage.setItem(
            "gewulab:assistant:draft:" + created.id,
            JSON.stringify({
              input,
              sources,
              requestId: pending.current?.requestId,
            }),
          );
        } catch {
          /* Server-side messages remain available independently. */
        }
        client.setQueryData(["conversation", created.id], {
          ...created,
          messages: [],
        });
        navigate("/assistant/" + created.id, {
          replace: true,
          state: { sessionKey: sessionKey.current },
        });
      }
      const id = conversationId.current;
      abort.signal.throwIfAborted();
      const selection = sources.map(({ kind, id, version }) => ({
        kind,
        id,
        version,
      }));
      const text = input.trim();
      if (
        !retryId &&
        (!pending.current ||
          pending.current.text !== text ||
          JSON.stringify(pending.current.sources) !== JSON.stringify(sources))
      ) {
        pending.current = { text, sources, requestId: crypto.randomUUID() };
      }
      const path =
        "/conversations/" +
        id +
        "/messages" +
        (retryId ? "/" + retryId + "/retry" : "");
      const body = retryId
        ? {}
        : {
            request_id: pending.current!.requestId,
            content: text,
            sources: selection,
          };
      attemptedRequestId = retryId ? "" : pending.current!.requestId;
      await streamChat(path, body, abort.signal, ({ type, data }) => {
        if (!mounted.current) return;
        if (type === "saved") {
          assistantId = String(data.assistant_id);
          runningId.current = assistantId;
          if (!retryId && data.user_id) {
            const user: ChatMessage = {
              id: String(data.user_id),
              role: "user",
              content: text,
              sources: [...sources],
              status: "completed",
              error: "",
              created_at: new Date().toISOString(),
            };
            setMessages((previous) => [
              ...previous.filter(
                (item) => item.id !== user.id && item.id !== assistantId,
              ),
              user,
              {
                id: assistantId,
                role: "assistant",
                content: "",
                sources: [],
                status: "streaming",
                error: "",
                created_at: new Date().toISOString(),
              },
            ]);
            setInput("");
            setSources([]);
            try {
              localStorage.removeItem("gewulab:assistant:draft:new");
              localStorage.removeItem("gewulab:assistant:draft:" + id);
            } catch {
              /* Saved messages are already durable on the server. */
            }
            pending.current = undefined;
          } else if (retryId)
            setMessages((previous) =>
              previous.map((item) =>
                item.id === retryId
                  ? { ...item, content: "", status: "streaming", error: "" }
                  : item,
              ),
            );
        }
        if (type === "delta")
          setMessages((previous) =>
            previous.map((item) =>
              item.id === assistantId
                ? { ...item, content: item.content + String(data.text) }
                : item,
            ),
          );
        if (type === "done")
          setMessages((previous) =>
            previous.map((item) =>
              item.id === assistantId
                ? {
                    ...item,
                    content: String(data.content || ""),
                    status: String(data.status),
                    error: String(data.error || ""),
                  }
                : item,
            ),
          );
      });
    } catch (cause) {
      if (mounted.current && !abort.signal.aborted)
        setError(
          cause instanceof Error ? cause.message : "发送未完成，输入已保留。",
        );
    } finally {
      runningId.current = undefined;
      sending.current = false;
      if (!mounted.current) return;
      const id = conversationId.current;
      if (id) {
        const latest = await api<Conversation>(
          "/assistant/conversations/" + id,
        ).catch(() => undefined);
        if (!mounted.current) return;
        const sent = latest?.messages.some(
          (item) =>
            item.role === "user" && item.request_id === attemptedRequestId,
        );
        if (latest) {
          client.setQueryData(["conversation", id], latest);
          setMessages(latest.messages);
        }
        if (sent && pending.current?.requestId === attemptedRequestId)
          flushSync(() => {
            setInput("");
            setSources([]);
            pending.current = undefined;
          });
        setBusy(false);
        await client.invalidateQueries({ queryKey: ["conversations"] });
        await client.invalidateQueries({ queryKey: ["conversation", id] });
        if (!mounted.current) return;
        if (!conversation && (sent || retryId)) {
          try {
            localStorage.removeItem(storageKey);
          } catch {
            /* Optional draft storage. */
          }
          navigate("/assistant/" + id, { replace: true });
        }
      } else setBusy(false);
    }
  }
  const sourcePanel = (
    <SourcePanel
      selected={sources}
      toggle={toggleSource}
      preview={setPreview}
    />
  );
  return (
    <div className="assistant-page">
      <UnsavedGuard dirty={!!input.trim() && !busy} />
      <header className="assistant-heading">
        <div className="assistant-heading-name">
          <span className="assistant-mark">
            <Sparkles size={20} strokeWidth={1.3} />
          </span>
          <div>
            <h1>格物助手</h1>
            <p>{conversation?.title || "与你的研究，一起思考。"}</p>
          </div>
        </div>
        <div className="assistant-heading-actions">
          <Tooltip title="历史对话">
            <Button
              aria-label="历史对话"
              icon={<History size={17} />}
              onClick={() => setHistoryOpen(true)}
            />
          </Tooltip>
          <Button
            icon={<Plus size={15} />}
            disabled={busy}
            onClick={() => {
              if (!conversation && !messages.length) {
                setInput("");
                setSources([]);
              } else
                navigate("/assistant/new", {
                  state: { newKey: crypto.randomUUID() },
                });
            }}
          >
            新对话
          </Button>
          <Button
            className="assistant-source-toggle"
            icon={<PanelRight size={17} />}
            onClick={() => setSourcesOpen(true)}
          >
            研究资料
          </Button>
        </div>
      </header>
      <div className="assistant-columns">
        <section className="chat-column">
          <section className="chat-history-strip" aria-label="已保存的对话">
            <div className="chat-history-label">
              <History size={14} />
              <span>对话记录</span>
              <small>本机保存</small>
            </div>
            <div className="chat-history-items">
              {history.data?.slice(0, 4).map((item) => (
                <button
                  key={item.id}
                  className={item.id === conversation?.id ? "active" : ""}
                  aria-label={"继续对话：" + item.title}
                  aria-current={
                    item.id === conversation?.id ? "page" : undefined
                  }
                  disabled={busy}
                  onClick={() => navigate("/assistant/" + item.id)}
                >
                  {item.title}
                </button>
              ))}
              {history.data?.length === 0 && (
                <span className="chat-history-empty">你的对话会保存在这里</span>
              )}
            </div>
            <button
              className="chat-history-all"
              onClick={() => setHistoryOpen(true)}
            >
              全部
              <ChevronRight size={12} />
            </button>
          </section>
          <div
            className="chat-scroll"
            ref={scrollArea}
            onScroll={(event) => {
              const node = event.currentTarget;
              nearBottom.current =
                node.scrollHeight - node.scrollTop - node.clientHeight < 100;
            }}
          >
            {!messages.length ? (
              <div className="chat-welcome">
                <div className="welcome-leaf">
                  <Leaf size={43} strokeWidth={1} />
                </div>
                <span className="eyebrow">THINK WITH YOUR RESEARCH</span>
                <h2>
                  一个问题，<span>新的可能。</span>
                </h2>
                <p>聊聊你的想法，或选入研究资料，一起寻找下一步。</p>
                <div className="chat-starters">
                  {[
                    [
                      "整理思路",
                      "帮我梳理一下这个研究问题，可以从哪些角度入手？",
                    ],
                    [
                      "比较实验",
                      "请根据我加入的实验记录，比较实验条件和结果，指出需要核实的差异。",
                    ],
                    [
                      "设计验证",
                      "请根据当前资料，帮我提出下一步值得验证的问题与对照实验建议。",
                    ],
                  ].map(([title, prompt]) => (
                    <button key={title} onClick={() => setInput(prompt)}>
                      <span>{title}</span>
                      <ArrowUpRight size={15} />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="chat-messages">
                {messages.map((item, index) => (
                  <article
                    className={"chat-message " + item.role}
                    key={item.id}
                  >
                    <div className="chat-message-avatar">
                      {item.role === "assistant" ? (
                        <Sparkles size={16} />
                      ) : (
                        "我"
                      )}
                    </div>
                    <div className="chat-message-main">
                      <div className="chat-message-author">
                        {item.role === "assistant" ? "格物助手" : "你"}
                      </div>
                      <div className="chat-message-body">
                        {item.role === "assistant" ? (
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                              a: (props) => (
                                <a
                                  {...props}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                />
                              ),
                            }}
                          >
                            {item.content}
                          </ReactMarkdown>
                        ) : (
                          <p className="user-content">{item.content}</p>
                        )}
                        {item.status === "streaming" && !item.content && (
                          <span className="thinking-dots" aria-label="正在回答">
                            <i />
                            <i />
                            <i />
                          </span>
                        )}
                      </div>
                      {!!item.sources.length && (
                        <div className="message-sources">
                          {item.sources.map((source) => (
                            <button
                              key={referenceKey(source)}
                              onClick={() => setPreview(source)}
                            >
                              <FileText size={13} />
                              {source.title}
                              <small>v{source.version}</small>
                              {!!source.passages?.length && (
                                <small>文献片段 {source.passages.length}</small>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                      {item.error && (
                        <p className="chat-message-error" role="status">
                          {item.error}
                        </p>
                      )}
                      {item.role === "assistant" &&
                        item.status !== "streaming" && (
                          <div className="message-actions">
                            {item.content && (
                              <Tooltip title="复制回答">
                                <button
                                  aria-label="复制回答"
                                  onClick={() => {
                                    navigator.clipboard
                                      .writeText(item.content)
                                      .then(() => message.success("已复制"))
                                      .catch(() => message.error("复制未完成"));
                                  }}
                                >
                                  <Copy size={14} />
                                </button>
                              </Tooltip>
                            )}
                            {["failed", "cancelled", "interrupted"].includes(
                              item.status,
                            ) &&
                              index === messages.length - 1 && (
                                <button
                                  disabled={busy}
                                  onClick={() => run(item.id)}
                                >
                                  <RotateCcw size={13} />
                                  重试回答
                                </button>
                              )}
                          </div>
                        )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
          <div className="composer-area">
            {error && (
              <Alert
                type="error"
                showIcon
                closable
                onClose={() => setError("")}
                message={error}
              />
            )}
            <div className="chat-composer">
              {!!sources.length && (
                <div className="composer-sources">
                  {sources.map((source) => (
                    <span key={referenceKey(source)}>
                      <button onClick={() => setPreview(source)}>
                        <FileText size={13} />
                        {source.title}
                      </button>
                      <button
                        aria-label={"移除资料：" + source.title}
                        onClick={() => toggleSource(source)}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <Input.TextArea
                aria-label="发送给格物助手"
                placeholder="提出一个问题，或聊聊你的实验…"
                autoSize={{ minRows: 2, maxRows: 6 }}
                value={input}
                maxLength={16000}
                disabled={busy}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    if (!busy) run();
                  }
                }}
              />
              <div className="composer-bottom">
                <button
                  className="attach-research"
                  onClick={() => setSourcesOpen(true)}
                >
                  <Plus size={16} />
                  加入研究资料
                  {sources.length > 0 && <span>{sources.length}</span>}
                </button>
                <div className="composer-send">
                  <small>Shift + Enter 换行</small>
                  {busy ? (
                    <Button
                      aria-label="停止生成"
                      type="primary"
                      shape="circle"
                      icon={<Square size={13} />}
                      onClick={stop}
                    />
                  ) : (
                    <Button
                      aria-label="发送消息"
                      type="primary"
                      shape="circle"
                      icon={<ArrowUp size={19} />}
                      disabled={!input.trim()}
                      onClick={() => run()}
                    />
                  )}
                </div>
              </div>
            </div>
            <div className="composer-note">
              <span
                className={
                  "model-status " + (config.data?.configured ? "connected" : "")
                }
              >
                <i />
                {config.data?.model || "格物助手"}
              </span>
              <span>科研建议请结合原始证据核对</span>
            </div>
          </div>
        </section>
        <aside className="assistant-sources">{sourcePanel}</aside>
      </div>
      <Drawer
        title="研究资料"
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        width={360}
        destroyOnClose
      >
        {sourcePanel}
      </Drawer>
      <Drawer
        title="历史对话"
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        width={340}
      >
        {history.isPending ? (
          <Loading />
        ) : history.isError ? (
          <Failure error={history.error} retry={history.refetch} />
        ) : (
          <div className="conversation-list">
            {history.data.length ? (
              history.data.map((item) => (
                <button
                  className={item.id === conversation?.id ? "active" : ""}
                  key={item.id}
                  onClick={() => {
                    setHistoryOpen(false);
                    navigate("/assistant/" + item.id);
                  }}
                >
                  <Sparkles size={16} />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{formatDate(item.updated_at, true)}</small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              ))
            ) : (
              <p className="source-empty">开始一段对话，让想法留下来。</p>
            )}
          </div>
        )}
      </Drawer>
      <Modal
        title={preview?.title}
        open={!!preview}
        onCancel={() => setPreview(undefined)}
        footer={
          preview && (
            <Link
              target="_blank"
              to={
                (preview.kind === "project" ? "/projects/" : "/records/") +
                preview.id
              }
            >
              <Button icon={<ArrowUpRight size={14} />}>
                打开{preview.kind === "project" ? "课题" : "记录"}
              </Button>
            </Link>
          )
        }
        width={680}
      >
        {preview && (
          <div className="source-preview">
            <p className="muted">
              {preview.kind === "project" ? "课题资料" : "实验记录"} · 版本{" "}
              {preview.version}
              {preview.experiment_date && " · " + preview.experiment_date}
            </p>
            {(
              [
                ["description", "课题简介"],
                ["goal", "研究目标"],
                ["criteria", "评价标准"],
                ["plain_text", "实验正文"],
                ["conditions", "实验条件"],
                ["results", "结果与观察"],
                ["thoughts", "想法与解释"],
                ["next_steps", "下一步"],
              ] as const
            ).map(
              ([key, title]) =>
                preview[key] && (
                  <section key={key}>
                    <h3>{title}</h3>
                    <p>{preview[key]}</p>
                  </section>
                ),
            )}
            {!!preview.passages?.length && (
              <section>
                <h3>本轮检索的文献片段</h3>
                <Citations
                  projectId={preview.project_id || preview.id}
                  passages={preview.passages}
                />
              </section>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function SourcePanel({
  selected,
  toggle,
  preview,
}: {
  selected: Source[];
  toggle: (source: Source) => void;
  preview: (source: Source) => void;
}) {
  const [tab, setTab] = useState("records");
  const [q, setQ] = useState("");
  const [projectId, setProjectId] = useState("");
  const projects = useQuery({
    queryKey: ["assistant-projects", q],
    queryFn: () =>
      api<Project[]>("/projects" + params({ q: tab === "projects" ? q : "" })),
  });
  const records = useQuery({
    queryKey: ["assistant-records", q, projectId],
    queryFn: () =>
      api<RecordItem[]>(
        "/records" +
          params({ q: tab === "records" ? q : "", project_id: projectId }),
      ),
  });
  const candidates: Source[] =
    tab === "projects"
      ? (projects.data || []).map((project) => ({
          ...project,
          kind: "project",
          title: project.name,
        }))
      : (records.data || []).map((record) => ({
          ...record,
          kind: "record",
          title: record.title,
        }));
  const result = tab === "projects" ? projects : records;
  return (
    <div className="source-panel">
      <header>
        <span className="eyebrow">RESEARCH CONTEXT</span>
        <h2>让对话，更了解你的研究。</h2>
        <p>选择资料加入本轮对话</p>
      </header>
      <Input
        aria-label="搜索研究资料"
        prefix={<Search size={15} />}
        value={q}
        placeholder="搜索课题或实验记录"
        onChange={(event) => setQ(event.target.value)}
        allowClear
      />
      <Tabs
        activeKey={tab}
        onChange={(value) => {
          setTab(value);
          setQ("");
        }}
        items={[
          {
            key: "records",
            label: (
              <span className="icon-label">
                <BookOpen size={14} />
                实验记录
              </span>
            ),
          },
          {
            key: "projects",
            label: (
              <span className="icon-label">
                <FolderOpen size={14} />
                课题
              </span>
            ),
          },
        ]}
      />
      {tab === "records" && (
        <Select
          aria-label="资料课题筛选"
          value={projectId}
          onChange={setProjectId}
          options={[
            { value: "", label: "全部课题" },
            ...(projects.data || []).map((project) => ({
              value: project.id,
              label: project.name,
            })),
          ]}
        />
      )}
      <div className="source-list">
        {result.isPending ? (
          <Loading />
        ) : result.isError ? (
          <Failure error={result.error} retry={result.refetch} />
        ) : !candidates.length ? (
          <p className="source-empty">
            {q ? "没有找到相关资料" : "记录与课题会在这里汇集"}
          </p>
        ) : (
          candidates.map((source) => {
            const added = selected.some(
              (item) => referenceKey(item) === referenceKey(source),
            );
            return (
              <article
                className={"source-card" + (added ? " selected" : "")}
                key={referenceKey(source)}
              >
                <div className="source-card-top">
                  <span>
                    {source.kind === "project" ? (
                      <FolderOpen size={15} />
                    ) : (
                      <BookOpen size={15} />
                    )}
                    <small>
                      {source.kind === "project"
                        ? "研究课题"
                        : source.experiment_date}{" "}
                      · v{source.version}
                    </small>
                  </span>
                  <button
                    aria-label={
                      (added ? "移除资料：" : "加入资料：") + source.title
                    }
                    disabled={!added && selected.length >= 20}
                    onClick={() => toggle(source)}
                  >
                    {added ? <Check size={15} /> : <Plus size={15} />}
                  </button>
                </div>
                <button
                  className="source-card-title"
                  onClick={() => preview(source)}
                >
                  {source.title}
                </button>
                <p>
                  {source.kind === "project"
                    ? source.goal || source.description
                    : source.plain_text || source.results}
                </p>
                <div className="source-card-bottom">
                  <button onClick={() => preview(source)}>
                    查看资料
                    <ArrowUpRight size={12} />
                  </button>
                  {source.kind === "project" && (
                    <button
                      onClick={() => {
                        setProjectId(source.id);
                        setTab("records");
                        setQ("");
                      }}
                    >
                      关联记录
                      <ChevronRight size={12} />
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
      <footer>
        <Leaf size={14} />
        <span>选入资料时，同一课题的相关文献片段也会随消息发给模型。</span>
      </footer>
    </div>
  );
}
