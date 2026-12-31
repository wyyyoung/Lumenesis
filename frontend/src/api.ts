export type Project = {
  id: string;
  name: string;
  description: string;
  goal: string;
  criteria: string;
  status: "active" | "paused" | "archived";
  version: number;
  created_at: string;
  updated_at: string;
};
export type Document = {
  type: string;
  content?: Document[];
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string }[];
};
export type LabField = {
  type:
    | "text"
    | "number"
    | "date"
    | "checkbox"
    | "single"
    | "multiple"
    | "table"
    | "section";
  label: string;
  unit?: string;
  options?: string[];
  columns?: string[];
  value?: string | boolean | string[] | string[][];
};
export type RecordItem = {
  fields: LabField[];
  predecessor_ids: string[];
  id: string;
  title: string;
  experiment_date: string;
  project_id: string | null;
  kind: string;
  body: Document;
  plain_text: string;
  conditions: string;
  results: string;
  thoughts: string;
  next_steps: string;
  status: "draft" | "submitted";
  version: number;
  created_at: string;
  updated_at: string;
  excerpt?: string;
};
export type Revision = {
  id: string;
  version: number;
  action: string;
  created_at: string;
  snapshot: RecordItem;
};
export type Dashboard = {
  total_records: number;
  today_records: number;
  active_projects: number;
  draft_records: number;
  recent_records: RecordItem[];
  recent_projects: Project[];
};
export const emptyDocument: Document = {
  type: "doc",
  content: [{ type: "paragraph" }],
};
export const today = () => new Date().toLocaleDateString("sv-SE");
export const formatDate = (value: string, time = false) =>
  new Date(value).toLocaleString(
    "zh-CN",
    time
      ? { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }
      : { year: "numeric", month: "long", day: "numeric" },
  );

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/v1" + path, {
      ...options,
      headers:
        options.body instanceof FormData
          ? options.headers
          : { "Content-Type": "application/json", ...options.headers },
    });
  } catch {
    throw new ApiError(0, "连接暂时中断，输入已保留，请重试保存。");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const detail = data.detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail?.message ||
          (Array.isArray(detail)
            ? "请检查必填字段和输入内容。"
            : "请求未完成，请稍后重试。");
    throw new ApiError(response.status, message);
  }
  return response.json();
}
export const write = <T>(path: string, method: string, body: unknown) =>
  api<T>(path, { method, body: JSON.stringify(body) });
export function params(values: Record<string, string | undefined>) {
  const result = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value) result.set(key, value);
  });
  return result.size ? "?" + result.toString() : "";
}
