import type { Passage } from "./literature-api";

export type Source = {
  kind: "project" | "record";
  id: string;
  version: number;
  title: string;
  project_id?: string | null;
  passages?: Passage[];
  description?: string;
  goal?: string;
  criteria?: string;
  plain_text?: string;
  conditions?: string;
  results?: string;
  thoughts?: string;
  next_steps?: string;
  experiment_date?: string;
};
export type ChatMessage = {
  request_id?: string;
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: Source[];
  status: string;
  error: string;
  created_at: string;
};
export type Conversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
};
export type StreamEvent = { type: string; data: Record<string, unknown> };

export async function streamChat(
  path: string,
  body: unknown,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
) {
  const response = await fetch("/api/v1/assistant" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(
      typeof result.detail === "string"
        ? result.detail
        : "发送未完成，请检查连接后重试。",
    );
  }
  if (!response.body) throw new Error("未收到回答，请重试。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder
        .decode(value, { stream: !done })
        .replaceAll("\r\n", "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const type = block
          .split("\n")
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim();
        const payload = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (type && payload) {
          onEvent({ type, data: JSON.parse(payload) });
          if (type === "done") completed = true;
        }
        boundary = buffer.indexOf("\n\n");
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  if (!completed)
    throw new Error("连接中断，对话已保留，请查看回答状态后重试。");
}
