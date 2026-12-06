"use client";

import { useTranslations } from "next-intl";
import type { MeUser } from "@/lib/auth-api";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { withCapabilityReturn, type CapabilityReturnOrigin } from "@/lib/navigation-centers";
import { TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { TEAM_PLUGINS_PATH } from "@/lib/plugins-paths";
import { CapabilityLink } from "./capability-link";

const DESTINATIONS = {
  tools: { route: TEAM_CONNECTIONS_PATH, label: "manage_tools", button: "manage_tools_button" },
  plugins: { route: TEAM_PLUGINS_PATH, label: "manage_capabilities", button: "manage_capabilities_button" },
} as const;

type ManagedResource = keyof typeof DESTINATIONS;

/**
 * The team-maintenance destination of a resource page, or null when the account may not manage it (owners and team
 * admins). Built-in Agents are managed in My Agents › 内置智能体, reached from the Agent pages' header ⋯.
 */
export function useCapabilityManagementDestination({ resource, me: suppliedMe, origin }: {
  resource: ManagedResource;
  me?: MeUser | null;
  origin?: CapabilityReturnOrigin;
}): { href: string; label: string; buttonLabel: string } | null {
  const session = useOptionalAuthSession();
  const me = suppliedMe ?? session?.me;
  const t = useTranslations("sidebar.centers");
  const role = teamRoleForUser(me);
  const destination = DESTINATIONS[resource];
  if (role !== "owner" && role !== "team_admin") return null;
  return {
    href: origin ? withCapabilityReturn(destination.route, origin) : destination.route,
    // Menus contract: "⋯" menu items use Title Case, buttons use sentence case — separate keys per role.
    label: t(destination.label),
    buttonLabel: t(destination.button),
  };
}

/** Team maintenance is an action of its resource page, independent of personal authoring. */
export function CapabilityManagementLink(props: {
  resource: ManagedResource;
  me?: MeUser | null;
  origin?: CapabilityReturnOrigin;
}) {
  const destination = useCapabilityManagementDestination(props);
  if (!destination) return null;
  return <CapabilityLink className="ui-btn" href={destination.href}>{destination.buttonLabel}</CapabilityLink>;
}
