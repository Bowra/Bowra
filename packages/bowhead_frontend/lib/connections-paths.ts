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
