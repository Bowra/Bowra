import type { AgentManagementView } from "./agents-api";

/** All Agent pages, including built-in configuration, share the primary entry. */
export function isAgentNavigationRoute(pathname: string, _search = "", prefix = ""): boolean {
  const base = prefix.replace(/\/+$/, "");
  const path = base && pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
  const [first, second, third] = path.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  if (first === "agents") return true;
  if (first === "settings") return second === "subagents";
  return (first === "team" || first === "space") && second === "settings"
    && third === "subagents";
}

/**
 * The tabs of My Agents, each on its own route. The Team group, for owners and team admins, has three tabs. 待审批
 * ("pending", on the older `/agents/manage/governance/` route so review back links keep working) shows the approval
 * queue and 团队智能体 ("team", `/agents/manage/team/`) the table of the Team's Agents; both read the server's "team"
 * view, which also decides whether they show. 内置智能体 ("builtin", `/agents/manage/builtin/`, IA P3 B1) lists the
 * product's built-in Agents from the built-in catalog and reads no My Agents list; each one's page is
 * `/agents/manage/builtin/<name>/`.
 */
export type AgentManagementTab = AgentManagementView | "pending" | "builtin";

export const AGENT_MANAGEMENT_TABS: readonly AgentManagementTab[] = ["hired", "created", "shared", "archived", "pending", "team", "builtin"];

export function agentManagementTab(value: string | null): AgentManagementTab | null {
  return AGENT_MANAGEMENT_TABS.includes(value as AgentManagementTab) ? value as AgentManagementTab : null;
}

/** The Team group: 待审批, 团队智能体 and 内置智能体. */
export function isAgentTeamTab(tab: AgentManagementTab): boolean {
  return tab === "pending" || tab === "team" || tab === "builtin";
}

/** Whether a tab shows rows of the My Agents list (`GET /api/v1/agents/manage`); 内置智能体 has its own catalog. */
export function agentManagementTabReadsList(tab: AgentManagementTab): boolean {
  return tab !== "builtin";
}

/**
 * The server view a tab reads (`GET /api/v1/agents/manage?view=`). 内置智能体 reads none (see
 * `agentManagementTabReadsList`); it maps to the Team view only so every tab has one.
 */
export function agentManagementServerView(tab: AgentManagementTab): AgentManagementView {
  return tab === "pending" || tab === "builtin" ? "team" : tab;
}

export function agentManagementHref(tab: AgentManagementTab = "hired"): string {
  return `/agents/manage/${tab === "pending" ? "governance" : tab}/`;
}

/** The segments after `manage` in a My Agents path, whatever deployment prefix comes before it. */
function manageSegments(pathname: string): string[] {
  const segments = pathname.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  const manage = segments.findIndex((segment, index) => segment === "manage" && segments[index - 1] === "agents");
  return manage >= 0 ? segments.slice(manage + 1) : segments.slice(-1);
}

export function agentManagementTabForPath(pathname: string): AgentManagementTab {
  const [segment] = manageSegments(pathname);
  return segment === "governance" ? "pending" : agentManagementTab(segment ?? null) ?? "hired";
}

/** The dedicated workbench route within the shared My Agents layout. */
export function agentManagementWorkbenchForPath(pathname: string): "configure" | "review" | null {
  const match = /\/agents\/manage\/(configure|review)\/?$/.exec(pathname);
  return match?.[1] === "configure" ? "configure" : match?.[1] === "review" ? "review" : null;
}

export function agentReleaseReviewHref(agentId: string, candidateId: string): string {
  return `/agents/manage/review/?${new URLSearchParams({ release_candidate: candidateId, agent_id: agentId })}`;
}

/** One built-in Agent's page in My Agents' 内置智能体 tab. */
export function builtinAgentHref(name: string): string {
  return `${agentManagementHref("builtin")}${encodeURIComponent(name)}/`;
}

/** The built-in Agent a `/agents/manage/builtin/<name>/` path opens, or null for any other path. */
export function builtinAgentNameForPath(pathname: string): string | null {
  const [tab, name] = manageSegments(pathname);
  if (tab !== "builtin" || !name) return null;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function withAgentReturnView(href: string, tab: AgentManagementTab): string {
  const url = new URL(href, "https://navigation.invalid");
  url.searchParams.set("return_view", tab);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The Agent page a details page was opened from, read from its return parameters in the order its back link uses. */
export type AgentDetailOrigin = "manage" | "charts" | "dashboard" | "marketplace";

export function agentDetailOrigin(search: string): AgentDetailOrigin {
  const query = new URLSearchParams(search);
  if (agentManagementTab(query.get("return_view"))) return "manage";
  const returnPage = query.get("return_page");
  return returnPage === "charts" || returnPage === "dashboard" ? returnPage : "marketplace";
}

export function agentManagementReturnHref(search: string, fallback: AgentManagementTab = "created"): string {
  const tab = agentManagementTab(new URLSearchParams(search).get("return_view")) ?? fallback;
  return agentManagementHref(tab);
}
