import { useCallback } from "react";
import { useTranslations } from "next-intl";

/**
 * The three Space roles, in the one order every role picker lists them: most access first. A new grant starts at
 * `member`; the read-only role is called "Viewer" (只读) everywhere.
 */
export const SPACE_ROLES = ["admin", "member", "viewer"] as const;
export type SpaceRole = (typeof SPACE_ROLES)[number];
export const DEFAULT_SPACE_ROLE: SpaceRole = "member";

const SPACE_ROLE_RANK: Record<SpaceRole, number> = { viewer: 0, member: 1, admin: 2 };

export function isSpaceRole(value: unknown): value is SpaceRole {
  return typeof value === "string" && (SPACE_ROLES as readonly string[]).includes(value);
}

/** A change to a lower role takes access away, so callers confirm it first; a higher role applies at once. */
export function isSpaceRoleDemotion(from: SpaceRole, to: SpaceRole): boolean {
  return SPACE_ROLE_RANK[to] < SPACE_ROLE_RANK[from];
}

/** The `settings.members` sentence that says what a demotion from `from` to `to` takes away. */
export function spaceDemotionDescriptionKey(from: SpaceRole, to: SpaceRole) {
  if (from === "admin") return to === "member" ? "demote_desc_admin_member" : "demote_desc_admin_viewer";
  return "demote_desc_member_viewer";
}

/** The localized name of a Space role, from the one shared catalog entry. */
export function useSpaceRoleLabel(): (role: SpaceRole) => string {
  const t = useTranslations("settings.space_roles");
  return useCallback((role: SpaceRole) => t(role), [t]);
}
