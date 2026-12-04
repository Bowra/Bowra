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
 * The tabs of My Agents, each on its own route. The Team group, for owners and team admins, has two tabs that both
 * read the server's "team" view (which also decides whether they show): 待审批 ("pending", on the older
 * `/agents/manage/governance/` route so review back links keep working) shows the approval queue, and 团队智能体
 * ("team", `/agents/manage/team/`) shows the table of the Team's Agents.
 */
export type AgentManagementTab = AgentManagementView | "pending";

export const AGENT_MANAGEMENT_TABS: readonly AgentManagementTab[] = ["hired", "created", "shared", "archived", "pending", "team"];

export function agentManagementTab(value: string | null): AgentManagementTab | null {
  return AGENT_MANAGEMENT_TABS.includes(value as AgentManagementTab) ? value as AgentManagementTab : null;
}

/** The Team group: 待审批 and 团队智能体. */
export function isAgentTeamTab(tab: AgentManagementTab): boolean {
  return tab === "pending" || tab === "team";
}

/** The server view a tab reads (`GET /api/v1/agents/manage?view=`). */
export function agentManagementServerView(tab: AgentManagementTab): AgentManagementView {
  return tab === "pending" ? "team" : tab;
}

export function agentManagementHref(tab: AgentManagementTab = "hired"): string {
  return `/agents/manage/${tab === "pending" ? "governance" : tab}/`;
}

export function agentManagementTabForPath(pathname: string): AgentManagementTab {
  const segment = pathname.split("/").filter(Boolean).at(-1);
  return segment === "governance" ? "pending" : agentManagementTab(segment ?? null) ?? "hired";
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
