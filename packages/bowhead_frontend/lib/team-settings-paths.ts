import { EXTRA_TEAM_SEGMENTS } from "@/edition/settings";
import type { Tab } from "@/components/settings/settings-shell";

export const TEAM_SETTINGS_PATH_TABS = [
  "people",
  "workspaces",
  "llm",
  "datasource",
  "integrations",
  "email-service",
  "public-entries",
  ...Object.keys(EXTRA_TEAM_SEGMENTS) as ("oidc" | "license")[],
  "openapi",
  "scheduled",
  "team-appearance",
  "feedback-inbox",
  "team-operations",
  "file-retention",
  "reference-retention",
] as const satisfies readonly Tab[];

export type TeamSettingsPathTab = (typeof TEAM_SETTINGS_PATH_TABS)[number];

const TEAM_SETTINGS_ROUTE_SEGMENTS: Partial<Record<TeamSettingsPathTab, string>> = {
  people: "people",
  workspaces: "spaces",
  llm: "models",
  datasource: "datasource",
  integrations: "integrations",
  "email-service": "email-service",
  "public-entries": "public-entries",
  ...EXTRA_TEAM_SEGMENTS,
  openapi: "openapi",
  scheduled: "scheduled",
  "team-appearance": "brand-appearance",
  "feedback-inbox": "feedback-inbox",
  "team-operations": "team-operations",
  "file-retention": "file-retention",
  "reference-retention": "reference-retention",
};

export function isTeamSettingsPathTab(value: string | null): value is TeamSettingsPathTab {
  return Boolean(value && TEAM_SETTINGS_PATH_TABS.includes(value as TeamSettingsPathTab));
}

export function teamSettingsPath(tab: TeamSettingsPathTab, fromSetup = false): string {
  const segment = TEAM_SETTINGS_ROUTE_SEGMENTS[tab];
  if (!segment) throw new Error("Settings destination is not installed");
  return `/team/settings/${segment}/${fromSetup ? "?from=setup" : ""}`;
}

/** External capability overview and its focused configuration pages. */
export function modelExternalCapabilitiesPath(section?: "image" | "search", returnToAssignments = false): string {
  return `${teamSettingsPath("llm")}external/${section ? `${section}/` : ""}${returnToAssignments ? "?from=assignments" : ""}`;
}

/** Presentation tab within the model-settings overview, separate from editor routes. */
export function modelSettingsOverviewPath(tab: "connections" | "assignments" = "connections"): string {
  return `${teamSettingsPath("llm")}#${tab}`;
}

/** Team settings › Agents: the built-in Agent list (its default tab). */
export const BUILTIN_SUBAGENTS_SETTINGS_PATH = "/team/settings/subagents/";

/**
 * Built-in Agents the static export renders a configuration page for, in the manifest listing order
 * (`listed_system_agents()`; a gateway test keeps the two in step). A name missing here has no page in the
 * static export, so add new built-in Agents here in the same change as their manifest listing.
 */
export const BUILTIN_SUBAGENT_NAMES = [
  "configuration-agent",
  "agent-coach",
  "business-analyst",
  "compliance-analyst",
  "compute",
  "consultant",
  "financial-analyst",
  "kb-analyst",
  "marketing-analyst",
] as const;

/** One built-in Agent's configuration page. */
export function builtinSubagentSettingsPath(name: string): string {
  return `${BUILTIN_SUBAGENTS_SETTINGS_PATH}${encodeURIComponent(name)}/`;
}
