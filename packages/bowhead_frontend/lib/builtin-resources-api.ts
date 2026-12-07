/**
 * Built-in Plugin and Tool state (Capability Center tech design §8.5–§8.6, IA P1 tech design §2.3).
 *
 * Built-in Tools have one Team switch each and a general built-in Plugin's Tools switch as a group; only the
 * settings assistant's Plugins keep a Team and a personal switch of their own.
 *
 * Endpoint authorization remains server-side. Readers return `null` on unavailable responses, so
 * pages fall back to the read-only catalog instead of showing an error.
 */
import { apiFetch, readApiError } from "./api-client";
import type { Locale } from "./locale";

export type ToolRisk = "read" | "compute" | "artifact_write" | "external_write" | "destructive";

export interface BuiltinPluginState {
  name: string;
  version: number;
  family: "general" | "settings";
  selectable: boolean;
  listing: Partial<Record<Locale, { name: string; description: string }>>;
  tools: string[];
  tool_count: number;
  skill_count: number;
  /** The `skill_ref.id` of each Skill it grants (absent on older servers). */
  skill_ids?: string[];
  prompt_modules: string[];
  availability: string[];
  /** Settings assistant Plugins only: turned off for the team (there is no personal switch). Always false for general Plugins. */
  team_disabled: boolean;
  /** Ready while at least one of its Tools is configured (absent on older servers). */
  ready?: boolean;
  unavailable_tools?: string[];
  /** Every Tool it brings is left out by a deployment switch (absent on older servers). */
  not_in_deployment?: boolean;
  /** Every Tool it brings is turned off for the team, so it contributes nothing (absent on older servers). */
  tools_disabled_by_team?: boolean;
}

export interface BuiltinToolState {
  name: string;
  risk: ToolRisk;
  enabled: boolean;
  /** Whether the Tool can run for this team and person, and why not (one resolver with the Plugins page). */
  readiness?: BuiltinToolReadiness;
  /** False when only built-in helpers use it, so no editor offers it (absent on older servers). */
  agent_selectable?: boolean;
  /** Every call waits for the member who started the task (send_email); absent on older servers. */
  requester_confirms?: boolean;
}

/** The newest recorded Team switch change of a built-in Tool. */
export interface BuiltinToolChange {
  enabled: boolean;
  at: string;
  /** The person's display name; null when the account has none or is gone. */
  actor_name: string | null;
}

export type BuiltinToolReadinessState = "ready" | "needs_team_setup" | "needs_my_setup" | "not_in_deployment" | "unknown";

export interface BuiltinToolReadiness {
  state: BuiltinToolReadinessState;
  reason: string | null;
}

/** `external_tool` is a team connection's Tool, keyed by the catalog's `stable_ref`. */
export type ImpactKind = "builtin_plugin" | "team_plugin" | "builtin_tool" | "external_tool";

/** How a team Agent got one Tool; an Agent can have it in more than one way. */
export type ToolVia =
  | { kind: "selected" }
  | { kind: "connection"; id: string }
  | { kind: "builtin_plugin"; name: string }
  | { kind: "team_plugin"; id: string; name: string };

export interface ImpactAgent {
  id: string;
  name: string;
  display_name: string;
  /** The Agent page, when the viewer may open it; null when they may not. */
  href?: string | null;
  /** Tools only. */
  via?: ToolVia[];
}

export interface DisableImpact {
  kind: ImpactKind;
  id: string;
  system_agents: { name: string }[];
  /** Enabled team Agents. */
  team_agents: ImpactAgent[];
  disabled_team_agents?: ImpactAgent[];
  /** Scheduled tasks of the enabled Agents and built-in helpers. */
  scheduled_tasks: { id: string; name: string; agent_id: string }[];
  /** External Tools: whether built-in helpers are offered it at run time. */
  builtin_helpers?: boolean;
}

async function readOrNull<T>(path: string): Promise<T | null> {
  const response = await apiFetch(path);
  if (response.status === 404) return null;
  if (!response.ok) throw await readApiError(response);
  return response.json() as Promise<T>;
}

