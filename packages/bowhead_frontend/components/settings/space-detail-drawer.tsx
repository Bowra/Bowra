"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ErrorDiagnosticsInline, useCopyDiagnosticsToastAction } from "@/components/error-notice";
import { useSpaceInstructionsSurface } from "@/components/settings/space-instructions";
import {
  spaceErrorReason,
  spaceFailureMessage,
  type SpaceActionFailure,
  type SpaceOperation,
} from "@/components/settings/team-spaces-errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "@/components/ui/directory-picker";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import {
  fetchAdminMembers,
  revokeMemberWorkspaceGrant,
  upsertMemberWorkspaceGrant,
  type AdminMemberRow,
} from "@/lib/admin-members-api";
import { fetchTeamSpaceMembers, type SpaceMemberRow, type TeamSpaceRow } from "@/lib/admin-spaces-api";
import { formatDate } from "@/lib/locale";
import { spaceSettingsPath } from "@/lib/space-settings-paths";
import {
  DEFAULT_SPACE_ROLE,
  SPACE_ROLES,
  isSpaceRoleDemotion,
  spaceDemotionDescriptionKey,
  type SpaceRole,
  useSpaceRoleLabel,
} from "@/lib/space-roles";
import { useAppRouter } from "@/lib/use-app-router";
import { switchActiveSpace } from "@/lib/use-space";
import { toast } from "@/lib/use-toast";

export type SpaceDrawerTab = "members" | "instructions";
type Person = DirectoryPrincipalOf<"user">;
type Pending = "add" | "role" | "remove";
/** People per page in the add-person search; Load more reads the next page. */
const PEOPLE_PAGE_SIZE = 20;

function memberName(member: { display_name: string | null; email: string }): string {
  return member.display_name?.trim() || member.email;
}

function personFromMember(member: AdminMemberRow): Person {
  const name = memberName(member);
  // Team governance reads the full address; it is the note beside the name.
  return { type: "user", id: member.user_id, name, user: { id: member.user_id, display_name: name, email_masked: member.email } };
}

/**
 * One Space of the team, for its Team owner and administrators: who is in it and with which role, and its AI work
 * instructions, without joining it. Membership writes go through the member Space-grant routes, which keep the admin
 * audit; an archived Space opens read-only.
 */
