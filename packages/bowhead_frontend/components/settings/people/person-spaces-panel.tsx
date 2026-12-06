"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ErrorDiagnosticsInline, useCopyDiagnosticsToastAction } from "@/components/error-notice";
import { spaceErrorReason } from "@/components/settings/team-spaces-errors";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "@/components/ui/directory-picker";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import { revokeMemberWorkspaceGrant, upsertMemberWorkspaceGrant, type WorkspaceGrantRow } from "@/lib/admin-members-api";
import { appPath } from "@/lib/base-path";
import { formatDate } from "@/lib/locale";
import {
  DEFAULT_SPACE_ROLE,
  SPACE_ROLES,
  isSpaceRoleDemotion,
  spaceDemotionDescriptionKey,
  type SpaceRole,
  useSpaceRoleLabel,
} from "@/lib/space-roles";
import { teamSettingsPath } from "@/lib/team-settings-paths";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { withHttpFailureReason } from "@/lib/user-facing-error";

type SpaceChoice = DirectoryPrincipalOf<"space">;
type Pending = "add" | "role" | "remove";
type GrantedRow = WorkspaceGrantRow & { role: SpaceRole };
type Failure = { message: string; cause: unknown };
/** The granted list gets its own search once it is longer than this. */
const SEARCH_FROM = 8;

/** The Space's detail drawer on Team settings › Spaces. */
function spaceDetailPath(workspaceId: string): string {
  return `${teamSettingsPath("workspaces")}?space=${encodeURIComponent(workspaceId)}`;
}

/**
 * One person's Spaces, for the Team owner and administrators: add them to a Space, change their role in place, remove
 * them. A higher role applies at once, a lower one asks first; adding and removing offer Undo. The Space's only
 * administrator keeps the role, with the reason. Archived Spaces are listed apart, read-only.
 */
