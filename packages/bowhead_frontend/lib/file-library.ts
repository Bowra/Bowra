import type { FileDTO } from "./api";
import { apiJson } from "./api-client";

export const FILE_LIBRARY_PATHS = {
  files: "/files/",
  storage: "/files/storage/",
  trash: "/files/trash/",
} as const;

export type FileLibraryPage = keyof typeof FILE_LIBRARY_PATHS;

export const libraryViews = ["deliverables", "uploads", "run", "all"] as const;
export type LibraryView = (typeof libraryViews)[number] | "trash";

export function fileLibraryListHref(view: (typeof libraryViews)[number], sort?: "size"): string {
  const params = new URLSearchParams();
  if (view !== "deliverables") params.set("view", view);
  if (sort) params.set("sort", sort);
  return FILE_LIBRARY_PATHS.files + (params.size ? "?" + params.toString() : "");
}

export interface LibraryFile extends FileDTO {
  delivered_at: string | null;
  version_delivered_at?: string | null;
  recover_until: string | null;
  views: LibraryView[];
  lineage_id: string;
  kb_known: boolean;
  uncertain_upload?: boolean;
  kb_artifact_id?: string | null;
  pinned: boolean;
  kept: boolean;
  retention_reason?: string;
  retention_days?: number | null;
}
export type LibraryPage = { items: LibraryFile[]; next_cursor: string | null; previous_cursors?: string[] | null };
export type MemberStorageUsage = {
  tier: "pro" | "ultra";
  used_bytes: number;
  reserved_bytes: number;
  limit_bytes: number;
  remaining_bytes: number;
};
export type LibrarySummary = {
  counts: Partial<Record<LibraryView, number>>;
  bytes: Partial<Record<"assets" | "run" | "trash", number>>;
  storage_quota?: MemberStorageUsage;
};
const base = "/api/v1/files/library";
export function libraryRead<T>(suffix: string, signal?: AbortSignal) {
  return apiJson<T>(base + suffix, { cache: "no-store", signal });
}
export function keepLibraryVersion(file: LibraryFile) {
  return apiJson(base + "/items/" + encodeURIComponent(file.file_id) + "/keep", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kept: !file.kept }),
  });
}
