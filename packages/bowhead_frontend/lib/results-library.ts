import { apiJson } from "./api-client";
import { reportDisplayTitle } from "./report-title";
import type { ReportStatus } from "./api";
import { sessionHref } from "./session-path";
import { writeResultsRoute } from "./results-workspace-route";

export const resultViews = ["all", "reports", "deliverables", "shared"] as const;
export type ResultView = (typeof resultViews)[number];
type BaseRow = {
  key: string;
  title: string;
  created_at: string;
  event_at: string;
  workspace_id: string;
  source?: { session_id: string; title?: string };
  capabilities: string[];
};
export type FileResult = BaseRow & {
  kind: "artifact";
  file_id: string;
  format: string;
  mime: string;
  version_no: number;
  version_delivered_at?: string | null;
  related_canvas_id?: string;
  open_session_id?: string;
};
export type ReportResult = BaseRow & {
  kind: "report";
  session_id: string;
  canvas_id: string;
  sections_count: number;
  status: ReportStatus;
  effective_status: ReportStatus;
  shared: boolean;
};
export type LibraryResult = FileResult | ReportResult;
export type ResultPage = {
  items: LibraryResult[];
  issues: { source: "reports" | "deliverables"; code: string }[];
  selection: null | { state: "ready"; item: LibraryResult } | { state: "unavailable" };
  next_cursor: string | null;
};
export type Target = { kind: LibraryResult["kind"]; id: string };
export type Filters = {
  view: ResultView;
  q: string;
  sort: "oldest" | "newest";
  scope: "current" | "all_spaces";
  workspace_id?: string;
  source_session_id?: string;
  source_query?: string;
  report_state?: "archived";
  include_empty?: boolean;
};
export const resultId = (item: LibraryResult) => (item.kind === "report" ? item.canvas_id : item.file_id);
export const resultTitle = (item: LibraryResult) =>
  item.kind === "report"
    ? reportDisplayTitle({
        title: item.title,
        id: item.canvas_id,
        first_section_title: null,
        created_at: item.created_at,
      })
    : item.title;

export function readResultLocation(params: URLSearchParams, active: string) {
  const view = resultViews.find((key) => params.get("view") === key) ?? "all";
  const filters: Filters = {
    view,
    q: params.get("q") ?? "",
    sort: params.get("sort") === "oldest" ? "oldest" : "newest",
    scope: params.get("scope") === "all_spaces" ? "all_spaces" : "current",
  };
  if (filters.scope === "current") filters.workspace_id = params.get("workspace_id") || active;
  if (view === "reports") {
    if (params.get("report_state") === "archived") filters.report_state = "archived";
    if (params.get("include_empty") === "true") filters.include_empty = true;
  }
  if (view === "deliverables") {
    filters.source_session_id = params.get("source_session_id") || undefined;
    filters.source_query = params.get("source_query") || undefined;
  }
  const report = params.get("canvas_id");
  const file = params.get("artifact_id");
  const target: Target | undefined = report ? { kind: "report", id: report } : file ? { kind: "artifact", id: file } : undefined;
  return { filters, target };
}

export function resultsHref(filters: Filters, target?: Target) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (
      !value ||
      (key === "view" && value === "all") ||
      (key === "scope" && value === "current") ||
      (key === "sort" && value === "newest")
    )
      continue;
    params.set(key, String(value));
  }
  if (target) params.set(target.kind === "report" ? "canvas_id" : "artifact_id", target.id);
  return "/results/" + (params.size ? "?" + params.toString() : "");
}

export function legacyResultHref(page: "reports" | "files", params: URLSearchParams) {
  if (page === "files" && (params.has("focus") || params.get("view") !== "deliverables")) return null;
  const next = new URLSearchParams({ view: page === "files" ? "deliverables" : "reports" });
  for (const key of ["q", "workspace_id", ...(page === "reports" ? ["exports", "canvas_id"] : [])]) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  if (!next.has("workspace_id") && params.get("scope") === "all_spaces") next.set("scope", "all_spaces");
  const source = params.get("session_id");
  if (page === "files" && source) next.set(params.get("source_title") ? "source_session_id" : "source_query", source);
  return "/results/?" + next.toString();
}

export function workbenchHref(file: FileResult) {
  if (!file.open_session_id || !file.capabilities.includes("open")) return null;
  const url = writeResultsRoute(new URL(sessionHref(file.open_session_id), window.location.origin), {
    type: "artifact",
    artifactId: file.file_id,
  });
  return url.pathname + url.search;
}

export function queryResults(filters: Filters, signal: AbortSignal, target?: Target, cursor?: string) {
  return apiJson<ResultPage>("/api/v1/results/library/query", {
    method: "POST",
    cache: "no-store",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...filters, limit: 50, target, cursor }),
  });
}
