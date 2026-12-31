import { useQuery } from "@tanstack/react-query";
import { api, type RecordItem } from "./api";

export const factors = {
  relevance: "课题相关性",
  evidence: "结果与证据",
  reproducibility: "可复现性",
  insight: "解释与下一步",
};

type Dimensions = Record<keyof typeof factors, number>;

export type ScoredRecord = Pick<
  RecordItem,
  | "fields"
  | "predecessor_ids"
  | "title"
  | "experiment_date"
  | "status"
  | "kind"
  | "plain_text"
  | "conditions"
  | "results"
  | "thoughts"
  | "next_steps"
> & {
  record_id: string;
  record_version: number;
  score: number;
  agent_score: number;
  manual_score: number | null;
  original_agent_score: number | null;
  excerpts: Partial<
    Record<"conditions" | "results" | "thoughts" | "next_steps", string>
  >;
  factors: Dimensions;
  reasons: string[];
};

export type Insights = {
  project_id: string;
  project_version: number;
  model_version: number;
  weights: Dimensions;
  bias: number;
  items: ScoredRecord[];
};

export function useInsights(projectId?: string | null) {
  return useQuery({
    queryKey: ["insights", projectId],
    enabled: !!projectId,
    networkMode: "always",
    queryFn: ({ signal }) =>
      api<Insights>("/projects/" + projectId + "/insights", { signal }),
  });
}
