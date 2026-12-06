"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { SessionMenuAction } from "@/components/sidebar/session-action-menu";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { FieldRow, SectionHeading } from "@/components/ui/section-heading";
import type { AdminMemberRow, TeamRole } from "@/lib/admin-members-api";

/** Plan names come from the credits catalog (PRO, ULTRA); a plan this page does not know keeps its stored code. */
const TIER_LABEL_KEY: Record<string, "tier_pro" | "tier_ultra"> = { pro: "tier_pro", ultra: "tier_ultra" };
const ROLE_DESCRIPTION_KEY: Record<TeamRole, string> = {
  owner: "owner_info",
  team_admin: "opt_team_admin_desc",
  audit_admin: "opt_audit_admin_desc",
  member: "opt_member_desc",
};
/** Row titles for the edition's sign-in actions; another action is titled by its own label. */
const EDITION_ROW_TITLE: Record<string, "account_sso" | "account_channels"> = {
  "oidc-userinfo": "account_sso",
  "messaging-channel-bindings": "account_channels",
};

/**
 * The person's account, for the Team owner and administrators: the row actions that left the list's menu, grouped by
 * what they change. Each button opens the dialog it opened before; an action the caller cannot take stays visible,
 * disabled, with its reason.
 */
export function PersonAccountPanel({
  member,
  currentUserId,
  callerIsOwner,
  deploymentMode,
  canViewCredits,
  localDirectory,
  editionActions,
  onChangeRole,
  onRecovery,
  onOrganization,
  onTransfer,
  onDeactivate,
}: {
  member: AdminMemberRow;
  currentUserId: string;
  callerIsOwner: boolean;
  /** Null while the deployment is unknown: removal waits for it, since its effect differs. */
  deploymentMode: "local" | "saas" | null;
  canViewCredits: boolean;
  localDirectory: boolean;
  /** The edition's actions for this person (sign-in information, messaging channels), shown under 登录. */
  editionActions: SessionMenuAction[];
  onChangeRole: () => void;
  onRecovery: () => void;
  onOrganization: () => void;
  onTransfer: () => void;
  onDeactivate: () => void;
}) {
  const t = useTranslations("settings.people");
  const tTable = useTranslations("admin.members_table");
  const tPromote = useTranslations("admin.members_promote");
  const tTransfer = useTranslations("admin.members_transfer_owner");
  const tCredits = useTranslations("admin.credits");
  const tCommon = useTranslations("common");
  const directoryText = useTranslations("localDirectory");
  const idBase = useId();
  const name = member.display_name || member.email;
  const isSelf = Boolean(currentUserId) && member.user_id === currentUserId;
  const tier = TIER_LABEL_KEY[member.tier] ? tCredits(TIER_LABEL_KEY[member.tier]) : member.tier;

  /** A row whose button may be unavailable: the reason is written under the description and read with the button. */
  const actionRow = ({ id, title, description, reason, control }: {
    id: string;
    title: ReactNode;
    description?: ReactNode;
    reason?: string | null;
    control: (reasonId: string | undefined) => ReactNode;
  }) => {
    const reasonId = reason ? `${idBase}-${id}-reason` : undefined;
    return (
      <FieldRow
        key={id}
        title={title}
        description={description || reason ? (
          <>
            {description}
            {reason ? <span id={reasonId} className="person-account__reason">{reason}</span> : null}
          </>
        ) : undefined}
        control={control(reasonId)}
      />
    );
  };

  const changeRoleReason = !callerIsOwner
    ? t("account_change_role_owner_only")
    : member.is_owner ? tTable("owner_immutable_title") : null;
  const removeReason = member.is_owner
    ? tTable("owner_deactivate_title")
    : isSelf ? tTable("self_deactivate_title") : null;

  return (
    <div className="person-account">
      <section className="person-account__group">
        <SectionHeading level={3} title={t("account_team_role")} />
        {actionRow({
          id: "role",
          title: t(`role_${member.team_role}`),
          description: tPromote(ROLE_DESCRIPTION_KEY[member.team_role]),
          reason: changeRoleReason,
          control: (reasonId) => (
            <Button size="sm" disabled={Boolean(changeRoleReason)} aria-describedby={reasonId} onClick={onChangeRole}>
              {tTable("change_role")}
            </Button>
          ),
        })}
      </section>

      {canViewCredits ? (
        <section className="person-account__group">
          <SectionHeading level={3} title={t("account_credits")} />
          {actionRow({
            id: "credits",
            title: t("account_tier", { tier }),
            description: t("account_credits_hint"),
            control: () => (
              <ButtonLink size="sm" href={`/admin/credits/users/?user_id=${encodeURIComponent(member.user_id)}`}>
                {tTable("view_credit")}
              </ButtonLink>
            ),
          })}
        </section>
      ) : null}

      <section className="person-account__group">
        <SectionHeading level={3} title={t("account_sign_in")} />
        {actionRow({
          id: "password",
          title: t("account_password"),
          description: t("account_password_hint"),
          reason: isSelf ? tTable("self_recovery_title") : null,
          control: (reasonId) => (
            <Button size="sm" disabled={isSelf} aria-describedby={reasonId} onClick={onRecovery}>
              {tTable("credential_recovery")}
            </Button>
          ),
        })}
        {editionActions.map((action) => actionRow({
          id: `edition-${action.id}`,
          title: EDITION_ROW_TITLE[action.id] ? t(EDITION_ROW_TITLE[action.id]) : action.label,
          reason: action.disabled ? action.title ?? null : null,
          control: (reasonId) => (
            <Button size="sm" disabled={action.disabled} aria-describedby={reasonId} onClick={() => action.onSelect()}>
              {action.label}
            </Button>
          ),
        }))}
      </section>

      {localDirectory ? (
        <section className="person-account__group">
          <SectionHeading level={3} title={directoryText("profile")} />
          {actionRow({
            id: "profile",
            title: directoryText("profile"),
            description: t("account_profile_hint"),
            control: () => <Button size="sm" onClick={onOrganization}>{tCommon("edit")}</Button>,
          })}
        </section>
      ) : null}

      <section className="person-account__group">
        <SectionHeading level={3} title={t("account_danger")} />
        {callerIsOwner ? actionRow({
          id: "transfer",
          title: tTransfer("title"),
          description: member.is_owner ? undefined : t("account_transfer_hint", { name }),
          reason: member.is_owner ? t("account_transfer_is_owner") : null,
          control: (reasonId) => (
            <Button size="sm" variant="danger" disabled={member.is_owner} aria-describedby={reasonId} onClick={onTransfer}>
              {`${tTransfer("title")}…`}
            </Button>
          ),
        }) : null}
        {deploymentMode ? actionRow({
          id: "remove",
          title: tTable("deactivate"),
          description: t(deploymentMode === "local" ? "account_remove_local_hint" : "account_remove_saas_hint"),
          reason: removeReason,
          control: (reasonId) => (
            <Button size="sm" variant="danger" disabled={Boolean(removeReason)} aria-describedby={reasonId} onClick={onDeactivate}>
              {`${tTable("deactivate")}…`}
            </Button>
          ),
        }) : null}
      </section>
    </div>
  );
}
