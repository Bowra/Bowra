/**
 * The Plugins page's route tabs: 全部插件 (`/capabilities/plugins/`) for everyone and 团队插件
 * (`/capabilities/plugins/team/`) for owners and team administrators, who manage team Plugins there
 * (docs/sprints/agent-resource-ia-2026-11-30/p1-tech-design.md §6). `/team/settings/plugins/` redirects to the team tab.
 */
export type PluginsTab = "all" | "team";

export const TEAM_PLUGINS_PATH = "/capabilities/plugins/team/";

export function pluginsHref(tab: PluginsTab = "all"): string {
  return tab === "team" ? TEAM_PLUGINS_PATH : "/capabilities/plugins/";
}
