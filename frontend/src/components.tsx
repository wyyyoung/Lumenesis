import { useEffect } from "react";
import { Alert, Button, Modal, Skeleton } from "antd";
import { useBlocker } from "react-router-dom";
import { ArrowUpRight, Leaf, Plus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { Document } from "./api";

export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </header>
  );
}
export function CardTitle({
  icon: Icon,
  title,
  extra,
}: {
  icon: LucideIcon;
  title: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="card-title">
      <h2>
        <Icon size={18} strokeWidth={1.6} />
        {title}
      </h2>
      {extra}
    </div>
  );
}
export function FeatureCard({
  icon: Icon,
  title,
  tall = false,
}: {
  icon: LucideIcon;
  title: string;
  tall?: boolean;
}) {
  return (
    <section className={"card feature-card" + (tall ? " tall" : "")}>
      <CardTitle icon={Icon} title={title} />
      <div className="feature-space" aria-hidden="true">
        <div className="quiet-symbol">
          <Icon size={29} strokeWidth={1} />
        </div>
        <div className="quiet-line" />
        <div className="quiet-line short" />
      </div>
    </section>
  );
}
export function Empty({
  title,
  description,
  to,
  action,
}: {
  title: string;
  description?: string;
  to?: string;
  action?: string;
}) {
  return (
    <div className="empty-state">
      <div className="empty-leaf">
        <Leaf size={26} strokeWidth={1.2} />
      </div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {to && (
        <Link to={to}>
          <Button icon={<Plus size={15} />}>{action || "新建记录"}</Button>
        </Link>
      )}
    </div>
  );
}
export function Loading() {
  return (
    <div className="card">
      <Skeleton active paragraph={{ rows: 5 }} />
    </div>
  );
}
export function Failure({
  error,
  retry,
}: {
  error: Error | null;
  retry: () => unknown;
}) {
  return (
    <Alert
      type="error"
      showIcon
      message={error?.message || "读取失败"}
      action={<Button onClick={() => retry()}>重试</Button>}
    />
  );
}
export function MoreLink({
  to,
  children = "查看全部",
}: {
  to: string;
  children?: React.ReactNode;
}) {
  return (
    <Link className="more-link" to={to}>
      {children}
      <ArrowUpRight size={15} />
    </Link>
  );
}
export function Status({ value }: { value: string }) {
  const labels: Record<string, string> = {
    active: "进行中",
    paused: "已暂停",
    archived: "已归档",
    draft: "草稿",
    submitted: "已提交",
  };
  return (
    <span className={"status " + value}>
      <span />
      {labels[value] || value}
    </span>
  );
}
export function UnsavedGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && (currentLocation.pathname !== nextLocation.pathname ||
      !currentLocation.pathname.startsWith("/projects/")),
  );
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  return (
    <Modal
      title="保留这次修改？"
      open={blocker.state === "blocked"}
      closable={false}
      footer={
        <>
          <Button
            onClick={() => blocker.state === "blocked" && blocker.reset()}
          >
            继续编辑
          </Button>
          <Button
            danger
            onClick={() => blocker.state === "blocked" && blocker.proceed()}
          >
            放弃修改并离开
          </Button>
        </>
      }
    >
      <p>当前内容尚未保存。可以返回编辑器保存，或放弃本次修改。</p>
    </Modal>
  );
}
export function RichEditor({
  value,
  onChange,
  readOnly = false,
}: {
  value: Document;
  onChange?: (doc: Document) => void;
  readOnly?: boolean;
}) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [1, 2, 3] } })],
    content: value,
    editable: !readOnly,
    onUpdate: ({ editor }) => onChange?.(editor.getJSON() as Document),
  });
  useEffect(() => {
    if (editor && JSON.stringify(editor.getJSON()) !== JSON.stringify(value))
      editor.commands.setContent(value, false);
  }, [value, editor]);
  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [readOnly, editor]);
  if (!editor) return null;
  return (
    <div className={"rich-editor" + (readOnly ? " readonly" : "")}>
      {!readOnly && (
        <div className="editor-toolbar" aria-label="正文格式">
          <button
            type="button"
            title="粗体"
            aria-label="粗体"
            aria-pressed={editor.isActive("bold")}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <b>B</b>
          </button>
          <button
            type="button"
            title="斜体"
            aria-label="斜体"
            aria-pressed={editor.isActive("italic")}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <i>I</i>
          </button>
          <span className="toolbar-divider" />
          <button
            type="button"
            aria-label="标题"
            aria-pressed={editor.isActive("heading")}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 2 }).run()
            }
          >
            H₂
          </button>
          <button
            type="button"
            aria-label="项目列表"
            aria-pressed={editor.isActive("bulletList")}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            ≡
          </button>
          <button
            type="button"
            aria-label="引用"
            aria-pressed={editor.isActive("blockquote")}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            ❝
          </button>
          <span className="toolbar-divider" />
          <button
            type="button"
            aria-label="撤销"
            disabled={!editor.can().undo()}
            onClick={() => editor.chain().focus().undo().run()}
          >
            ↶
          </button>
          <button
            type="button"
            aria-label="重做"
            disabled={!editor.can().redo()}
            onClick={() => editor.chain().focus().redo().run()}
          >
            ↷
          </button>
          <span className="editor-caption">实验过程 · 观察 · 思考</span>
        </div>
      )}
      <EditorContent editor={editor} aria-label="实验正文" />
    </div>
  );
}