export function SpaceDetailDrawer({
  space,
  focusAdd = false,
  busy,
  onClose,
  onChanged,
  onArchive,
  onRestore,
}: {
  space: TeamSpaceRow;
  /** Put the cursor in the add-person search (right after the Space was created). */
  focusAdd?: boolean;
  /** A list action (archive, restore) is running. */
  busy: boolean;
  onClose: () => void;
  /** The roster changed, so the list's member counts need reading again. */
  onChanged: () => void;
  onArchive: (space: TeamSpaceRow) => void;
  onRestore: (space: TeamSpaceRow) => void;
}) {
  const t = useTranslations("settings.workspaces");
  const tMembers = useTranslations("settings.members");
  const tPeople = useTranslations("settings.people");
  const locale = useLocale();
  const roleLabel = useSpaceRoleLabel();
  const router = useAppRouter();
  const listLayout = useListRowsLayout();
  const copyDiagnosticsAction = useCopyDiagnosticsToastAction();
  const idBase = useId();
  const [tab, setTab] = useState<SpaceDrawerTab>("members");
  const instructions = useSpaceInstructionsSurface({ workspaceId: space.workspace_id, onClose });
  const [members, setMembers] = useState<SpaceMemberRow[] | null>(null);
  const [loadFailure, setLoadFailure] = useState<SpaceActionFailure | null>(null);
  const [failure, setFailure] = useState<SpaceActionFailure | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [selected, setSelected] = useState<Person | null>(null);
  const [role, setRole] = useState<SpaceRole>(DEFAULT_SPACE_ROLE);
  const [demotion, setDemotion] = useState<{ member: SpaceMemberRow; to: SpaceRole } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const pickerInput = useRef<HTMLInputElement>(null);
  const [refocusPicker, setRefocusPicker] = useState(false);
  const workspaceId = space.workspace_id;
  const archived = space.status === "archived";
  const joined = Boolean(space.caller_membership);

  const reload = useCallback(() => setReloadTick((value) => value + 1), []);
  // The name only labels a failed read; a rename does not need a second read.
  const spaceName = useRef(space.name);
  spaceName.current = space.name;

  useEffect(() => {
    setMembers(null);
    setSelected(null);
    setFailure(null);
  }, [workspaceId]);

  useEffect(() => {
    let cancelled = false;
    setLoadFailure(null);
    void fetchTeamSpaceMembers(workspaceId)
      .then((result) => {
        if (!cancelled) setMembers(result.items);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setLoadFailure({ message: spaceFailureMessage(t, "roster_load_failed", caught, { name: spaceName.current }, { read: true }), cause: caught });
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick, t, workspaceId]);

  // The search is disabled while adding; the cursor goes back to it once it is enabled again.
  useEffect(() => {
    if (!refocusPicker || pending === "add") return;
    setRefocusPicker(false);
    pickerInput.current?.focus();
  }, [pending, refocusPicker]);

  const changed = () => {
    reload();
    onChanged();
  };
  const fail = (operation: SpaceOperation, caught: unknown, name: string) => {
    setFailure({ message: spaceFailureMessage(t, operation, caught, { name }), cause: caught });
    // The roster may be out of date (someone left, the Space was archived): read it again so the rows show what is there.
    reload();
  };

  /** Undo of a grant or a removal: the reverse write; a failure keeps the toast's Undo for another try. */
  const undo = async (run: () => Promise<unknown>, name: string) => {
    try {
      await run();
    } catch (caught) {
      const reason = spaceErrorReason(t, caught);
      toast({
        kind: "error",
        text: reason ? `${t("undo_failed", { name, space: space.name })} ${reason}` : t("undo_failed", { name, space: space.name }),
        action: copyDiagnosticsAction(caught, "settings"),
      });
      throw caught;
    }
    changed();
  };

  const add = async () => {
    if (!selected || pending || archived) return;
    const person = selected;
    const grantedRole = role;
    setPending("add");
    setFailure(null);
    try {
      await upsertMemberWorkspaceGrant(person.id, workspaceId, grantedRole);
      setSelected(null);
      setRefocusPicker(true);
      changed();
      toast({
        kind: "success",
        undo: true,
        durationMs: 8_000,
        text: t("member_added", { name: person.name, space: space.name }),
        action: { label: t("archive_undo"), onAction: () => undo(() => revokeMemberWorkspaceGrant(person.id, workspaceId), person.name) },
      });
    } catch (caught) {
      fail("add_failed", caught, person.name);
    } finally {
      setPending(null);
    }
  };

  const updateRole = async (member: SpaceMemberRow, next: SpaceRole): Promise<boolean> => {
    setPending("role");
    setFailure(null);
    try {
      await upsertMemberWorkspaceGrant(member.user_id, workspaceId, next);
      changed();
      return true;
    } catch (caught) {
      fail("role_failed", caught, memberName(member));
      return false;
    } finally {
      setPending(null);
    }
  };

  // A higher role applies at once; a lower one asks first and changes nothing until it is confirmed.
  const changeRole = (member: SpaceMemberRow, next: SpaceRole) => {
    if (pending || archived || next === member.role) return;
    setFailure(null);
    if (isSpaceRoleDemotion(member.role, next)) setDemotion({ member, to: next });
    else void updateRole(member, next);
  };

  const remove = async (member: SpaceMemberRow) => {
    if (pending || archived) return;
    const name = memberName(member);
    setPending("remove");
    setFailure(null);
    try {
      await revokeMemberWorkspaceGrant(member.user_id, workspaceId);
      changed();
      toast({
        kind: "success",
        undo: true,
        durationMs: 8_000,
        text: t("member_removed", { name, space: space.name }),
        action: { label: t("archive_undo"), onAction: () => undo(() => upsertMemberWorkspaceGrant(member.user_id, workspaceId, member.role), name) },
      });
    } catch (caught) {
      fail("remove_failed", caught, name);
    } finally {
      setPending(null);
    }
  };

  // Team members by name or email, one server page at a time.
  const loadPeople: DirectoryLoad<"user"> = async (term, cursor) => {
    const page = typeof cursor === "number" ? cursor : 1;
    const result = await fetchAdminMembers({ page, size: PEOPLE_PAGE_SIZE, q: term });
    const total = result.total ?? result.items.length;
    return { items: result.items.map(personFromMember), nextCursor: page * PEOPLE_PAGE_SIZE < total ? page + 1 : null };
  };

  const selectTab = (next: SpaceDrawerTab) => {
    if (next === tab) return;
    if (tab === "instructions") instructions.requestLeave(() => setTab(next), "switch");
    else setTab(next);
  };
  const requestClose = () => instructions.requestLeave(onClose);

  const memberIds = new Set((members ?? []).map((member) => member.user_id));
  const adminCount = (members ?? []).filter((member) => member.role === "admin").length;
  /** Why a row's role and removal are unavailable; null when they can change. */
  const lockedReason = (member: SpaceMemberRow): string | null => {
    if (archived) return t("archived_reason");
    if (member.role === "admin" && adminCount === 1) return t("last_admin_reason");
    return null;
  };
  const teamRoleBadge = (member: SpaceMemberRow): ReactNode => {
    if (member.team_role === null) return <Badge tone="outline" size="sm">{t("not_in_team")}</Badge>;
    if (member.team_role === "member") return null;
    return <Badge tone="outline" size="sm">{tPeople(`role_${member.team_role}`)}</Badge>;
  };
  const joinedOn = (member: SpaceMemberRow) => (member.joined_at ? formatDate(member.joined_at, locale) : "") || "—";
  const roleOptions = SPACE_ROLES.map((value) => ({ value, label: roleLabel(value) }));

  const reasonId = (member: SpaceMemberRow) => `${idBase}-role-reason-${member.user_id}`;
  /**
   * Why the row is locked, shown on the row (a tooltip is not readable on touch screens). An archived Space says so once
   * above the roster, so its rows keep the reason for screen readers only.
   */
  const lockNote = (member: SpaceMemberRow) => {
    const reason = lockedReason(member);
    if (!reason) return null;
    return <span id={reasonId(member)} className={archived ? "sr-only" : "space-drawer-lock"}>{reason}</span>;
  };
  const roleSelect = (member: SpaceMemberRow) => {
    const name = memberName(member);
    const reason = lockedReason(member);
    return (
      <Select
          aria-label={t("role_for", { name })}
          size="sm"
          width="auto"
          value={member.role}
          options={roleOptions}
          disabled={Boolean(reason) || pending !== null}
          disabledReasonId={reason ? reasonId(member) : undefined}
          onValueChange={(value) => changeRole(member, value as SpaceRole)}
        />
    );
  };
  const rowMenu = (member: SpaceMemberRow) => {
    const name = memberName(member);
    const reason = lockedReason(member);
    return (
      <RowActionsMenu
        label={t("more_actions_for", { name })}
        pending={pending !== null}
        actions={[{
          id: "remove",
          label: t("remove_member"),
          danger: true,
          // Removal applies at once and offers Undo, like archiving.
          confirms: false,
          disabled: Boolean(reason) || pending !== null,
          disabledReason: reason ?? undefined,
          onSelect: () => void remove(member),
        }]}
      />
    );
  };
  const person = (member: SpaceMemberRow) => {
    const name = memberName(member);
    return (
      <div className="member-cell">
        <div className="member-cell__body">
          <div className="member-cell__name space-drawer-person" title={name}>
            <span>{name}</span>
            {teamRoleBadge(member)}
          </div>
          {member.display_name && member.email ? <div className="member-cell__email" title={member.email}>{member.email}</div> : null}
        </div>
      </div>
    );
  };

  const headActions: RowAction[] = [
    {
      id: "switch",
      label: t("switch_to"),
      disabled: !joined || archived,
      disabledReason: archived ? t("archived_reason") : !joined ? t("not_member_reason") : undefined,
      onSelect: () => {
        switchActiveSpace(workspaceId);
        toast({ kind: "success", text: t("switched", { name: space.name }) });
      },
    },
    {
      id: "settings",
      label: t("open_space_settings"),
      disabled: !joined || archived,
      disabledReason: archived ? t("archived_reason") : !joined ? t("not_member_reason") : undefined,
      onSelect: () => instructions.requestLeave(() => {
        switchActiveSpace(workspaceId);
        router.push(spaceSettingsPath("general"));
      }),
    },
    archived
      ? { id: "restore", label: t("restore"), disabled: busy, onSelect: () => onRestore(space) }
      : { id: "archive", label: t("archive"), disabled: busy, onSelect: () => onArchive(space) },
  ];
  const memberCount = members ? members.length : space.member_count;
  const summary = t("members_summary", { members: memberCount, admins: members ? adminCount : space.admin_count });
  const created = formatDate(space.created_at, locale);
  const failureBlock = failure ? (
    <div className="space-drawer-failure">
      <Notice tone="error">{failure.message}</Notice>
      <ErrorDiagnosticsInline error={failure.cause} surface="settings" />
    </div>
  ) : null;

  const roster = members === null ? (
    loadFailure ? (
      <EmptyState kind="error" layout="list" title={loadFailure.message} primaryAction={{ label: t("retry"), onClick: reload }}
        aside={<ErrorDiagnosticsInline error={loadFailure.cause} surface="settings" />} />
    ) : <LoadingSkeleton label={t("loading")} />
  ) : listLayout ? (
    <ListRows label={t("roster_label", { name: space.name })} className="space-drawer-rows">
      {members.map((member) => (
        <ListRow
          key={member.user_id}
          title={person(member)}
          meta={<span className="ui-tabular">{t("joined_on", { date: joinedOn(member) })}</span>}
          status={roleSelect(member)}
          actions={rowMenu(member)}
          detail={lockNote(member) ?? undefined}
        />
      ))}
    </ListRows>
  ) : (
    <Table label={t("roster_label", { name: space.name })} className="space-drawer-table" fixed columns={[null, "7rem", "8rem", "3rem"]}>
      <thead>
        <tr>
          <th scope="col">{t("col_person")}</th>
          <th scope="col">{t("col_role")}</th>
          <th scope="col">{t("col_joined")}</th>
          <th scope="col" className="ui-table-actions"><span className="sr-only">{t("col_actions")}</span></th>
        </tr>
      </thead>
      <tbody>
        {members.map((member) => (
          <TableRow key={member.user_id}>
            <td>{person(member)}{lockNote(member)}</td>
            <td>{roleSelect(member)}</td>
            <td className="ui-tabular space-drawer-muted">{joinedOn(member)}</td>
            <TableActionsCell>{rowMenu(member)}</TableActionsCell>
          </TableRow>
        ))}
      </tbody>
    </Table>
  );

  const personFieldId = `${idBase}-person`;
  const roleFieldId = `${idBase}-role`;
  return (
    <>
      <Dialog
        title={space.name}
        variant="drawer"
        width={560}
        busy={pending !== null || instructions.busy}
        onClose={requestClose}
        footer={tab === "instructions" ? instructions.footer : undefined}
      >
        <div className="space-drawer">
          <div className="space-drawer-head">
            <span className="space-drawer-meta ui-tabular">
              {summary}
              {created ? <> · {t("created_on", { date: created })}</> : null}
            </span>
            {archived ? <Badge tone="outline" size="sm">{t("status_archived")}</Badge> : null}
            <RowActionsMenu label={t("more_actions_for", { name: space.name })} pending={busy} actions={headActions} />
          </div>
          {!joined ? <Notice tone="muted">{t("not_joined_notice")}</Notice> : null}
          {archived ? <Notice tone="muted">{t("archived_notice")}</Notice> : null}
          <Tabs value={tab} onValueChange={(next) => selectTab(next as SpaceDrawerTab)} idBase={`${idBase}-tabs`}>
            <TabList appearance="underline" aria-label={space.name}>
              <Tab value="members">{t("tab_members")}</Tab>
              <Tab value="instructions">{t("edit_instructions")}</Tab>
            </TabList>
            <TabPanel value="members" className="space-drawer-panel">
              {!demotion ? failureBlock : null}
              {!archived ? (
                <div
                  className="space-drawer-add"
                  onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                    // Enter in the search with a person chosen (the list is closed) adds them.
                    if (event.key !== "Enter" || event.defaultPrevented || event.target !== pickerInput.current || !selected) return;
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    event.preventDefault();
                    void add();
                  }}
                >
                  <Field id={personFieldId} label={t("add_person_label")} className="space-drawer-add__person">
                    <DirectoryPicker<"user">
                      key={workspaceId}
                      label={t("add_person_label")}
                      labelledBy={`${personFieldId}-label`}
                      placeholder={t("add_person_placeholder")}
                      kinds={["user"]}
                      load={loadPeople}
                      isExcluded={(principal) => memberIds.has(principal.id)}
                      renderMeta={(principal) => principal.user.email_masked === principal.name ? undefined : principal.user.email_masked}
                      emptyText={(term) => term ? t("add_person_no_match", { term }) : t("add_person_none")}
                      selected={selected}
                      onPick={setSelected}
                      onDeselect={() => setSelected(null)}
                      disabled={pending === "add"}
                      autoFocus={focusAdd}
                      inputRef={pickerInput}
                    />
                  </Field>
                  <Field id={roleFieldId} label={t("add_role_label")}>
                    <Select id={roleFieldId} width="auto" value={role} options={roleOptions} onValueChange={(value) => setRole(value as SpaceRole)} />
                  </Field>
                  <Button variant="primary" disabled={!selected} loading={pending === "add"} onClick={() => void add()}>
                    {t("add_submit")}
                  </Button>
                </div>
              ) : null}
              {roster}
            </TabPanel>
            <TabPanel value="instructions" className="space-drawer-panel">
              {instructions.body}
            </TabPanel>
          </Tabs>
        </div>
      </Dialog>
      {demotion ? (
        <ConfirmDialog
          title={tMembers("demote_title", { name: memberName(demotion.member), role: roleLabel(demotion.to) })}
          description={tMembers(spaceDemotionDescriptionKey(demotion.member.role, demotion.to), {
            name: memberName(demotion.member),
            from: roleLabel(demotion.member.role),
            to: roleLabel(demotion.to),
          })}
          confirmLabel={tMembers("demote_confirm")}
          cancelLabel={tMembers("cancel")}
          tone="primary"
          busy={pending === "role"}
          onCancel={() => setDemotion(null)}
          onConfirm={() => void updateRole(demotion.member, demotion.to).then((ok) => { if (ok) setDemotion(null); })}
        >
          {failureBlock}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