export function PersonSpacesPanel({
  memberId,
  name,
  items,
  onChanged,
}: {
  memberId: string;
  /** The person, as the sentences name them. */
  name: string;
  /** Every Space of the Team with the person's role (null when not in it) and its status. */
  items: WorkspaceGrantRow[];
  /** A write went through: read the Spaces and the people list again. */
  onChanged: () => void;
}) {
  const t = useTranslations("settings.people");
  const tSpaces = useTranslations("settings.workspaces");
  const tMembers = useTranslations("settings.members");
  const locale = useLocale();
  const roleLabel = useSpaceRoleLabel();
  const router = useAppRouter();
  const listLayout = useListRowsLayout();
  const copyDiagnosticsAction = useCopyDiagnosticsToastAction();
  const idBase = useId();
  const [pending, setPending] = useState<Pending | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [selected, setSelected] = useState<SpaceChoice | null>(null);
  const [role, setRole] = useState<SpaceRole>(DEFAULT_SPACE_ROLE);
  const [search, setSearch] = useState("");
  const [demotion, setDemotion] = useState<{ space: GrantedRow; to: SpaceRole } | null>(null);
  const pickerInput = useRef<HTMLInputElement>(null);
  const [refocusPicker, setRefocusPicker] = useState(false);

  // The search is disabled while adding; the cursor goes back to it once it is enabled again.
  useEffect(() => {
    if (!refocusPicker || pending === "add") return;
    setRefocusPicker(false);
    pickerInput.current?.focus();
  }, [pending, refocusPicker]);

  const granted = items.filter((item): item is GrantedRow => Boolean(item.role) && item.status === "active");
  const archived = items.filter((item): item is GrantedRow => Boolean(item.role) && item.status !== "active");
  const grantedIds = new Set(items.filter((item) => item.role).map((item) => item.workspace_id));
  const query = search.trim().toLowerCase();
  const shown = granted.length > SEARCH_FROM && query
    ? granted.filter((item) => item.name.toLowerCase().includes(query))
    : granted;

  /** "Could not … {space}: {cause}"; an unknown cause says to refresh, plus the HTTP reason when there is one. */
  const fail = (operation: "person_add_failed" | "person_role_failed" | "person_remove_failed", caught: unknown, space: string) => {
    const reason = spaceErrorReason(tSpaces, caught);
    const message = reason
      ? t(operation, { name, space, err: reason })
      : withHttpFailureReason(t(operation, { name, space, err: tSpaces("err_generic") }), caught);
    setFailure({ message, cause: caught });
    // The Spaces may be out of date (archived, someone else changed the role): read them again.
    onChanged();
  };

  /** Undo of a grant or a removal: the reverse write; a failure keeps the toast's Undo for another try. */
  const undo = async (run: () => Promise<unknown>, space: string) => {
    try {
      await run();
    } catch (caught) {
      const reason = spaceErrorReason(tSpaces, caught);
      const text = tSpaces("undo_failed", { name, space });
      toast({ kind: "error", text: reason ? `${text} ${reason}` : text, action: copyDiagnosticsAction(caught, "settings") });
      throw caught;
    }
    onChanged();
  };

  const add = async () => {
    if (!selected || pending) return;
    const space = selected;
    const grantedRole = role;
    setPending("add");
    setFailure(null);
    try {
      await upsertMemberWorkspaceGrant(memberId, space.id, grantedRole);
      setSelected(null);
      setRefocusPicker(true);
      onChanged();
      toast({
        kind: "success",
        undo: true,
        durationMs: 8_000,
        text: tSpaces("member_added", { name, space: space.name }),
        action: { label: tSpaces("archive_undo"), onAction: () => undo(() => revokeMemberWorkspaceGrant(memberId, space.id), space.name) },
      });
    } catch (caught) {
      fail("person_add_failed", caught, space.name);
    } finally {
      setPending(null);
    }
  };

  const updateRole = async (space: GrantedRow, next: SpaceRole): Promise<boolean> => {
    setPending("role");
    setFailure(null);
    try {
      await upsertMemberWorkspaceGrant(memberId, space.workspace_id, next);
      onChanged();
      return true;
    } catch (caught) {
      fail("person_role_failed", caught, space.name);
      return false;
    } finally {
      setPending(null);
    }
  };

  // A higher role applies at once; a lower one asks first and changes nothing until it is confirmed.
  const changeRole = (space: GrantedRow, next: SpaceRole) => {
    if (pending || next === space.role) return;
    setFailure(null);
    if (isSpaceRoleDemotion(space.role, next)) setDemotion({ space, to: next });
    else void updateRole(space, next);
  };

  const remove = async (space: GrantedRow) => {
    if (pending) return;
    setPending("remove");
    setFailure(null);
    try {
      await revokeMemberWorkspaceGrant(memberId, space.workspace_id);
      onChanged();
      toast({
        kind: "success",
        undo: true,
        durationMs: 8_000,
        text: tSpaces("member_removed", { name, space: space.name }),
        action: {
          label: tSpaces("archive_undo"),
          onAction: () => undo(() => upsertMemberWorkspaceGrant(memberId, space.workspace_id, space.role), space.name),
        },
      });
    } catch (caught) {
      fail("person_remove_failed", caught, space.name);
    } finally {
      setPending(null);
    }
  };

  // The Team's active Spaces by name, from the list already read; the ones the person is in are left out.
  const loadSpaces: DirectoryLoad<"space"> = async (term) => {
    const needle = term.trim().toLowerCase();
    return {
      items: items
        .filter((item) => item.status === "active" && item.name.toLowerCase().includes(needle))
        .map((item) => ({ type: "space" as const, id: item.workspace_id, name: item.name })),
      nextCursor: null,
    };
  };

  /** Why a row's role and removal are unavailable; null when they can change. */
  const lockedReason = (space: GrantedRow): string | null =>
    space.role === "admin" && space.admin_count === 1 ? tSpaces("last_admin_reason") : null;
  const joinedOn = (space: WorkspaceGrantRow) => (space.joined_at ? formatDate(space.joined_at, locale) : "") || "—";
  const roleOptions = SPACE_ROLES.map((value) => ({ value, label: roleLabel(value) }));

  const spaceLink = (space: WorkspaceGrantRow) => {
    const path = spaceDetailPath(space.workspace_id);
    return (
      <a
        className="person-spaces__name"
        href={appPath(path)}
        title={space.name}
        aria-label={t("person_open_space", { space: space.name })}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          // Plain clicks go there in the app; modified clicks keep the link (a new tab).
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          router.push(path);
        }}
      >
        {space.name}
      </a>
    );
  };
  const reasonId = (space: GrantedRow) => `${idBase}-role-reason-${space.workspace_id}`;
  /** Why the row is locked, shown on the row (a tooltip is not readable on touch screens). */
  const lockNote = (space: GrantedRow) => {
    const reason = lockedReason(space);
    return reason ? <span id={reasonId(space)} className="space-drawer-lock">{reason}</span> : null;
  };
  const roleSelect = (space: GrantedRow) => {
    const reason = lockedReason(space);
    return (
      <Select
          aria-label={t("workspace_role_for", { name: space.name })}
          size="sm"
          width="auto"
          value={space.role}
          options={roleOptions}
          disabled={Boolean(reason) || pending !== null}
          disabledReasonId={reason ? reasonId(space) : undefined}
          onValueChange={(value) => changeRole(space, value as SpaceRole)}
        />
    );
  };
  const rowMenu = (space: GrantedRow) => {
    const reason = lockedReason(space);
    return (
      <RowActionsMenu
        label={t("person_space_more", { space: space.name })}
        pending={pending !== null}
        actions={[{
          id: "remove",
          label: tSpaces("remove_member"),
          danger: true,
          // Removal applies at once and offers Undo, as on the Space's own drawer.
          confirms: false,
          disabled: Boolean(reason) || pending !== null,
          disabledReason: reason ?? undefined,
          onSelect: () => void remove(space),
        }]}
      />
    );
  };

  const failureBlock = failure ? (
    <div className="space-drawer-failure">
      <Notice tone="error">{failure.message}</Notice>
      <ErrorDiagnosticsInline error={failure.cause} surface="settings" />
    </div>
  ) : null;

  const list = granted.length === 0 ? (
    <EmptyState layout="list" title={t("person_spaces_empty", { name })} />
  ) : shown.length === 0 ? (
    <EmptyState kind="no-match" layout="list" title={t("person_spaces_search_empty")} />
  ) : listLayout ? (
    <ListRows label={t("person_spaces_label", { name })} className="space-drawer-rows">
      {shown.map((space) => (
        <ListRow
          key={space.workspace_id}
          title={spaceLink(space)}
          meta={<span className="ui-tabular">{tSpaces("joined_on", { date: joinedOn(space) })}</span>}
          status={roleSelect(space)}
          actions={rowMenu(space)}
          detail={lockNote(space) ?? undefined}
        />
      ))}
    </ListRows>
  ) : (
    <Table label={t("person_spaces_label", { name })} className="space-drawer-table person-spaces-table" fixed columns={[null, "7rem", "8rem", "3rem"]}>
      <thead>
        <tr>
          <th scope="col">{t("person_col_space")}</th>
          <th scope="col">{tSpaces("col_role")}</th>
          <th scope="col">{tSpaces("col_joined")}</th>
          <th scope="col" className="ui-table-actions"><span className="sr-only">{tSpaces("col_actions")}</span></th>
        </tr>
      </thead>
      <tbody>
        {shown.map((space) => (
          <TableRow key={space.workspace_id}>
            <td>{spaceLink(space)}{lockNote(space)}</td>
            <td>{roleSelect(space)}</td>
            <td className="ui-tabular space-drawer-muted">{joinedOn(space)}</td>
            <TableActionsCell>{rowMenu(space)}</TableActionsCell>
          </TableRow>
        ))}
      </tbody>
    </Table>
  );

  const spaceFieldId = `${idBase}-space`;
  const roleFieldId = `${idBase}-role`;
  return (
    <>
      {!demotion ? failureBlock : null}
      <div
        className="space-drawer-add"
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          // Enter in the search with a Space chosen (the list is closed) adds it.
          if (event.key !== "Enter" || event.defaultPrevented || event.target !== pickerInput.current || !selected) return;
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          void add();
        }}
      >
        <Field id={spaceFieldId} label={t("person_add_space_label")} className="space-drawer-add__person">
          <DirectoryPicker<"space">
            key={memberId}
            label={t("person_add_space_label")}
            labelledBy={`${spaceFieldId}-label`}
            placeholder={t("person_add_space_placeholder")}
            kinds={["space"]}
            load={loadSpaces}
            isExcluded={(principal) => grantedIds.has(principal.id)}
            emptyText={(term) => term ? t("person_add_space_no_match", { term }) : t("person_add_space_none")}
            selected={selected}
            onPick={setSelected}
            onDeselect={() => setSelected(null)}
            disabled={pending === "add"}
            inputRef={pickerInput}
          />
        </Field>
        <Field id={roleFieldId} label={tSpaces("add_role_label")}>
          <Select id={roleFieldId} width="auto" value={role} options={roleOptions} onValueChange={(value) => setRole(value as SpaceRole)} />
        </Field>
        <Button variant="primary" disabled={!selected} loading={pending === "add"} onClick={() => void add()}>
          {tSpaces("add_submit")}
        </Button>
      </div>
      {granted.length > SEARCH_FROM ? (
        <SearchField label={t("person_spaces_search")} value={search} onChange={setSearch} className="person-spaces__search" />
      ) : null}
      {list}
      {archived.length ? (
        <Disclosure appearance="row" summary={t("person_archived_group", { count: archived.length })} className="person-spaces__archived">
          <ListRows label={t("person_archived_group", { count: archived.length })} className="space-drawer-rows">
            {archived.map((space) => (
              <ListRow
                key={space.workspace_id}
                title={spaceLink(space)}
                meta={tSpaces("archived_reason")}
                status={<span className="space-drawer-muted">{roleLabel(space.role)}</span>}
                muted
              />
            ))}
          </ListRows>
        </Disclosure>
      ) : null}
      {demotion ? (
        <ConfirmDialog
          title={t("person_demote_title", { name, space: demotion.space.name, role: roleLabel(demotion.to) })}
          description={tMembers(spaceDemotionDescriptionKey(demotion.space.role, demotion.to), {
            name,
            from: roleLabel(demotion.space.role),
            to: roleLabel(demotion.to),
          })}
          confirmLabel={tMembers("demote_confirm")}
          cancelLabel={tMembers("cancel")}
          tone="primary"
          busy={pending === "role"}
          onCancel={() => setDemotion(null)}
          onConfirm={() => void updateRole(demotion.space, demotion.to).then((ok) => { if (ok) setDemotion(null); })}
        >
          {failureBlock}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
