import type { MeUser } from "./auth-api";
import { isAgentNavigationRoute } from "./agent-navigation";
import {
  type SettingsActive,
  type SettingsNavGroup,
  type SettingsNavItem,
} from "./settings-destinations";
import { MY_CONNECTIONS_PATH, TEAM_CONNECTIONS_PATH } from "./connections-paths";
import { type SettingsTeamRole, teamRoleForUser, visibleAdministrationDestinations } from "./settings-navigation";

export type NavigationContext = "work" | "settings" | "capabilities" | "administration";
export type CenterDestinationId =
  | "overview"
  | "skills"
  | "tools_catalog"
  | "capabilities_catalog"
  | "connections";

export type CapabilityResourceId = Exclude<CenterDestinationId, "overview">;
export type CapabilityReturnOrigin = "team";

export function withCapabilityReturn(route: string, origin: CapabilityReturnOrigin): string {
  const url = new URL(route, "https://navigation.invalid");
  url.searchParams.set("capability_return", origin);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Only known capability destinations can replace a resource's default return. */
export function capabilityReturnDestination(active: string, search: string) {
  if (!["tools", "capabilities"].includes(active)) return null;
  const origin = new URLSearchParams(search).get("capability_return");
  // The overview no longer has a Team Management tab (one sectioned page since 2026-10-08), so the
  // team origin returns to the overview itself.
  if (origin === "team") return { href: "/capabilities/", label: "overview" };
  return null;
}

function segments(pathname: string, prefix: string): string[] {
  const base = prefix.replace(/\/+$/, "");
  const path = base && pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
  return path.split(/[?#]/, 1)[0].split("/").filter(Boolean);
}

/** Preserve URLs while assigning every editor, detail and compatibility route to its owning area. */
export function navigationContextForRoute(
  pathname: string | null | undefined,
  search = "",
  prefix = "",
): NavigationContext {
  const [first, second, third] = segments(pathname ?? "/", prefix);
  if (isAgentNavigationRoute(pathname ?? "/", search, prefix)) return "work";
  if (first === "admin") return second === "members" ? "settings" : "administration";
  if (["capabilities", "connections", "skills"].includes(first)) return "capabilities";
  if (first === "settings") {
    return ["tools", "workflows"].includes(second) ? "capabilities" : "settings";
  }
  if ((first === "team" || first === "space") && second === "settings") {
    const tab = third;
    // The former scheduled tasks path only redirects to /scheduled/, a work page.
    if (first === "team" && tab === "scheduled") return "work";
    return ["tools", "datasource", "plugins", "workflows"].includes(tab ?? "")
      ? "capabilities"
      : "settings";
  }
  return "work";
}

export function centerActiveForRoute(
  pathname: string,
  search = "",
  prefix = "",
): CenterDestinationId | null {
  const [first, second, third] = segments(pathname, prefix);
  const query = new URLSearchParams(search);
  if (first === "capabilities") {
    if (second === "tools") return "tools_catalog";
    if (second === "plugins") return "capabilities_catalog";
    if (["my", "team"].includes(query.get("view") ?? "")) return "overview";
    // Old catalog links select their resource while they redirect to its own route.
    if (query.get("type") === "tools") return "tools_catalog";
    if (query.get("type") === "plugins") return "capabilities_catalog";
    return "overview";
  }
  if (first === "connections") return "connections";
  if (first === "skills") return "skills";
  const tab = first === "settings" ? second
    : (first === "team" || first === "space") && second === "settings"
      ? third : null;
  if (tab === "workflows") return "skills";
  // The former team tools and data source routes redirect to the Connections page's 团队连接 tab.
  if (tab === "tools" || tab === "datasource") return "connections";
  if (tab === "plugins") return "capabilities_catalog";
  return null;
}

export function administrationDestinationsForUser(me: MeUser | null | undefined) {
  const credit = me?.credit_capabilities ?? me?.capabilities?.credit;
  return visibleAdministrationDestinations(teamRoleForUser(me)).filter(
    (destination) => destination.id !== "credits" || Boolean(credit?.credits_read),
  );
}

function center(id: CenterDestinationId, route: string): SettingsNavItem {
  return { key: `center:${id}`, destination: { kind: "center", id }, route };
}

/**
 * The 连接 item's route: 我的连接 when the team offers the account a personal connection, else 团队连接 for owners and
 * team administrators; nothing for a member without personal connections (IA P2 §3).
 */
function connectionsRoute(capabilities: MeUser["capabilities"], teamRole: SettingsTeamRole | null | undefined): string | null {
  if (capabilities?.personal_mcp || capabilities?.google_workspace) return MY_CONNECTIONS_PATH;
  return teamRole === "owner" || teamRole === "team_admin" ? TEAM_CONNECTIONS_PATH : null;
}

/**
 * Capability Center children, Overview first: the group name only expands, so the overview is a child like the rest.
 * Scheduled tasks are work, not a resource: they are a 工作 item (P1 tech design §4).
 */
export function capabilityResourceNavigation(
  capabilities: MeUser["capabilities"],
  teamRole?: SettingsTeamRole | null,
): SettingsNavItem[] {
  const connections = connectionsRoute(capabilities, teamRole);
  return [
    center("overview", "/capabilities/"),
    center("skills", "/skills/"),
    center("tools_catalog", "/capabilities/tools/"),
    center("capabilities_catalog", "/capabilities/plugins/"),
    ...(connections ? [center("connections", connections)] : []),
  ];
}

/** Resource destinations are shared by the desktop directory, compact rail and phone drawer. */
export function centerNavigationGroups(
  context: NavigationContext,
  me: MeUser | null,
): SettingsNavGroup[] {
  if (context === "administration") {
    const destinations = administrationDestinationsForUser(me);
    return (
      [
        ["admin_operations", ["traces", "approvals"]],
        ["admin_governance", ["credits", "access"]],
        ["admin_audit", ["audit"]],
      ] as const
    )
      .map(([key, ids]) => ({
        key,
        items: destinations
          .filter((destination) => (ids as readonly string[]).includes(destination.id))
          .map((destination) => ({
            key: `admin:${destination.id}`,
            destination: { kind: "admin" as const, id: destination.id },
            route: destination.route,
            ...(destination.id === "approvals" ? { counter: "approvals_pending" as const } : {}),
          })),
      }))
      .filter((group) => group.items.length);
  }
  if (context !== "capabilities") return [];
  return [{
    key: "capability_resources",
    items: capabilityResourceNavigation(me?.capabilities, teamRoleForUser(me)),
  }];
}

export function navigationActive(
  active: SettingsActive,
  context: NavigationContext,
  pathname: string,
  search: string,
  prefix: string,
): SettingsActive {
  return context === "capabilities"
    ? { ...active, center: centerActiveForRoute(pathname, search, prefix) }
    : active;
}

export const CAPABILITY_SETTINGS_TABS = new Set([
  "tools",
  "capabilities",
  "workflows",
]);
