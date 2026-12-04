import { listManagedAgents, type AgentCatalogItem } from "./agents-api";
import { agentChartsReturnHref } from "./agent-charts-navigation";
import { agentManagementHref, agentManagementTab, agentManagementTabForPath, type AgentManagementTab } from "./agent-navigation";

export class AgentDashboardReadError extends Error {
  constructor(public readonly reason: "forbidden" | "incomplete") {
    super(reason);
  }
}

/** Read the current administrator's safe management projection, never authoring records. */
export async function readAgentDashboard(signal: AbortSignal) {
  const items: AgentCatalogItem[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let total: number | undefined;
  // Bound work for large directories until a server aggregate projection is available.
  for (let page = 0; page < 20; page += 1) {
    signal.throwIfAborted();
    const result = await listManagedAgents("team", { cursor, limit: 100, signal });
    signal.throwIfAborted();
    if (result.view !== "team" || !result.views.team || !result.actions.manage_team_defaults) {
      throw new AgentDashboardReadError("forbidden");
    }
    if (result.kind !== "agent_management_collection" || result.schema_version !== 1
      || (total !== undefined && result.total_count !== total)) {
      throw new AgentDashboardReadError("incomplete");
    }
    total = result.total_count;
    for (const item of result.items) {
      if (item.kind !== "agent_catalog_item" || item.source.kind !== "team" || ids.has(item.agent_id)) {
        throw new AgentDashboardReadError("incomplete");
      }
      ids.add(item.agent_id);
      items.push(item);
    }
    if (!result.next_cursor) return { items, omitted: total !== undefined && total > items.length };
    if (cursors.has(result.next_cursor)) throw new AgentDashboardReadError("incomplete");
    cursors.add(result.next_cursor);
    cursor = result.next_cursor;
  }
  throw new AgentDashboardReadError("incomplete");
}

export function agentListingState(item: AgentCatalogItem): "pass" | "blocked" | "unknown" {
  if (item.listing_safety?.effective_status === "blocked" || item.listing_safety?.deterministic_status === "blocked") return "blocked";
  return item.listing_safety?.effective_status === "pass" ? "pass" : "unknown";
}

/** The overview's numbers over the team view's rows; My Agents › 团队智能体 shows the same ones above its table. */
export function agentDashboardCounts(items: readonly AgentCatalogItem[]) {
  const listing = { pass: 0, blocked: 0, unknown: 0 };
  let defaults = 0;
  for (const item of items) {
    listing[agentListingState(item)] += 1;
    if (item.team_default.enabled) defaults += 1;
  }
  return { total: items.length, defaults, ...listing };
}

export function agentDashboardAttention(item: AgentCatalogItem): "blocked" | "default_access" | null {
  if (agentListingState(item) === "blocked") return "blocked";
  if (item.team_default.enabled && !item.actions.view_detail) return "default_access";
  return null;
}

export function agentDashboardDetailHref(agentId: string): string {
  return `/agents/detail/?${new URLSearchParams({ id: agentId, return_page: "dashboard" })}`;
}

export function agentDashboardReturnHref(search: string): string | null {
  return new URLSearchParams(search).get("return_page") === "dashboard" ? "/agents/dashboard/" : null;
}

/**
 * The overview's address from an Agent page, carrying that page (a My Agents tab, the marketplace or the charts) so
 * the overview's back link returns there. Other pages open the overview without one.
 */
export function agentDashboardHref(fromPathname = ""): string {
  const segments = fromPathname.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  const index = segments.lastIndexOf("agents");
  const page = index >= 0 ? segments[index + 1] : undefined;
  const query = page === "manage" ? new URLSearchParams({ return_view: agentManagementTabForPath(fromPathname) })
    : page === "marketplace" || page === "charts" ? new URLSearchParams({ return_page: page }) : null;
  return query ? `/agents/dashboard/?${query}` : "/agents/dashboard/";
}

/** Where the overview's back link goes: the page its return parameters name, otherwise My Agents › 团队智能体. */
export function agentDashboardBackHref(search: string):
  | { page: "manage"; tab: AgentManagementTab; href: string }
  | { page: "marketplace" | "charts"; href: string } {
  const query = new URLSearchParams(search);
  const tab = agentManagementTab(query.get("return_view"));
  if (tab) return { page: "manage", tab, href: agentManagementHref(tab) };
  if (query.get("return_page") === "marketplace") return { page: "marketplace", href: "/agents/marketplace/" };
  const charts = agentChartsReturnHref(search);
  if (charts) return { page: "charts", href: charts };
  return { page: "manage", tab: "team", href: agentManagementHref("team") };
}