async function put(path: string, body: unknown): Promise<void> {
  const response = await apiFetch(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await readApiError(response);
}

export interface BuiltinPluginsView {
  plugins: BuiltinPluginState[];
}

export async function fetchBuiltinPlugins(): Promise<BuiltinPluginsView | null> {
  const data = await readOrNull<BuiltinPluginsView>("/api/v1/builtin-plugins");
  return data ? { plugins: data.plugins } : null;
}

export async function fetchBuiltinTools(): Promise<BuiltinToolState[] | null> {
  const data = await readOrNull<{ tools: BuiltinToolState[] }>("/api/v1/builtin-tools");
  return data ? data.tools : null;
}

/** Who last turned a built-in Tool on or off for the team, and when; null when no change is recorded (owners and administrators). */
export async function fetchBuiltinToolLastChange(name: string): Promise<BuiltinToolChange | null> {
  const response = await apiFetch(`/api/v1/builtin-tools/${encodeURIComponent(name)}/last-change`);
  if (!response.ok) throw await readApiError(response);
  return ((await response.json()) as { change: BuiltinToolChange | null }).change;
}

/** Settings assistant Plugins only. */
export function setBuiltinPluginTeamState(name: string, disabled: boolean): Promise<void> {
  return put(`/api/v1/builtin-plugins/${encodeURIComponent(name)}/team-state`, { disabled });
}

/** Turn every Tool of a general built-in Plugin on or off for the team (owners and administrators). */
export function setBuiltinPluginToolStates(
  name: string,
  state: { enabled: boolean; acknowledge_risk?: boolean },
): Promise<void> {
  return put(`/api/v1/builtin-plugins/${encodeURIComponent(name)}/tool-states`, { acknowledge_risk: false, ...state });
}

export function setBuiltinToolTeamState(
  name: string,
  state: { enabled: boolean; acknowledge_risk?: boolean },
): Promise<void> {
  return put(`/api/v1/builtin-tools/${encodeURIComponent(name)}/team-state`, { acknowledge_risk: false, ...state });
}

/** How many Agents and active scheduled tasks use a resource; the counts of the lists `fetchDisableImpact` returns. */
export interface UsageCounts {
  /** Enabled team Agents. */
  team_agents: number;
  disabled_team_agents?: number;
  system_agents: number;
  scheduled_tasks: number;
  /** External Tools and connections: whether built-in helpers are offered them at run time. */
  builtin_helpers?: boolean;
}

export interface UsageSummary {
  builtin_tools: Record<string, UsageCounts>;
  builtin_plugins: Record<string, UsageCounts>;
  team_plugins: Record<string, UsageCounts>;
  /** Keyed by the catalog's `stable_ref`; team Agents (built-in helpers are a fact, `builtin_helpers`). */
  external_tools: Record<string, UsageCounts>;
  /** Keyed by connection (team Tool source) id: the union of its Tools. */
  connections?: Record<string, UsageCounts>;
}

/** Owners and team administrators only, like the impact preview. */
export async function fetchUsageSummary(): Promise<UsageSummary | null> {
  return readOrNull<UsageSummary>("/api/v1/resources/usage-summary");
}

export async function fetchDisableImpact(kind: ImpactKind, id: string): Promise<DisableImpact | null> {
  return readOrNull<DisableImpact>(`/api/v1/resources/impact?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`);
}

/** How a team Agent reaches a general built-in Plugin's Tools (the detail page's 怎么用上的). */
export type UsageVia =
  | { kind: "selected_plugin" }
  | { kind: "team_plugin"; id: string; name: string }
  | { kind: "selected_tools"; tools: string[] }
  | { kind: "builtin_plugin"; name: string }
  | { kind: "builtin" };

export interface UsageAgent {
  id: string;
  kind: "team" | "system";
  name: string;
  display_name: string;
  description: string;
  owner_user_id: string | null;
  owner_name: string | null;
  /** Where the viewer may open the Agent; null when they may not. */
  href: string | null;
  runs_30d: number;
  last_run_at: string | null;
  schedule_count: number;
  /** Built-in Plugins only. */
  via?: UsageVia;
}

export interface UsageSchedule {
  id: string;
  name: string;
  agent_id: string;
  agent_name: string;
  cron?: string;
  tz?: string;
  next_run_at?: string | null;
  last_run_at?: string | null;
  failure_count?: number;
  owner_user_id?: string | null;
  owner_name?: string | null;
}

export interface UsageDetail {
  kind: ImpactKind;
  id: string;
  agents: UsageAgent[];
  schedules: UsageSchedule[];
  totals: { team_agents: number; system_agents: number; scheduled_tasks: number; runs_30d: number; last_run_at: string | null };
}

/** Who uses one resource, for the Plugin detail page (owners and team administrators); null when it does not exist. */
export async function fetchUsageDetail(kind: ImpactKind, id: string): Promise<UsageDetail | null> {
  return readOrNull<UsageDetail>(`/api/v1/resources/usage?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`);
}
