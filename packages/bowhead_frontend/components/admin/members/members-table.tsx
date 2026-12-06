"use client";

/**
 * Sprint β G5 — admin members table.
 *
 * Per v9.2 design F-2/F-17:
 * - Owner badge + role disabled; ownership is transferred separately.
 * - Team role is displayed as a role chip.
 * - Last active column (cached_name fallback for display_name).
 */

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Avatar } from "@/components/ui/avatar";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableRow } from "@/components/ui/table";
import type { AdminMemberRow, TeamRole } from "@/lib/admin-members-api";
import { formatDateTime } from "@/lib/locale";


const ROLE_LABEL_KEY: Record<TeamRole, string> = {
  owner: "role_owner",
  team_admin: "role_team_admin",
  audit_admin: "role_audit_admin",
  member: "role_member",
};


const ROLE_BADGE_CLASS: Record<TeamRole, string> = {
  owner: "team-role-badge team-role-badge--creator",
  team_admin: "team-role-badge team-role-badge--admin",
  audit_admin: "team-role-badge team-role-badge--audit",
  member: "team-role-badge team-role-badge--member",
};

/** Badge tones (spec: owner accent, admin neutral, member outline). */
const ROLE_BADGE_TONE: Record<TeamRole, BadgeTone> = {
  owner: "accent",
  team_admin: "neutral",
  audit_admin: "neutral",
  member: "outline",
};


/** Plan names come from the credits catalog (PRO, ULTRA); a plan this page does not know keeps its stored code. */
const TIER_LABEL_KEY: Record<string, "tier_pro" | "tier_ultra"> = { pro: "tier_pro", ultra: "tier_ultra" };


function formatTime(iso: string | null, locale: string): string {
  if (!iso) return "—";
  return formatDateTime(iso, locale, { dateStyle: "medium" }) || iso;
}


interface Props {
  items: AdminMemberRow[];
  canEditRoles: boolean;
  /** Team owners and administrators: the person drawer, its Spaces count and 管理空间. */
  canManageSpaces?: boolean;
  canDeactivateMembers?: boolean;
  currentUserId?: string;
  selectedIds?: string[];
  /** The person whose drawer is open; their row is marked. */
  openMemberId?: string | null;
  onToggleSelected?: (id: string) => void;
  onSelectPage?: (ids: string[]) => void;
  /** The address of a person's drawer, for the Spaces count link (new tabs, keyboards). */
  memberHref?: (m: AdminMemberRow) => string;
  /** Opens the person drawer: a row click, the Spaces count and 管理空间 (on its Spaces tab). */
  onOpen?: (m: AdminMemberRow) => void;
  onClickPromote: (m: AdminMemberRow) => void;
  onClickDeactivate?: (m: AdminMemberRow) => void;
}


