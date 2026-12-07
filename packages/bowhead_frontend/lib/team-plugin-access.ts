import type { MeUser } from "@/lib/auth-api";
import { teamRoleForUser } from "@/lib/settings-navigation";

/** Team Plugins are created, edited, switched and deleted by owners and team administrators. */
export function canManageTeamPlugins(me: Pick<MeUser, "team_role" | "is_team_admin"> | null | undefined): boolean {
  const role = teamRoleForUser(me);
  return role === "owner" || role === "team_admin";
}
