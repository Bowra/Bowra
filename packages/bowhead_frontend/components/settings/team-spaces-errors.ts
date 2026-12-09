import type { useTranslations } from "next-intl";

import { AdminMembersError } from "@/lib/admin-members-api";
import { AdminSpacesError } from "@/lib/admin-spaces-api";
import { withHttpFailureReason } from "@/lib/user-facing-error";

/** The longest Space name the server accepts. */
export const SPACE_NAME_MAX_LENGTH = 120;

export type SpacesTranslator = ReturnType<typeof useTranslations<"settings.workspaces">>;

/** A failed change: the sentence names the operation and the cause; the error keeps its diagnostics. */
export type SpaceActionFailure = { message: string; cause: unknown };

/** The operations of Team settings › Spaces and its Space drawer, each a "Could not …: {err}" sentence. */
export type SpaceOperation =
  | "create_failed"
  | "archive_failed"
  | "restore_failed"
  | "permanent_delete_failed"
  | "recovery_members_failed"
  | "drawer_load_failed"
  | "roster_load_failed"
  | "add_failed"
  | "role_failed"
  | "remove_failed";

function errorCode(caught: unknown): string | null {
  if (caught instanceof AdminSpacesError || caught instanceof AdminMembersError) return caught.code;
  return null;
}

/** Another page changed the Space first: the list is read again so the row shows what is there now. */
export function isStaleSpace(caught: unknown): boolean {
  return caught instanceof AdminSpacesError
    && ["stale_workspace_update", "workspace_not_found", "workspace_archived", "workspace_not_archived"].includes(caught.code);
}

/** The cause of a known Space or Space-access failure, as a sentence with its next step; null without a known code. */
export function spaceErrorReason(t: SpacesTranslator, caught: unknown): string | null {
  switch (errorCode(caught)) {
    case "last_active_space": return t("err_last_active_space");
    case "duplicate_workspace_name": return t("err_duplicate_name");
    case "stale_workspace_update": return t("err_stale_update");
    case "restore_admin_required": return t("err_restore_admin_required");
    case "recovery_admin_not_active": return t("err_recovery_admin_not_active");
    case "not_team_admin": return t("err_not_team_admin");
    case "last_space_admin":
    case "last_workspace_admin": return t("err_last_space_admin");
    case "workspace_name_required": return t("err_workspace_name_required");
    case "workspace_name_too_long": return t("err_workspace_name_too_long", { max: SPACE_NAME_MAX_LENGTH });
    case "workspace_not_found": return t("err_workspace_not_found");
    case "workspace_archived": return t("err_workspace_archived");
    case "workspace_not_archived": return t("err_workspace_not_archived");
    case "workspace_archive_retention": return t("err_workspace_archive_retention");
    case "workspace_deletion_pending": return t("err_workspace_deletion_pending");
    case "workspace_deletion_unavailable": return t("err_workspace_deletion_unavailable");
    // The person left the team (or belongs to another one) since the list was read.
    case "target_user_not_found":
    case "cross_team_target_not_allowed":
    case "workspace_team_mismatch": return t("err_member_left_team");
    case "grant_not_found": return t("err_grant_not_found");
    default: return null;
  }
}

/** "Could not <operation>: <cause>"; an unknown cause says to refresh, plus the HTTP reason when there is one. */
export function spaceFailureMessage(
  t: SpacesTranslator,
  operation: SpaceOperation,
  caught: unknown,
  values: { name?: string } = {},
  options: { read?: boolean } = {},
): string {
  const reason = spaceErrorReason(t, caught);
  if (reason) return t(operation, { ...values, err: reason });
  return withHttpFailureReason(t(operation, { ...values, err: t("err_generic") }), caught, options);
}
