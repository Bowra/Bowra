"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocale, useTranslations } from "next-intl";

import { fetchMe } from "@/lib/auth-api";
import { spaceMemberErrorKey } from "@/lib/space-member-error";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { apiJson, apiVoid } from "@/lib/api-client";
import { formatDate } from "@/lib/locale";
import { TEAM_SETTINGS_ROLES, teamRoleForUser } from "@/lib/settings-navigation";
import { DEFAULT_SPACE_ROLE, SPACE_ROLES, isSpaceRoleDemotion, spaceDemotionDescriptionKey, type SpaceRole, useSpaceRoleLabel } from "@/lib/space-roles";
import { teamSettingsPath } from "@/lib/team-settings-paths";
import { useAppRouter } from "@/lib/use-app-router";
import { useSpace } from "@/lib/use-space";
import { Button } from "@/components/ui/button";
import { AppLink, ButtonLink } from "@/components/ui/button-link";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "@/components/ui/directory-picker";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import { withHttpFailureReason } from "@/lib/user-facing-error";

type Role = SpaceRole;
type Member = { user_id: string; role: Role; joined_at: string; email?: string; display_name?: string | null };
type Candidate = { user_id: string; email: string; display_name: string | null };
type CandidatePrincipal = DirectoryPrincipalOf<"user">;
type Translator = ReturnType<typeof useTranslations<"settings.members">>;
/** A role change to a lower role asks first; a change to a higher role applies at once. */
type Demotion = { userId: string; name: string; from: Role; to: Role; self: boolean };
type RoleLabel = (role: Role) => string;
const CANDIDATE_LABEL_ID = "settings-members-candidate-label";

/** The name a member is shown by: the display name, or the email when there is none. */
function memberName(member: Member): string {
  return member.display_name || member.email || member.user_id;
}

function candidatePrincipal(candidate: Candidate): CandidatePrincipal {
  const name = candidate.display_name?.trim() || candidate.email;
  // The candidate list gives the people who manage this Space the full address; it is the note beside the name.
  return { type: "user", id: candidate.user_id, name, user: { id: candidate.user_id, display_name: name, email_masked: candidate.email } };
}

function candidateMatches(candidate: Candidate, term: string): boolean {
  const needle = term.toLocaleLowerCase();
  return !needle || (candidate.display_name ?? "").toLocaleLowerCase().includes(needle) || candidate.email.toLocaleLowerCase().includes(needle);
}