export function MembersTable({
  items,
  canEditRoles,
  canManageSpaces = false,
  canDeactivateMembers = false,
  currentUserId = "",
  selectedIds = [],
  openMemberId = null,
  onToggleSelected,
  onSelectPage,
  memberHref,
  onOpen,
  onClickPromote,
  onClickDeactivate,
}: Props) {
  const t = useTranslations("admin.members_table");
  const tCredits = useTranslations("admin.credits");
  const locale = useLocale();
  const idBase = useId();
  const selectableIds = items.filter((member) => !member.is_owner && member.user_id !== currentUserId)
    .map((member) => member.user_id);
  const allPageSelected = selectableIds.length > 0
    && selectableIds.every((id) => selectedIds.includes(id));
  const somePageSelected = !allPageSelected && selectableIds.some((id) => selectedIds.includes(id));
  const selectPage = (checked: boolean) => onSelectPage?.(checked ? selectableIds : []);
  if (items.length === 0) {
    return <EmptyState layout="list" title={t("empty")} />;
  }
  const opens = canManageSpaces && onOpen;

  /** "N 个空间 · 管理 M", or 未加入空间; a link to the person's Spaces when their drawer can open. */
  const spacesCell = (m: AdminMemberRow, label: string) => {
    if (m.space_count === undefined) return <span className="team-members-table__spaces is-muted">—</span>;
    const text = m.space_count === 0
      ? t("spaces_none")
      : m.admin_space_count
        ? t("spaces_with_admin", { count: m.space_count, admins: m.admin_space_count })
        : t("spaces_count", { count: m.space_count });
    if (!opens || !memberHref) {
      return <span className={`team-members-table__spaces${m.space_count === 0 ? " is-muted" : ""}`}>{text}</span>;
    }
    return (
      <a
        className={`team-members-table__spaces${m.space_count === 0 ? " is-muted" : ""}`}
        href={memberHref(m)}
        aria-label={t("spaces_open", { name: label, spaces: text })}
        onClick={(event) => {
          // Plain clicks open the drawer in place; modified clicks keep the link (a new tab).
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpen(m);
        }}
      >
        {text}
      </a>
    );
  };

  return (
    <div className="team-members-table-wrap">
      {/* Phones (≤720) have no table header, so the page's select-all box is a labelled row above the list. */}
      {canDeactivateMembers && onSelectPage && selectableIds.length ? (
        <div className="team-members-mobile-select-page">
          <Checkbox
            label={t("select_page")}
            checked={allPageSelected}
            indeterminate={somePageSelected}
            onCheckedChange={selectPage}
          />
        </div>
      ) : null}
      <Table frame={false} className="team-members-table" label={t("aria_list")}>
        <colgroup>
          <col />
          <col className="team-members-table__role-column" />
          <col className="team-members-table__spaces-column" />
          <col className="team-members-table__tier-column" />
          <col className="team-members-table__activity-column" />
          <col className="team-members-table__actions-column" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col"><div className="team-members-user-heading">
              {canDeactivateMembers && onSelectPage && selectableIds.length ? (
                <Checkbox
                  aria-label={t("select_page")}
                  checked={allPageSelected}
                  indeterminate={somePageSelected}
                  onCheckedChange={selectPage}
                />
              ) : null}
              <span>{t("col_user")}</span>
            </div></th>
            <th scope="col">{t("col_role")}</th>
            <th scope="col">{t("col_spaces")}</th>
            <th scope="col">{t("col_tier")}</th>
            <th scope="col">{t("col_last_active")}</th>
            <th scope="col" className="text-right">{t("col_actions")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((m) => {
            const label = m.display_name || m.email;
            const isOwner = m.is_owner;
            const isSelf = Boolean(currentUserId) && m.user_id === currentUserId;
            const roleLabel = t(ROLE_LABEL_KEY[m.team_role]);
            // The Owner and the viewer cannot be selected for bulk removal; the row says why, under the name.
            const selectReason = canDeactivateMembers && onToggleSelected && (isOwner || isSelf)
              ? t(isOwner ? "owner_deactivate_title" : "self_deactivate_title")
              : null;
            const selectReasonId = `${idBase}-${m.user_id}-select-reason`;
            const actions: RowAction[] = [];
            if (canEditRoles) {
              actions.push({
                id: "change-role",
                label: t("change_role"),
                disabled: isOwner,
                disabledReason: isOwner ? t("owner_immutable_title") : undefined,
                onSelect: () => onClickPromote(m),
              });
            }
            if (opens) {
              actions.push({ id: "manage-spaces", label: t("workspace_grants"), onSelect: () => onOpen(m) });
            }
            if (canDeactivateMembers && onClickDeactivate) {
              const reason = isOwner ? t("owner_deactivate_title") : isSelf ? t("self_deactivate_title") : undefined;
              actions.push({
                id: "deactivate",
                label: t("deactivate"),
                danger: true,
                disabled: Boolean(reason),
                disabledReason: reason,
                onSelect: () => onClickDeactivate(m),
              });
            }

            return (
              <TableRow
                key={m.user_id}
                className={isOwner ? "row--creator" : undefined}
                selected={openMemberId === m.user_id}
                onOpen={opens ? () => onOpen(m) : undefined}
              >
                <td data-label={t("col_user")}>
                  <div className="member-cell">
                    {canDeactivateMembers && onToggleSelected ? (
                      <Checkbox
                        aria-label={t("select_member", { name: label })}
                        checked={selectedIds.includes(m.user_id)}
                        disabled={isOwner || isSelf}
                        disabledReasonId={selectReason ? selectReasonId : undefined}
                        onCheckedChange={() => onToggleSelected(m.user_id)}
                      />
                    ) : null}
                    <Avatar name={label} self={isSelf} />
                    <div className="member-cell__body">
                      <div className="member-cell__name">
                        {label}
                      </div>
                      {m.display_name ? <div className="member-cell__email">{m.email}</div> : null}
                      {selectReason ? (
                        <div id={selectReasonId} className="member-cell__reason">
                          {selectReason}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </td>
                <td data-label={t("col_role")}>
                  <Badge tone={ROLE_BADGE_TONE[m.team_role]} className={ROLE_BADGE_CLASS[m.team_role]}>
                    {roleLabel}
                  </Badge>
                </td>
                <td data-label={t("col_spaces")}>{spacesCell(m, label)}</td>
                <td data-label={t("col_tier")} className="team-members-table__tier">
                  {TIER_LABEL_KEY[m.tier] ? tCredits(TIER_LABEL_KEY[m.tier]) : m.tier}
                </td>
                <td data-label={t("col_last_active")} className="team-members-table__activity">
                  {formatTime(m.last_active_at, locale)}
                </td>
                <td data-label={t("col_actions")} className="text-right">
                  {actions.length ? <RowActionsMenu label={t("more_actions_for", { name: label })} actions={actions} /> : null}
                </td>
              </TableRow>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}
