import { apiFetch, readApiError } from "./api-client";
import { spaceHeader } from "./space-storage";
import type { SubagentDraftRequestContext } from "./subagent-draft-context";
import type { AgentExactSkillGrant } from "./agents-api";

export interface TeamPlugin {
  id: string;
  team_id: string;
  name: string;
  description: string;
  status: "active" | "disabled";
  revision: number;
  row_version: number;
  content_hash: string;
  tool_refs: string[];
  skill_grants: AgentExactSkillGrant[];
  agent_count: number;
  /** When the Plugin was created and who saved the current revision (absent on older servers). */
  created_at?: string;
  revision_created_at?: string;
  revision_created_by?: string | null;
  /** `GET /team-capabilities/{id}` only: the saver's name in this team, null when unknown. */
  revision_created_by_name?: string | null;
}

/** What one saved revision changed against the one before it. */
export type TeamPluginRevisionChange =
  | { kind: "created"; tools: number; skills: number }
  | { kind: "unchanged" }
  | {
      kind: "changed";
      tools_added: string[];
      tools_removed: string[];
      skills_added: string[];
      skills_removed: string[];
      /** Skill ids whose stored grant changed (a newer approved revision or other permissions). */
      skills_updated: string[];
      renamed_from: string | null;
      description_changed: boolean;
    };

export interface TeamPluginRevision {
  revision: number;
  current: boolean;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  name: string;
  change: TeamPluginRevisionChange;
}

export interface TeamPluginRevisionPage {
  items: TeamPluginRevision[];
  /** Pass as `before` for the next older page; null when there is none. */
  next_before: number | null;
}

export interface TeamPluginInput {
  name: string;
  description: string;
  tool_refs: string[];
  skill_grants: AgentExactSkillGrant[];
}

/** A preset Plugin for a configured team connection. It fills the create form. */
export interface TeamPluginTemplate {
  id: string;
  kind: string;
  connection_id: string;
  connection_name: string;
  tool_refs: string[];
  skill_grants: AgentExactSkillGrant[];
}

export interface TeamPluginTemplates {
  templates: TeamPluginTemplate[];
  notion_setup_required?: boolean;
}

async function result<T>(response: Response): Promise<T> {
  if (!response.ok) throw await readApiError(response);
  return response.json() as Promise<T>;
}

export async function listTeamPlugins(context?: SubagentDraftRequestContext): Promise<TeamPlugin[]> {
  return result(await apiFetch("/api/v1/team-capabilities", context ? { headers: spaceHeader(context) } : undefined));
}

/** One Team Plugin; members get 404 for a disabled one. */
export async function getTeamPlugin(id: string): Promise<TeamPlugin> {
  return result(await apiFetch(`/api/v1/team-capabilities/${encodeURIComponent(id)}`));
}

/** Change history, newest first, for owners and team administrators. */
export async function listTeamPluginRevisions(id: string, before?: number | null): Promise<TeamPluginRevisionPage> {
  const query = before ? `?${new URLSearchParams({ before: String(before) }).toString()}` : "";
  return result(await apiFetch(`/api/v1/team-capabilities/${encodeURIComponent(id)}/revisions${query}`));
}

export async function createTeamPlugin(input: TeamPluginInput): Promise<TeamPlugin> {
  return result(await apiFetch("/api/v1/team-capabilities", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }));
}

export async function updateTeamPlugin(id: string, rowVersion: number, input: TeamPluginInput): Promise<TeamPlugin> {
  return result(await apiFetch(`/api/v1/team-capabilities/${encodeURIComponent(id)}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, row_version: rowVersion }),
  }));
}

export async function setTeamPluginEnabled(id: string, rowVersion: number, enabled: boolean): Promise<TeamPlugin> {
  return result(await apiFetch(`/api/v1/team-capabilities/${encodeURIComponent(id)}/status`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ row_version: rowVersion, enabled }),
  }));
}

export async function deleteTeamPlugin(id: string, rowVersion: number): Promise<void> {
  const response = await apiFetch(`/api/v1/team-capabilities/${encodeURIComponent(id)}?row_version=${rowVersion}`, { method: "DELETE" });
  if (!response.ok) throw await readApiError(response);
}

export async function listTeamPluginTemplates(): Promise<TeamPluginTemplates> {
  return result(await apiFetch("/api/v1/team-builtin-tools/plugin-templates"));
}
