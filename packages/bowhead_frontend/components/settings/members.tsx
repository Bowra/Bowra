"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocale, useTranslations } from "next-intl";

import { fetchMe } from "@/lib/auth-api";
import { spaceMemberErrorKey } from "@/lib/space-member-error";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { apiJson, apiVoid } from "@/lib/api-client";
import { formatDate } from "@/lib/locale";
import { TEAM_SETTINGS_ROLES, teamRoleForUser } from "@/lib/settings-navigation";
import { useAppRouter } from "@/lib/use-app-router";
import { useSpace } from "@/lib/use-space";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "@/components/ui/directory-picker";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import { withHttpFailureReason } from "@/lib/user-facing-error";

type Role = "admin" | "member" | "viewer";
type Member = { user_id: string; role: Role; joined_at: string; email?: string; display_name?: string | null };
type Candidate = { user_id: string; email: string; display_name: string | null };
type CandidatePrincipal = DirectoryPrincipalOf<"user">;
type Translator = ReturnType<typeof useTranslations<"settings.members">>;
/** A role change to a lower role asks first; a change to a higher role applies at once. */
type Demotion = { userId: string; name: string; from: Role; to: Role; self: boolean };

const ROLE_RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2 };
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
  const locale = useLocale();
  // Below 640 use list rows instead of a table.
  const listLayout = useListRowsLayout();
  const router = useAppRouter();
  const workspace = useSpace();
  const [selectedWs, setSelectedWs] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<CandidatePrincipal | null>(null);
  const [role, setRole] = useState<Role>("member");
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

  useEffect(() => {
    if (workspace.loading || workspace.error) return;
    if (selectedWs && workspace.items.some((item) => item.id === selectedWs)) return;
    setSelectedWs(workspace.activeId && workspace.items.some((item) => item.id === workspace.activeId)
      ? workspace.activeId
      : workspace.items[0]?.id ?? "");
  }, [selectedWs, workspace.activeId, workspace.error, workspace.items, workspace.loading]);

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
        readCandidates(selectedWs, true),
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
  }, [ready, readCandidates, selectedWs, t]);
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
    if (busy || nextRole === member.role) return;
    if (ROLE_RANK[nextRole] >= ROLE_RANK[member.role]) {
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
    <SettingsPageHeader title={t("title")} description={t("subtitle")} />
    {message ? <Notice tone="success">{message}</Notice> : null}
    {!removeTarget && !demotion ? errorBlock : null}
    <Field id="settings-members-workspace" label={t("workspace_label")} className="legacy-space-members-workspace-field">
      <select id="settings-members-workspace" value={selectedWs} onChange={(event) => setSelectedWs(event.target.value)} disabled={busy || workspace.loading || !workspace.items.length} className="ui-input legacy-input-members">
        {workspace.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </Field>
    {!workspace.loading && !workspace.error && !selectedWs ? <Notice tone="muted">
      {canManageSpaces ? <Button size="sm" onClick={() => router.push("/team/settings/spaces/")}>{t("open_workspaces")}</Button> : t("workspace_contact_admin")}
    </Notice> : null}
    {ready ? <>
      <section className="ui-section-card legacy-members-section ui-members-group ui-members-add">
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
          <Field id="settings-members-role" label={t("role_label")}><select id="settings-members-role" value={role} onChange={(event) => setRole(event.target.value as Role)} className="ui-input legacy-input-members"><RoleOptions t={t} /></select></Field>
          <Button variant="primary" disabled={!selected} loading={pending === "add"} onClick={() => void addMember()}>{t("add_member")}</Button>
        </div>
        <p className="ui-section-desc legacy-members-subtitle legacy-members-subtitle--last">{t("manage_team_members_hint")}</p>
      </section>
      <section className="ui-section-card legacy-members-section ui-members-group ui-members-list"><h2 className="ui-section-title legacy-members-section-title">{t("active_members_title", { count: members.length })}</h2>
        {listLayout ? (
          // Mobile (< 640): list rows replace table (decision 12); name/email occupy two heading lines, joined date a third, role dropdown at row end, Remove in ⋯.
          <ListRows label={t("active_members_title", { count: members.length })} className="ui-members-rows">
            {members.map((member) => {
              const lastAdmin = member.role === "admin" && members.filter((item) => item.role === "admin").length === 1;
              const locked = member.user_id === meId && lastAdmin;
              const name = memberName(member);
              // Ellipsize long email in the row; retain full node text for screen readers and expose it on hover (same contract as credit list rows).
              return <ListRow key={member.user_id} title={<span title={name}>{name}</span>}
                subtitle={member.display_name && member.email ? <span title={member.email}>{member.email}</span> : undefined}
                meta={<span className="ui-tabular">{t("table.joined")} {formatJoinedDate(member.joined_at, locale)}</span>}
                status={<RoleSelect t={t} member={member} name={name} disabled={busy || locked} onChange={changeRole} />}
                actions={<RowActionsMenu label={t("more_actions_for", { name })} pending={busy} actions={[{ id: "remove", label: t("remove"), danger: true, disabled: busy || locked, disabledReason: locked ? t("remove_last_admin_reason") : undefined, onSelect: () => setRemoveTarget(member.user_id) }]} />} />;
            })}
          </ListRows>
        ) : <Table className="legacy-members-table" label={t("active_members_title", { count: members.length })}><thead><tr><th className="legacy-members-cell">{t("table.member")}</th><th className="legacy-members-cell">{t("table.role")}</th><th className="legacy-members-cell">{t("table.joined")}</th><th className="legacy-members-cell ui-table-actions" /></tr></thead><tbody>{members.map((member) => {
          const lastAdmin = member.role === "admin" && members.filter((item) => item.role === "admin").length === 1;
          const locked = member.user_id === meId && lastAdmin;
          const name = memberName(member);
          // The display name, with the email as a second line (the same identity cell as the team member table).
          return <TableRow key={member.user_id}><td className="legacy-members-cell"><div className="member-cell"><div className="member-cell__body"><div className="member-cell__name" title={name}>{name}</div>{member.display_name && member.email ? <div className="member-cell__email" title={member.email}>{member.email}</div> : null}</div></div></td><td className="legacy-members-cell"><RoleSelect t={t} member={member} name={name} disabled={busy || locked} onChange={changeRole} /></td><td className="legacy-members-cell ui-tabular">{formatJoinedDate(member.joined_at, locale)}</td><TableActionsCell className="legacy-members-cell"><RowActionsMenu label={t("more_actions_for", { name })} pending={busy} actions={[{ id: "remove", label: t("remove"), danger: true, disabled: busy || locked, disabledReason: locked ? t("remove_last_admin_reason") : undefined, onSelect: () => setRemoveTarget(member.user_id) }]} /></TableActionsCell></TableRow>;
        })}</tbody></Table>}
      </section>
    </> : null}
    {demotion ? <ConfirmDialog
      title={t("demote_title", { name: demotion.name, role: roleLabel(t, demotion.to) })}
      description={<div className="ui-members-demote-desc">
        <p>{t(demotionDescriptionKey(demotion.from, demotion.to), { name: demotion.name, from: roleLabel(t, demotion.from), to: roleLabel(t, demotion.to) })}</p>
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
function RoleSelect({ t, member, name, disabled, onChange }: { t: Translator; member: Member; name: string; disabled: boolean; onChange: (member: Member, role: Role) => void }) {
  return <select aria-label={t("role_for", { userId: name })} value={member.role} disabled={disabled} onChange={(event) => onChange(member, event.target.value as Role)} className="ui-input legacy-input-members"><RoleOptions t={t} /></select>;
}
function RoleOptions({ t }: { t: Translator }) { return <><option value="admin">{t("role_admin")}</option><option value="member">{t("role_member")}</option><option value="viewer">{t("role_viewer")}</option></>; }
function roleLabel(t: Translator, role: Role) { return role === "admin" ? t("role_admin") : role === "member" ? t("role_member") : t("role_viewer"); }
function demotionDescriptionKey(from: Role, to: Role) {
  if (from === "admin") return to === "member" ? "demote_desc_admin_member" : "demote_desc_admin_viewer";
  return "demote_desc_member_viewer";
}
function formatJoinedDate(value: string, locale: string) { return formatDate(value, locale) || "—"; }
