import { responseRequestId } from "./error-presentation";
import { attachHttpCause, HttpResponseFailure, isHtmlErrorBody } from "./user-facing-error";
import { appFetch as fetch } from "@/lib/base-path";

export interface Department {
  id: string;
  name: string;
  parent_id: string | null;
  path: string;
  depth: number;
  member_count: number;
}
export interface DepartmentDirectory { items: Department[]; revision: string }
export interface DepartmentUpdate {
  department_id: string | null;
  name: string;
  parent_id: string | null;
  revision: string;
  retire: boolean;
}
export interface RuleConditions {
  department: string;
  title: string;
  department_id?: string;
  include_descendants?: boolean;
}
export interface GroupRule extends RuleConditions { revision: number }
export interface OrganizationProfile extends Pick<RuleConditions, "department" | "title"> {
  department_ids?: string[];
  directory_revision?: string;
  manager_id: string | null;
  manager_label: string | null;
  revision: number;
}
export interface RulePreview {
  token?: string;
  added?: RulePreview["items"];
  removed?: RulePreview["items"];
  added_count?: number;
  removed_count?: number;
  total: number;
  items: { user_id: string; display_name: string | null; email: string }[];
}

export interface AccessGroup {
  id: string;
  team_id: string;
  workspace_id: string | null;
  name: string;
  description: string;
  status: string;
  member_count: number;
  directory_managed?: boolean;
  membership_rule?: GroupRule | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccessGroupMember {
  group_id: string;
  user_id: string;
  role: string;
  email: string | null;
  display_name: string | null;
  created_at: string;
}

export interface ResourceGrant {
  id: string;
  team_id: string;
  resource_kind: string;
  resource_id: string;
  principal_type: string;
  principal_id: string;
  permission: string;
  effect: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface PermissionExplainResult {
  allowed: boolean;
  reason: string;
  shadow: boolean;
  grant_id: string | null;
  access_context: {
    user_id?: string;
    team_id?: string;
    workspace_id?: string;
    workspace_role?: string;
    team_role?: string | null;
    group_ids?: string[];
    policy_epoch?: number;
    is_team_admin?: boolean;
  };
}

export class AdminAccessError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Server request ID, for diagnostics only (Copy Diagnostics or collapsed section). */
    public requestId?: string,
    /** Raw backend detail (e.g. "group not found"), only to select localized explanations, never shown directly. */
    public reason?: string,
  ) {
    super(message);
    this.name = "AdminAccessError";
  }
}

export type AdminAccessErrorKey =
  | "error_skill_approval_required"
  | "error_conflict"
  | "error_not_found_member"
  | "error_not_found_user"
  | "error_not_found_group"
  | "error_not_found_space"
  | "error_space_archived"
  | "error_not_found"
  | "error_invalid"
  | "action_failed";

/**
 * User-facing access-control failure copy (keys under admin.access). Check error code first, then status/known backend detail:
 * E_SKILL_APPROVAL_REQUIRED = skill not approved; 409 = already exists; 404 = member / user / group / space not found;
 * 422 = invalid parameters; otherwise generic copy. Compare detail prefixes longest-first ("group member …" before "group …").
 */
export function adminAccessErrorKey(error: unknown): AdminAccessErrorKey {
  if (!(error instanceof AdminAccessError)) return "action_failed";
  const reason = (error.reason ?? "").toLowerCase();
  if (error.code === "E_SKILL_APPROVAL_REQUIRED") return "error_skill_approval_required";
  if (error.code === "workspace_archived") return "error_space_archived";
  if (error.status === 409) return "error_conflict";
  if (error.status === 404) {
    if (reason.startsWith("group member ")) return "error_not_found_member";
    if (reason.startsWith("user ")) return "error_not_found_user";
    if (reason.startsWith("group ")) return "error_not_found_group";
    if (reason.startsWith("workspace ")) return "error_not_found_space";
    return "error_not_found";
  }
  if (error.status === 422) return "error_invalid";
  return "action_failed";
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, credentials: "include" });
  if (!r.ok) {
    const detail = await r.json().catch(() => ({}));
    const responseCode = detail?.detail?.error?.code ?? detail?.detail?.code ?? detail?.code;
    const code = responseCode ?? "error";
    // Pages show localized explanations via adminAccessErrorKey; raw API text, status and error codes are never shown directly,
    // only in diagnostics (Copy Diagnostics or collapsed section).
    const message =
      detail?.detail?.error?.message ?? detail?.detail?.message;
    throw attachHttpCause(
      new AdminAccessError(
        r.status,
        code,
        typeof message === "string" ? message : "",
        responseRequestId(r),
        typeof detail?.detail === "string" ? detail.detail : undefined,
      ),
      new HttpResponseFailure(
        r.status,
        typeof responseCode === "string" ? responseCode : undefined,
        isHtmlErrorBody("", r.headers.get("content-type")),
      ),
    );
  }
  if (r.status === 204) return undefined as T;
  return r.json();
}

export function fetchAccessGroups(): Promise<{ items: AccessGroup[] }> {
  return req("/api/v1/groups");
}

export function createAccessGroup(input: {
  name: string;
  description?: string;
  workspace_id?: string | null;
  membership_rule?: RuleConditions;
  preview_token?: string;
}, teamId?: string): Promise<AccessGroup> {
  return req("/api/v1/groups", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(teamId ? { "X-Team-Id": teamId } : {}) },
    body: JSON.stringify(input),
  });
}

