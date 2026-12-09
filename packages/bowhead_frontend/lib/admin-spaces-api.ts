import { apiFetch, readApiError, type ApiError } from "./api-client";
import type { TeamRole } from "./admin-members-api";
import type { SpaceRole } from "./space-roles";

export type TeamSpaceStatus = "active" | "archived";

export interface TeamSpaceRow {
  workspace_id: string;
  name: string;
  description: string | null;
  status: TeamSpaceStatus;
  member_count: number;
  admin_count: number;
  caller_membership: "admin" | "member" | "viewer" | null;
  created_at: string;
  updated_at: string;
  revision: number;
  can_permanently_delete?: boolean;
  deletion_pending?: boolean;
  deletion_retrying?: boolean;
  deletion_retry?: { code: string; next_attempt_at: string };
  deletion_restore_blocked?: boolean;
  deletion_failure?: { code: string; eligible_at?: string };
}

/** One person in a Space's roster, as Team governance reads it: their Space role and their Team role. */
export interface SpaceMemberRow {
  user_id: string;
  email: string;
  display_name: string | null;
  role: SpaceRole;
  joined_at: string | null;
  /** Null when the person is no longer an active member of the team. */
  team_role: TeamRole | null;
}

export class AdminSpacesError extends Error {
  readonly requestId?: ApiError["requestId"];
  readonly diagnostics?: ApiError["diagnostics"];
  readonly validationIssues?: ApiError["validationIssues"];

  constructor(public status: number, public code: string, message: string, source?: ApiError) {
    super(message);
    this.name = "AdminSpacesError";
    this.requestId = source?.requestId;
    this.diagnostics = source?.diagnostics;
    this.validationIssues = source?.validationIssues;
    if (source) this.cause = source;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) {
    const error = await readApiError(response);
    throw new AdminSpacesError(
      error.status,
      error.code ?? "error",
      error.message,
      error,
    );
  }
  return response.json();
}

export async function fetchTeamSpaces(options: {
  status?: "active" | "archived" | "all";
  q?: string;
} = {}): Promise<TeamSpaceRow[]> {
  const items: TeamSpaceRow[] = [];
  let cursor: string | null = null;
  do {
    const page = await fetchTeamSpacesPage({
      status: options.status ?? "active",
      q: options.q,
      pageSize: 100,
      cursor,
    });
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

export function fetchTeamSpacesPage(options: {
  status: "active" | "archived" | "all";
  q?: string;
  pageSize: number;
  cursor?: string | null;
}): Promise<{ items: TeamSpaceRow[]; next_cursor: string | null }> {
  const params = new URLSearchParams({
    status: options.status,
    page_size: String(options.pageSize),
  });
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.cursor) params.set("cursor", options.cursor);
  return request(`/api/v1/admin/spaces?${params.toString()}`);
}

export function createTeamSpace(body: {
  name: string;
  description?: string | null;
  set_as_current?: boolean;
}): Promise<TeamSpaceRow> {
  return request("/api/v1/admin/spaces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** One Space of the team, for a link that opens its details. */
export function fetchTeamSpace(workspaceId: string): Promise<TeamSpaceRow> {
  return request(`/api/v1/admin/spaces/${encodeURIComponent(workspaceId)}`);
}

/** A Space's members with their Space and Team roles; Team owners and administrators read any Space of the team. */
export function fetchTeamSpaceMembers(workspaceId: string): Promise<{ items: SpaceMemberRow[] }> {
  return request(`/api/v1/admin/spaces/${encodeURIComponent(workspaceId)}/members`);
}

export function archiveTeamSpace(
  workspaceId: string,
  expectedRevision: number,
): Promise<TeamSpaceRow> {
  return request(
    `/api/v1/admin/spaces/${encodeURIComponent(workspaceId)}/archive`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_revision: expectedRevision }),
    },
  );
}

export function restoreTeamSpace(
  workspaceId: string,
  expectedRevision: number,
  recoveryAdminUserId?: string,
): Promise<TeamSpaceRow> {
  return request(
    `/api/v1/admin/spaces/${encodeURIComponent(workspaceId)}/restore`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expected_revision: expectedRevision,
        recovery_admin_user_id: recoveryAdminUserId || null,
      }),
    },
  );
}


export function permanentlyDeleteTeamSpace(workspaceId: string): Promise<{ status: "pending" | "completed" }> {
  return request(`/api/v1/admin/spaces/${encodeURIComponent(workspaceId)}/permanent-delete`, { method: "POST" });
}
