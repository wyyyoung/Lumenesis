import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export type Paper = {
  id: string;
  title: string;
  filename: string;
  pages: number;
  size_bytes: number;
  created_at: string;
  details?: {
    authors?: string;
    year?: string;
    journal?: string;
    doi?: string;
    source_url?: string;
    abstract?: string;
    relevance?: string;
    scope?: string;
  };
};

export type Passage = {
  paper_id: string;
  title: string;
  filename: string;
  page: number;
  text: string;
  matched_terms: string[];
  score: number;
};

export type RecordEvidence = {
  record_id: string;
  record_version: number;
  passages: Passage[];
  summary: string;
};

export const libraryPath = (projectId: string) =>
  "/projects/" + projectId + "/literature";

export function paperLink(projectId: string, id: string, page = 1) {
  return "/api/v1" + libraryPath(projectId) + "/" + id + "/file#page=" + page;
}

export function usePapers(projectId: string) {
  return useQuery({
    queryKey: ["literature", projectId, "papers"],
    queryFn: ({ signal }) => api<Paper[]>(libraryPath(projectId), { signal }),
  });
}

export function useEvidence(projectId: string) {
  return useQuery({
    queryKey: ["literature", projectId, "evidence"],
    queryFn: ({ signal }) =>
      api<{ items: RecordEvidence[] }>(libraryPath(projectId) + "/evidence", {
        signal,
      }),
  });
}
