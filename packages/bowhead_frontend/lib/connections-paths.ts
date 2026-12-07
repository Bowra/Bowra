/**
 * The Connections page's route tabs: 我的连接 (`/connections/`) for everyone with personal connections and 团队连接
 * (`/connections/team/`) for owners and team administrators, who manage the team's MCP, OpenAPI and built-in service
 * connections there (docs/sprints/agent-resource-ia-2026-11-30/p2-tech-design.md §3). `/team/settings/tools/` and
 * `/settings/tools/` redirect to the team tab.
 */
export type ConnectionsTab = "mine" | "team";

export const MY_CONNECTIONS_PATH = "/connections/";
export const TEAM_CONNECTIONS_PATH = "/connections/team/";

export function connectionsHref(tab: ConnectionsTab = "mine"): string {
  return tab === "team" ? TEAM_CONNECTIONS_PATH : MY_CONNECTIONS_PATH;
}

/**
 * The team data source (the team's Datarc connection) on the team tab, under 北极九章 (IA P2 C3); the former
 * `/team/settings/datasource/` settings page redirects here. `fromSetup` keeps team setup's return banner.
 */
export const TEAM_DATA_SOURCE_FOCUS = "datarc-data-source";

export function teamDataSourceHref(fromSetup = false): string {
  return `${TEAM_CONNECTIONS_PATH}?focus=${TEAM_DATA_SOURCE_FOCUS}${fromSetup ? "&from=setup" : ""}`;
}

/** What a link from the Tools page asks the team tab to open for one connection (Tools management design §6). */
export type ConnectionAction = "category" | "tools" | "test";
const CONNECTION_ACTIONS: readonly ConnectionAction[] = ["category", "tools", "test"];

export const TOOLS_PAGE_PATH = "/capabilities/tools/";

/**
 * One team connection on the team tab, optionally with the dialog to open, and the Tools page address (path and
 * query) its 返回工具 link returns to.
 */
export function teamConnectionHref(connectionId: string, options: { action?: ConnectionAction; back?: string | null } = {}): string {
  const params = new URLSearchParams({ connection: connectionId });
  if (options.action) params.set("action", options.action);
  const back = safeToolsReturn(options.back);
  if (back) params.set("back", back);
  return `${TEAM_CONNECTIONS_PATH}?${params.toString()}`;
}

/** The connection, action and Tools page return a team-tab address carries; anything else is ignored. */
export function connectionLanding(search: string): { connectionId: string | null; action: ConnectionAction | null; back: string | null } {
  const params = new URLSearchParams(search);
  const action = params.get("action");
  return {
    connectionId: params.get("connection") || null,
    action: CONNECTION_ACTIONS.includes(action as ConnectionAction) ? (action as ConnectionAction) : null,
    back: safeToolsReturn(params.get("back")),
  };
}

/** What a link from the Tools page asks 我的连接 to do for one of the viewer's connections (Tools page S5). */
export type MyConnectionAction = "signin";

/** One of the viewer's own connections on 我的连接, optionally to sign in again, with the Tools page to return to. */
export function myConnectionHref(connectionId: string, options: { action?: MyConnectionAction; back?: string | null } = {}): string {
  const params = new URLSearchParams({ connection: connectionId });
  if (options.action) params.set("action", options.action);
  const back = safeToolsReturn(options.back);
  if (back) params.set("back", back);
  return `${MY_CONNECTIONS_PATH}?${params.toString()}`;
}

/** The connection, action and Tools page return a 我的连接 address carries; anything else is ignored. */
export function myConnectionLanding(search: string): { connectionId: string | null; action: MyConnectionAction | null; back: string | null } {
  const params = new URLSearchParams(search);
  return {
    connectionId: params.get("connection") || null,
    action: params.get("action") === "signin" ? "signin" : null,
    back: safeToolsReturn(params.get("back")),
  };
}

/** The Tools page with filters, or with one Tool's details open (`tool` is its stable ref). */
export function toolsPageHref(params: { tool?: string; source?: string; state?: string } = {}): string {
  const query = new URLSearchParams();
  for (const key of ["source", "state", "tool"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  const search = query.toString();
  return search ? `${TOOLS_PAGE_PATH}?${search}` : TOOLS_PAGE_PATH;
}

/** A return address is only ever the app's own Tools page, with its query; other values are dropped. */
export function safeToolsReturn(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^\/capabilities\/tools\/(\?[^#\s]*)?$/.test(value) ? value : null;
}

/** The current Tools page address (path and query, without the deployment prefix) for a 返回工具 link. */
export function currentToolsReturn(): string {
  if (typeof window === "undefined") return TOOLS_PAGE_PATH;
  return `${TOOLS_PAGE_PATH}${window.location.search}`;
}