export function SettingsMembers() {
  const t = useTranslations("settings.members");
  const roleLabel = useSpaceRoleLabel();
  const locale = useLocale();
  // Below 640 use list rows instead of a table.
  const listLayout = useListRowsLayout();
  const router = useAppRouter();
  const workspace = useSpace();
  // The page manages the current Space only (the one the settings sidebar names); another Space is reached by
  // switching Spaces, as on its other settings pages.
  const selectedWs = workspace.activeId && workspace.items.some((item) => item.id === workspace.activeId)
    ? workspace.activeId
    : "";
  const callerSpaceRole = workspace.items.find((item) => item.id === selectedWs)?.role ?? null;
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<CandidatePrincipal | null>(null);
  const [role, setRole] = useState<Role>(DEFAULT_SPACE_ROLE);
  const [pending, setPending] = useState<"add" | "role" | "remove" | null>(null);
  const busy = pending !== null;
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCause, setErrorCause] = useState<unknown>();
  const loadRevision = useRef(0);
  const currentSpace = useRef(selectedWs);
  currentSpace.current = selectedWs;
  // The Space's candidates, read with the member list and reused by the picker's searches until the next reload.
  const candidateRequest = useRef<{ space: string; read: Promise<Candidate[]> } | null>(null);
  const pickerInput = useRef<HTMLInputElement>(null);
  const [refocusPicker, setRefocusPicker] = useState(false);
  const failure = (caught: unknown, operation: "load_failed" | "add_failed" | "role_failed" | "remove_failed") => {
    const key = spaceMemberErrorKey(caught);
    setErrorCause(caught);
    setError(key === "err_generic" ? t(operation, { err: "" }) : t(key));
  };
  const [meId, setMeId] = useState("");
  const [canManageSpaces, setCanManageSpaces] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [demotion, setDemotion] = useState<Demotion | null>(null);
  const ready = Boolean(selectedWs) && !workspace.loading && !workspace.error;
  // Role changes and removals need this Space's administrator (the server checks the same); adding people is also
  // open to Team owners and admins. Controls the caller cannot use are disabled, with the reason above the list.
  const isSpaceAdmin = callerSpaceRole === "admin";
  const canAdd = isSpaceAdmin || canManageSpaces;

  useEffect(() => {
    void fetchMe().then((me) => {
      setMeId(me.id);
      const teamRole = teamRoleForUser(me);
      setCanManageSpaces(teamRole !== null && TEAM_SETTINGS_ROLES.includes(teamRole));
    }).catch((caught) => failure(caught, "load_failed"));
  }, []);

  // A pick belongs to the Space it was made in.
  useEffect(() => { setSelected(null); }, [selectedWs]);

  const readCandidates = useCallback((space: string, fresh: boolean) => {
    const cached = candidateRequest.current;
    if (!fresh && cached?.space === space) return cached.read;
    const read = apiJson<{ items?: Candidate[] }>(`/api/v1/workspaces/${encodeURIComponent(space)}/member-candidates`)
      .then((result) => result.items ?? []);
    const entry = { space, read };
    candidateRequest.current = entry;
    // A failed read is not kept, so the picker's Retry reads again.
    read.catch(() => {
      if (candidateRequest.current === entry) candidateRequest.current = null;
    });
    return read;
  }, []);

  const load = useCallback(async () => {
    const revision = ++loadRevision.current;
    if (!ready) {
      setMembers([]);
      candidateRequest.current = null;
      setSelected(null);
      return;
    }
    setError(null);
    try {
      const [memberResult, nextCandidates] = await Promise.all([
        apiJson<{ members?: Member[] }>(`/api/v1/workspaces/${encodeURIComponent(selectedWs)}/members`),
        // Only people who may add members can read the candidates; for anyone else the list is read alone.
        canAdd ? readCandidates(selectedWs, true) : Promise.resolve<Candidate[]>([]),
      ]);
      if (revision !== loadRevision.current || currentSpace.current !== selectedWs) return;
      setMembers(memberResult.members ?? []);
      setSelected((current) => current && nextCandidates.some((item) => item.user_id === current.id) ? current : null);
    } catch (caught) {
      if (revision !== loadRevision.current || currentSpace.current !== selectedWs) return;
      const key = spaceMemberErrorKey(caught);
      setErrorCause(caught);
      setError(key === "err_generic" ? withHttpFailureReason(t("load_failed", { err: "" }), caught, { read: true }) : t(key));
    }
  }, [canAdd, ready, readCandidates, selectedWs, t]);
  useEffect(() => { void load(); }, [load]);

  // The picker is disabled while adding; focus returns to it once it is enabled again.
  useEffect(() => {
    if (!refocusPicker || pending === "add") return;
    setRefocusPicker(false);
    pickerInput.current?.focus();
  }, [pending, refocusPicker]);

  // Team members who are not in this Space yet, by name or email; the list is short, so it is one page.
  const loadCandidates: DirectoryLoad<"user"> = async (term) => {
    const candidates = await readCandidates(selectedWs, false);
    return { items: candidates.filter((candidate) => candidateMatches(candidate, term)).map(candidatePrincipal), nextCursor: null };
  };
  const memberIds = new Set(members.map((member) => member.user_id));

  const flash = (next: string, isError = false) => {
    if (isError) setError(next); else setMessage(next);
  };
  const addMember = async () => {
    if (!selected || !ready || busy) return;
    ++loadRevision.current;
    setPending("add");
    setError(null);
    setErrorCause(undefined);
    try {
      await apiVoid(`/api/v1/workspaces/${encodeURIComponent(selectedWs)}/members`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id: selected.id, role }),
      });
      flash(t("member_added"));
      setSelected(null);
      setRefocusPicker(true);
      await load();
    } catch (caught) {
      if (currentSpace.current === selectedWs) failure(caught, "add_failed");
    } finally { setPending(null); }
  };
  const updateRole = async (userId: string, nextRole: Role): Promise<boolean> => {
    ++loadRevision.current;
    setPending("role");
    setError(null);
    setErrorCause(undefined);
    try {
      await apiVoid(`/api/v1/workspaces/${encodeURIComponent(selectedWs)}/members/${encodeURIComponent(userId)}/role`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: nextRole }) });
      await load();
      return true;
    } catch (caught) {
      if (currentSpace.current === selectedWs) failure(caught, "role_failed");
      return false;
    } finally { setPending(null); }
  };
  // A higher role applies at once; a lower one asks first and changes nothing until it is confirmed.
  const changeRole = (member: Member, nextRole: Role) => {
    if (busy || !isSpaceAdmin || nextRole === member.role) return;
    if (!isSpaceRoleDemotion(member.role, nextRole)) {
      void updateRole(member.user_id, nextRole);
      return;
    }
    setError(null);
    setErrorCause(undefined);
    setDemotion({ userId: member.user_id, name: memberName(member), from: member.role, to: nextRole, self: member.user_id === meId });
  };
  const confirmDemotion = async () => {
    if (!demotion || busy) return;
    if (await updateRole(demotion.userId, demotion.to)) setDemotion(null);
  };
  const removeMember = async () => {
    if (!removeTarget) return;
    ++loadRevision.current;
    setPending("remove");
    setError(null);
    setErrorCause(undefined);
    try {
      await apiVoid(`/api/v1/workspaces/${encodeURIComponent(selectedWs)}/members/${encodeURIComponent(removeTarget)}`, { method: "DELETE" });
      setRemoveTarget(null);
      await load();
    } catch (caught) {
      if (currentSpace.current === selectedWs) failure(caught, "remove_failed");
    } finally { setPending(null); }
  };
  const removeMemberRecord = removeTarget ? members.find((member) => member.user_id === removeTarget) : undefined;
  const errorBlock = error ? <><Notice tone="error">{error}</Notice><ErrorDiagnosticsInline error={errorCause} surface="settings" /></> : null;

  return <div className="legacy-members-page">
    <SettingsPageHeader
      title={t("title")}
      description={t("subtitle")}
      // Team owners and admins manage the same roster from the Space's drawer in team settings.
      secondary={canManageSpaces && selectedWs
        ? <ButtonLink href={`${teamSettingsPath("workspaces")}?space=${encodeURIComponent(selectedWs)}`}>{t("open_in_team_settings")}</ButtonLink>
        : undefined}
    />
    {message ? <Notice tone="success">{message}</Notice> : null}
    {!removeTarget && !demotion ? errorBlock : null}
    {!workspace.loading && !workspace.error && !selectedWs ? <Notice tone="muted">
      {canManageSpaces ? <Button size="sm" onClick={() => router.push("/team/settings/spaces/")}>{t("open_workspaces")}</Button> : t("workspace_contact_admin")}
    </Notice> : null}
    {ready && !isSpaceAdmin && callerSpaceRole ? <Notice tone="muted">
      {t(canAdd ? "not_space_admin_team" : "not_space_admin", { role: roleLabel(callerSpaceRole) })}
      {canManageSpaces ? <> <AppLink href={teamSettingsPath("people")}>{t("open_people")}</AppLink></> : null}
    </Notice> : null}
    {ready ? <>
      {canAdd ? <section className="ui-section-card legacy-members-section ui-members-group ui-members-add">
        <h2 className="ui-section-title legacy-members-section-title">{t("add_existing_member")}</h2><p className="ui-section-desc legacy-members-subtitle">{t("add_existing_member_hint")}</p>
        <div
          className="legacy-members-add-row ui-members-add-row"
          onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
            // Enter in the search box with a pick held (the list is closed) adds it.
            if (event.key !== "Enter" || event.defaultPrevented || event.target !== pickerInput.current || !selected) return;
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            void addMember();
          }}
        >
          <Field id="settings-members-candidate" label={t("member_label")} className="legacy-space-members-candidate-field">
            <DirectoryPicker<"user">
              key={selectedWs}
              label={t("member_label")}
              labelledBy={CANDIDATE_LABEL_ID}
              placeholder={t("candidate_placeholder")}
              kinds={["user"]}
              load={loadCandidates}
              isExcluded={(principal) => memberIds.has(principal.id)}
              renderMeta={(principal) => principal.user.email_masked === principal.name ? undefined : principal.user.email_masked}
              emptyText={(term) => term ? t("candidate_no_match", { term }) : t("no_member_candidates")}
              selected={selected}
              onPick={(principal) => setSelected(principal)}
              onDeselect={() => setSelected(null)}
              disabled={pending === "add"}
              inputRef={pickerInput}
            />
          </Field>
          <Field id="settings-members-role" label={t("role_label")}><select id="settings-members-role" value={role} onChange={(event) => setRole(event.target.value as Role)} className="ui-input legacy-input-members"><RoleOptions roleLabel={roleLabel} /></select></Field>
          <Button variant="primary" disabled={!selected} loading={pending === "add"} onClick={() => void addMember()}>{t("add_member")}</Button>
        </div>
        {/* People outside the Team are added to it first; only Team owners and admins can open the page that does it. */}
        <p className="ui-section-desc legacy-members-subtitle legacy-members-subtitle--last">
          {canManageSpaces
            ? <>{t("outside_team_hint_team_admin")} <AppLink href={teamSettingsPath("people")}>{t("open_people")}</AppLink></>
            : t("outside_team_hint")}
        </p>
      </section> : null}
      <section className="ui-section-card legacy-members-section ui-members-group ui-members-list"><h2 className="ui-section-title legacy-members-section-title">{t("active_members_title", { count: members.length })}</h2>
        {listLayout ? (
          // Mobile (< 640): list rows replace table (decision 12); name/email occupy two heading lines, joined date a third, role dropdown at row end, Remove in ⋯.
          <ListRows label={t("active_members_title", { count: members.length })} className="ui-members-rows">
            {members.map((member) => {
              const lastAdmin = member.role === "admin" && members.filter((item) => item.role === "admin").length === 1;
              const locked = !isSpaceAdmin || (member.user_id === meId && lastAdmin);
              const name = memberName(member);
              // Ellipsize long email in the row; retain full node text for screen readers and expose it on hover (same contract as credit list rows).
              return <ListRow key={member.user_id} title={<span title={name}>{name}</span>}
                subtitle={member.display_name && member.email ? <span title={member.email}>{member.email}</span> : undefined}
                meta={<span className="ui-tabular">{t("table.joined")} {formatJoinedDate(member.joined_at, locale)}</span>}
                status={<RoleSelect t={t} roleLabel={roleLabel} member={member} name={name} disabled={busy || locked} onChange={changeRole} />}
                actions={<RowActionsMenu label={t("more_actions_for", { name })} pending={busy} actions={[{ id: "remove", label: t("remove"), danger: true, disabled: busy || locked, disabledReason: !isSpaceAdmin ? t("remove_space_admin_only") : locked ? t("remove_last_admin_reason") : undefined, onSelect: () => setRemoveTarget(member.user_id) }]} />} />;
            })}
          </ListRows>
        ) : <Table className="legacy-members-table" label={t("active_members_title", { count: members.length })}><thead><tr><th className="legacy-members-cell">{t("table.member")}</th><th className="legacy-members-cell">{t("table.role")}</th><th className="legacy-members-cell">{t("table.joined")}</th><th className="legacy-members-cell ui-table-actions" /></tr></thead><tbody>{members.map((member) => {
          const lastAdmin = member.role === "admin" && members.filter((item) => item.role === "admin").length === 1;
          const locked = !isSpaceAdmin || (member.user_id === meId && lastAdmin);
          const name = memberName(member);
          // The display name, with the email as a second line (the same identity cell as the team member table).
          return <TableRow key={member.user_id}><td className="legacy-members-cell"><div className="member-cell"><div className="member-cell__body"><div className="member-cell__name" title={name}>{name}</div>{member.display_name && member.email ? <div className="member-cell__email" title={member.email}>{member.email}</div> : null}</div></div></td><td className="legacy-members-cell"><RoleSelect t={t} roleLabel={roleLabel} member={member} name={name} disabled={busy || locked} onChange={changeRole} /></td><td className="legacy-members-cell ui-tabular">{formatJoinedDate(member.joined_at, locale)}</td><TableActionsCell className="legacy-members-cell"><RowActionsMenu label={t("more_actions_for", { name })} pending={busy} actions={[{ id: "remove", label: t("remove"), danger: true, disabled: busy || locked, disabledReason: !isSpaceAdmin ? t("remove_space_admin_only") : locked ? t("remove_last_admin_reason") : undefined, onSelect: () => setRemoveTarget(member.user_id) }]} /></TableActionsCell></TableRow>;
        })}</tbody></Table>}
      </section>
    </> : null}
    {demotion ? <ConfirmDialog
      title={t("demote_title", { name: demotion.name, role: roleLabel(demotion.to) })}
      description={<div className="ui-members-demote-desc">
        <p>{t(spaceDemotionDescriptionKey(demotion.from, demotion.to), { name: demotion.name, from: roleLabel(demotion.from), to: roleLabel(demotion.to) })}</p>
        {demotion.self ? <p>{t("demote_self_note")}</p> : null}
      </div>}
      confirmLabel={t("demote_confirm")}
      cancelLabel={t("cancel")}
      tone="primary"
      busy={pending === "role"}
      onCancel={() => setDemotion(null)}
      onConfirm={() => void confirmDemotion()}
    >{errorBlock}</ConfirmDialog> : null}
    {removeTarget ? <ConfirmDialog title={t("confirm_remove_title")} description={t("confirm_remove_desc", { userId: removeMemberRecord ? memberName(removeMemberRecord) : removeTarget })} confirmLabel={t("remove")} cancelLabel={t("cancel")} busy={busy} onCancel={() => setRemoveTarget(null)} onConfirm={() => void removeMember()}>{errorBlock}</ConfirmDialog> : null}
  </div>;
}

/** The row's role select: shows the saved role until a change is saved, so a cancelled demotion leaves it as it was. */
function RoleSelect({ t, roleLabel, member, name, disabled, onChange }: { t: Translator; roleLabel: RoleLabel; member: Member; name: string; disabled: boolean; onChange: (member: Member, role: Role) => void }) {
  return <select aria-label={t("role_for", { userId: name })} value={member.role} disabled={disabled} onChange={(event) => onChange(member, event.target.value as Role)} className="ui-input legacy-input-members"><RoleOptions roleLabel={roleLabel} /></select>;
}
function RoleOptions({ roleLabel }: { roleLabel: RoleLabel }) { return <>{SPACE_ROLES.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}</>; }
function formatJoinedDate(value: string, locale: string) { return formatDate(value, locale) || "—"; }