export function fetchDepartments(teamId: string): Promise<DepartmentDirectory> {
  return req("/api/v1/teams/" + encodeURIComponent(teamId) + "/departments", {
    cache: "no-store", headers: { "X-Team-Id": teamId },
  });
}

function postDepartment(teamId: string, update: DepartmentUpdate): Promise<{ id: string }> {
  return req("/api/v1/teams/" + encodeURIComponent(teamId) + "/departments", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Team-Id": teamId }, body: JSON.stringify(update),
  });
}

function interrupted(error: unknown): boolean {
  return error instanceof TypeError || error instanceof SyntaxError ||
    (error instanceof AdminAccessError && [408, 502, 503, 504].includes(error.status));
}

export async function saveDepartment(teamId: string, update: DepartmentUpdate): Promise<{ id: string }> {
  const id = update.department_id;
  if (!update.retire || !id) return postDepartment(teamId, update);
  // A lost response can mean the retirement committed. Never replay a create,
  // target a same-named replacement or automatically accept a new tree revision.
  for (let attempt = 0; ; attempt++) {
    try {
      return await postDepartment(teamId, update);
    } catch (err) {
      const reference = err instanceof AdminAccessError ? err.requestId : undefined;
      const stale = err instanceof AdminAccessError && err.code === "department_stale";
      if (!interrupted(err) && !stale) throw err;
      let latest: DepartmentDirectory;
      try {
        latest = await fetchDepartments(teamId);
      } catch (readFailure) {
        if (readFailure instanceof AdminAccessError && [401, 403].includes(readFailure.status)) throw readFailure;
        throw new AdminAccessError(0, "retirement_unconfirmed", "", reference);
      }
      if (!latest.items.some(item => item.id === id)) return { id };
      if (stale || latest.revision !== update.revision) throw new AdminAccessError(409, "department_stale", "", reference);
      if (attempt > 0) throw new AdminAccessError(0, "retirement_interrupted", "", reference);
    }
  }
}

export function deleteRuleGroup(teamId: string, groupId: string, revision: number): Promise<void> {
  return req(`/api/v1/groups/${encodeURIComponent(groupId)}?revision=${revision}`, {
    method: "DELETE", headers: { "X-Team-Id": teamId },
  });
}

function organizationPath(teamId: string, userId: string) {
  return `/api/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}/organization`;
}

export function fetchOrganizationProfile(teamId: string, userId: string): Promise<OrganizationProfile> {
  return req(organizationPath(teamId, userId), { cache: "no-store", headers: { "X-Team-Id": teamId } });
}

export interface ProfileImpact {
  added: string[];
  removed: string[];
  retained_by_name: string[];
}

export function previewOrganizationProfile(teamId: string, userId: string, profile: Omit<OrganizationProfile, "manager_label">): Promise<ProfileImpact> {
  return req(organizationPath(teamId, userId) + "/preview", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Team-Id": teamId }, body: JSON.stringify(profile),
  });
}

export function saveOrganizationProfile(teamId: string, userId: string, profile: Omit<OrganizationProfile, "manager_label">): Promise<OrganizationProfile> {
  return req(organizationPath(teamId, userId), {
    method: "PUT", headers: { "Content-Type": "application/json", "X-Team-Id": teamId }, body: JSON.stringify(profile),
  });
}

export function previewGroupRule(teamId: string, conditions: RuleConditions & { group_id?: string }): Promise<RulePreview> {
  return req("/api/v1/group-rules/preview", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Team-Id": teamId }, body: JSON.stringify(conditions),
  });
}

export function saveGroupRule(teamId: string, groupId: string, rule: GroupRule & { preview_token?: string }): Promise<GroupRule> {
  return req(`/api/v1/groups/${encodeURIComponent(groupId)}/rule`, {
    method: "PUT", headers: { "Content-Type": "application/json", "X-Team-Id": teamId }, body: JSON.stringify(rule),
  });
}

export function fetchGroupMembers(groupId: string): Promise<{ items: AccessGroupMember[] }> {
  return req(`/api/v1/groups/${encodeURIComponent(groupId)}/members`);
}

export function addGroupMember(
  groupId: string,
  input: { user_id: string; role?: string },
): Promise<AccessGroupMember> {
  return req(`/api/v1/groups/${encodeURIComponent(groupId)}/members`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function removeGroupMember(groupId: string, userId: string): Promise<void> {
  return req(`/api/v1/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

export function fetchResourceGrants(): Promise<{ items: ResourceGrant[] }> {
  return req("/api/v1/resource-grants");
}

export function createResourceGrant(input: {
  resource_kind: string;
  resource_id: string;
  principal_type: string;
  principal_id: string;
  permission: string;
  effect: string;
  expires_at?: string | null;
}): Promise<ResourceGrant> {
  return req("/api/v1/resource-grants", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function revokeResourceGrant(grantId: string): Promise<void> {
  return req(`/api/v1/resource-grants/${encodeURIComponent(grantId)}`, {
    method: "DELETE",
  });
}

export function explainPermission(input: {
  workspace_id: string;
  resource_kind: string;
  resource_id: string;
  permission: string;
}): Promise<PermissionExplainResult> {
  return req("/api/v1/permissions/explain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
