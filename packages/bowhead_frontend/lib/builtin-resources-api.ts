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
  prompt_modules: string[];
  availability: string[];
  /** Settings assistant Plugins only: turned off for the team / for this person. Always false for general Plugins. */
  team_disabled: boolean;
  my_disabled: boolean;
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
}

export type BuiltinToolReadinessState = "ready" | "needs_team_setup" | "needs_my_setup" | "not_in_deployment" | "unknown";

export interface BuiltinToolReadiness {
  state: BuiltinToolReadinessState;
  reason: string | null;
}

export type ImpactKind = "builtin_plugin" | "team_plugin" | "builtin_tool";

export interface DisableImpact {
  kind: ImpactKind;
  id: string;
  system_agents: { name: string }[];
  team_agents: { id: string; name: string; display_name: string }[];
  scheduled_tasks: { id: string; name: string; agent_id: string }[];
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

/** Settings assistant Plugins only. */
export function setBuiltinPluginTeamState(name: string, disabled: boolean): Promise<void> {
  return put(`/api/v1/builtin-plugins/${encodeURIComponent(name)}/team-state`, { disabled });
}

/** Settings assistant Plugins only. */
export function setBuiltinPluginMyState(name: string, disabled: boolean): Promise<void> {
  return put(`/api/v1/builtin-plugins/${encodeURIComponent(name)}/my-state`, { disabled });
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
  team_agents: number;
  system_agents: number;
  scheduled_tasks: number;
}

export interface UsageSummary {
  builtin_tools: Record<string, UsageCounts>;
  builtin_plugins: Record<string, UsageCounts>;
  team_plugins: Record<string, UsageCounts>;
  /** Keyed by the catalog's `stable_ref`; team Agents only (built-in helpers are reported per Tool Source). */
  external_tools: Record<string, UsageCounts>;
}

/** Owners and team administrators only, like the impact preview. */
export async function fetchUsageSummary(): Promise<UsageSummary | null> {
  return readOrNull<UsageSummary>("/api/v1/resources/usage-summary");
}

export async function fetchDisableImpact(kind: ImpactKind, id: string): Promise<DisableImpact | null> {
  return readOrNull<DisableImpact>(`/api/v1/resources/impact?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`);
}
