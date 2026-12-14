"use client";

import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { directoryError } from "@/components/admin/access/departments";
import { RuleGroupDialog, RuleSummary } from "@/components/admin/access/local-directory-dialogs";
import { Tab, Tabs, TabList, TabPanel } from "@/components/ui/tabs";
import { KnowledgeGrantReport } from "@/components/admin/access/knowledge-grant-report";
import { GrantTarget, teamMemberOptions, RESOURCE_KINDS, ResourceGrantForm, permissionsForResource } from "@/components/admin/access/resource-grant-form";
import { DirectoryProvisioning } from "@/edition/directory-provisioning";
import { AdminShell } from "@/components/admin-shell";
import { ErrorDiagnosticsInline, type ShownError, shownError } from "@/components/error-notice";
import { AdminRouteState } from "@/components/shell/AdminRouteState";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "@/components/ui/directory-picker";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { AccessWhoCanHelpWhenEnabled } from "@/components/access/access-request-panel";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import {
  adminAccessErrorKey,
  type AccessGroup,
  type AccessGroupMember,
  type PermissionExplainResult,
  type ResourceGrant,
  addGroupMember,
  createAccessGroup,
  deleteRuleGroup,
  explainPermission,
  fetchAccessGroups,
  fetchGroupMembers,
  fetchResourceGrants,
  removeGroupMember,
  revokeResourceGrant,
} from "@/lib/admin-access-api";
import { fetchAdminMembers } from "@/lib/admin-members-api";
import { fetchTeamSpaces, fetchTeamSpacesPage } from "@/lib/admin-spaces-api";
import { useAuthRedirect } from "@/lib/auth/use-auth-redirect";
import { keepFocusAfterRemoval } from "@/lib/focus-after-removal";

// Match backend SHAREABLE_KINDS: revoking a team-wide allow grant on these resources uses set_audience(custom),
// revoking all team-wide allow grants on the resource together (routes/access_control.py revoke_resource_grant).
const TEAM_AUDIENCE_KINDS = new Set(["team_subagent", "team_skill", "report"]);

type GrantConfirmTarget = {
  id: string;
  principal: string;
  resource: string;
  permission: string;
  /** allow: recipient loses permission; deny: prohibition lifted, other grants may restore access; team_audience: revoke all team-wide grants together. */
  kind: "allow" | "deny" | "team_audience";
};

function grantConfirmTarget(g: ResourceGrant, view: GrantView): GrantConfirmTarget {
  const kind = g.effect === "deny"
    ? "deny"
    : g.principal_type === "team" && TEAM_AUDIENCE_KINDS.has(g.resource_kind)
      ? "team_audience"
      : "allow";
  return {
    id: g.id,
    principal: view.principal,
    resource: view.resource,
    permission: view.permission,
    kind,
  };
}

const REVOKE_BODY_KEY: Record<GrantConfirmTarget["kind"], string> = {
  allow: "revoke_grant_confirm_body",
  deny: "revoke_deny_confirm_body",
  team_audience: "revoke_team_grant_confirm_body",
};

function shortId(id: string | null | undefined): string {
  if (!id) return "-";
  return id.length > 22 ? `${id.slice(0, 10)}...${id.slice(-6)}` : id;
}

type TFn = (key: string, values?: Record<string, string | number>) => string;
type AccessT = TFn & { has: (key: string) => boolean };
type SpacePick = DirectoryPrincipalOf<"space">;

/** Names the page can show for grant subjects; anything missing falls back to the short ID. */
interface NameBook {
  spaces: ReadonlyMap<string, string>;
  members: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
  teamId: string | undefined;
  teamName: string | null | undefined;
}

/** A grant as people read it: names first, then the translated kind and the short ID as the secondary line. */
interface GrantView {
  kind: string;
  type: string;
  resource: string;
  resourceSub: string;
  principal: string;
  principalSub: string;
  permission: string;
}

function translatedOr(t: AccessT, key: string, raw: string): string {
  return t.has(key) ? t(key) : raw;
}

/** `org` is the legacy spelling of `team` on stored grants; its principal_id is the team id. */
function grantPrincipalType(g: ResourceGrant): string {
  return g.principal_type === "org" ? "team" : g.principal_type;
}

function grantPrincipalName(g: ResourceGrant, book: NameBook, t: AccessT): string | null {
  switch (grantPrincipalType(g)) {
    case "user":
      return book.members.get(g.principal_id) ?? null;
    case "group":
      return book.groups.get(g.principal_id) ?? null;
    case "workspace":
      return book.spaces.get(g.principal_id) ?? null;
    case "team":
      return g.principal_id === book.teamId ? book.teamName || t("grant.current_team") : null;
    default:
      return null;
  }
}

function grantResourceName(g: ResourceGrant, book: NameBook, t: AccessT): string | null {
  if (g.resource_kind === "kb_scope") {
    const separator = g.resource_id.indexOf(":");
    const scope = separator > 0 ? g.resource_id.slice(0, separator) : "";
    const scopeId = separator > 0 ? g.resource_id.slice(separator + 1) : "";
    if (scope === "team") return t("grant.team_knowledge");
    const space = scope === "workspace" || scope === "space" ? book.spaces.get(scopeId) : undefined;
    return space ? t("grant_target_space_kb", { space }) : null;
  }
  if (g.resource_kind === "builtin_capability" && t.has(`grant.builtin.${g.resource_id}`)) {
    return t(`grant.builtin.${g.resource_id}`);
  }
  return null;
}

function grantView(g: ResourceGrant, book: NameBook, t: AccessT): GrantView {
  const kind = translatedOr(t, `grant.resource.${g.resource_kind}`, g.resource_kind);
  const principalType = grantPrincipalType(g);
  const type = translatedOr(t, `grant.principal.${principalType}`, principalType);
  const resourceName = grantResourceName(g, book, t);
  const principalName = grantPrincipalName(g, book, t);
  return {
    kind,
    type,
    resource: resourceName ?? shortId(g.resource_id),
    resourceSub: resourceName ? `${kind} · ${shortId(g.resource_id)}` : kind,
    principal: principalName ?? shortId(g.principal_id),
    principalSub: principalName ? `${type} · ${shortId(g.principal_id)}` : type,
    permission: translatedOr(t, `grant.permission.${g.permission}`, g.permission),
  };
}

/** Self-explain answers only "allowed" or "denied"; the decision label already says that. */
const EXPLAIN_REASONS_WITHOUT_DETAIL = new Set(["allowed", "denied"]);

function resourcePlaceholder(kind: string, t: TFn): string {
  if (kind === "kb_scope") return t("ph_kb_scope");
  if (kind === "kb_file") return t("ph_kb_file");
  if (kind === "builtin_capability") return t("ph_builtin");
  if (kind === "team_tool_op") return t("ph_team_tool_op");
  return t("ph_resource_id");
}

function AccessTask({ enabled, value, children }: { enabled: boolean; value: string; children: ReactNode }) {
  return enabled ? <TabPanel value={value} keepMounted>{children}</TabPanel> : <>{children}</>;
}

export default function AdminAccessPage() {
  const t = useTranslations("admin.access");
  const directoryText = useTranslations("localDirectory");
  const [task, setTask] = useState("groups");
  const idBase = useId();
  const [ruleDialog, setRuleDialog] = useState<{ teamId: string; group?: AccessGroup } | null>(null);
  const [memberLabel, setMemberLabel] = useState("");
  // Localize reasons from status and known backend detail; status/error codes and request ID go only into diagnostics.
  const showFailure = (err: unknown) => setError(shownError(t(adminAccessErrorKey(err)), err));
  // Mobile width (< 640) turns both tables into list rows (decision 12).
  const listLayout = useListRowsLayout();
  const [pendingRuleDelete, setPendingRuleDelete] = useState<AccessGroup | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<{ userId: string; name: string } | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<GrantConfirmTarget | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  // Success removes the row; return focus to its section heading, not the outermost page.
  const membersHeadingRef = useRef<HTMLHeadingElement>(null);
  const grantsHeadingRef = useRef<HTMLHeadingElement>(null);
  const runConfirmed = async (
    action: () => Promise<unknown>,
    close: () => void,
    focusAfter: () => HTMLElement | null,
    onFailure: (error: unknown) => void = showFailure,
  ) => {
    if (confirmBusy) return;
    setConfirmBusy(true);
    setError(null);
    try {
      await action();
      keepFocusAfterRemoval(focusAfter);
      reload();
    } catch (err) {
      onFailure(err);
    } finally {
      setConfirmBusy(false);
      close();
    }
  };
  const auth = useAuthRedirect({ requireTeamAdmin: true });
  const teamId = auth.me?.team_id;
  const departmentsEnabled = auth.me?.capabilities?.local_departments === true;
  const localDirectory = auth.me?.capabilities?.local_directory === true;

  const [groups, setGroups] = useState<AccessGroup[]>([]);
  const [grants, setGrants] = useState<ResourceGrant[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [members, setMembers] = useState<AccessGroupMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ShownError | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [groupForm, setGroupForm] = useState({
    name: "",
    description: "",
  });
  const [groupSpace, setGroupSpace] = useState<SpacePick | null>(null);
  const [explainSpace, setExplainSpace] = useState<SpacePick | null>(null);
  const [explainSpaceMissing, setExplainSpaceMissing] = useState(false);
  const explainSpaceInput = useRef<HTMLInputElement>(null);
  const archivedSpaces = useRef(new Set<string>());
  const [spaceNames, setSpaceNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [memberNames, setMemberNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [memberForm, setMemberForm] = useState({ user_id: "", role: "member" });
  const [explainForm, setExplainForm] = useState({
    resource_kind: "kb_scope",
    resource_id: "",
    permission: "read",
  });
  const [explainResult, setExplainResult] = useState<PermissionExplainResult | null>(null);
  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? groups[0] ?? null,
    [groups, selectedGroupId],
  );

  const reload = useCallback(() => setRefreshTick((t) => t + 1), []);
  const nameBook: NameBook = useMemo(() => ({
    spaces: spaceNames,
    members: memberNames,
    groups: new Map(groups.map((g) => [g.id, g.name])),
    teamId: auth.me?.team_id,
    teamName: auth.me?.team_name,
  }), [spaceNames, memberNames, groups, auth.me?.team_id, auth.me?.team_name]);
  const searchSpaces = useCallback(async (
    term: string, cursor: Parameters<DirectoryLoad<"space">>[1], status: "all" | "active",
  ) => {
    const page = await fetchTeamSpacesPage({
      status,
      q: term,
      pageSize: 50,
      cursor: typeof cursor === "string" ? cursor : null,
    });
    for (const space of page.items) {
      if (space.status === "archived") archivedSpaces.current.add(space.workspace_id);
    }
    return {
      items: page.items.map((space) => ({ type: "space" as const, id: space.workspace_id, name: space.name })),
      nextCursor: page.next_cursor,
    };
  }, []);
  const loadActiveSpaces: DirectoryLoad<"space"> = useCallback((term, cursor) => searchSpaces(term, cursor, "active"), [searchSpaces]);
  const loadSpaces: DirectoryLoad<"space"> = useCallback((term, cursor) => searchSpaces(term, cursor, "all"), [searchSpaces]);

  useEffect(() => {
    if (auth.status !== "authed") return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([fetchAccessGroups(), fetchResourceGrants()])
      .then(([groupResp, grantResp]) => {
        if (cancelled) return;
        setGroups(groupResp.items);
        setGrants(grantResp.items);
        setSelectedGroupId((prev) => prev || groupResp.items[0]?.id || "");
      })
      .catch((e: unknown) => {
        if (!cancelled) showFailure(e);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [auth.status, refreshTick]);

  // Names for the grant list and group scopes. Best effort: anything not found keeps its short ID.
  useEffect(() => {
    if (auth.status !== "authed") return;
    let cancelled = false;
    fetchTeamSpaces({ status: "all" })
      .then((rows) => {
        if (!cancelled) setSpaceNames(new Map(rows.map((space) => [space.workspace_id, space.name])));
      })
      .catch(() => undefined);
    fetchAdminMembers({ page: 1, size: 100 })
      .then((resp) => {
        if (!cancelled) setMemberNames(new Map(resp.items.map((m) => [m.user_id, m.display_name || m.email])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [auth.status, refreshTick]);

  useEffect(() => {
    const groupId = selectedGroup?.id;
    if (!groupId) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    fetchGroupMembers(groupId)
      .then((resp) => {
        if (!cancelled) setMembers(resp.items);
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedGroup?.id, refreshTick]);

  async function onCreateGroup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createAccessGroup({
        name: groupForm.name.trim(),
        description: groupForm.description.trim(),
        workspace_id: groupSpace?.id ?? null,
      });
      setGroupForm({ name: "", description: "" });
      setGroupSpace(null);
      reload();
    } catch (err) {
      showFailure(err);
    }
  }

  async function onAddMember(e: FormEvent) {
    e.preventDefault();
    if (!selectedGroup) return;
    setError(null);
    try {
      await addGroupMember(selectedGroup.id, {
        user_id: memberForm.user_id.trim(),
        role: memberForm.role,
      });
      setMemberForm({ user_id: "", role: "member" });
      reload();
    } catch (err) {
      showFailure(err);
    }
  }

  async function onExplain(e: FormEvent) {
    e.preventDefault();
    if (!explainSpace) {
      setExplainSpaceMissing(true);
      explainSpaceInput.current?.focus();
      return;
    }
    setError(null);
    try {
      const result = await explainPermission({
        ...explainForm,
        workspace_id: explainSpace.id,
        resource_id: explainForm.resource_id.trim(),
      });
      setExplainResult(result);
    } catch (err) {
      showFailure(err);
    }
  }

  if (auth.status === "loading" || auth.status === "redirecting") {
    return (
      <AdminShell current="access" mobileTitle={t("title")}>
        <AdminRouteState title={t("title")}>{t("loading")}</AdminRouteState>
      </AdminShell>
    );
  }

  if (auth.status !== "authed") {
    return (
      <AdminShell current="access" mobileTitle={t("title")}>
        <AdminRouteState title={t("title")} tone="forbidden" aside={<AccessWhoCanHelpWhenEnabled scope="team" />}>
          {t("not_admin")}
        </AdminRouteState>
      </AdminShell>
    );
  }

  return (
    <AdminShell current="access" mobileTitle={t("title")}>
      <div className="admin-config-page access-page">
        <SettingsPageHeader
          title={t("title")}
          description={t("subtitle")}
          secondary={<Button onClick={reload}>{t("refresh")}</Button>}
        />

        {error ? (
          <Banner tone="error" actions={<ErrorDiagnosticsInline error={error.error} surface="settings" />}>
            {error.message}
          </Banner>
        ) : null}
        {loading ? (
          <LoadingSkeleton rows={3} label={t("loading")} />
        ) : null}

        <Tabs value={task} onValueChange={setTask}>
          {localDirectory && <TabList appearance="underline" aria-label={t("title")}>
            <Tab value="groups">{directoryText("groups")}</Tab>
            <Tab value="grants">{t("resource_grants")}</Tab>
            <Tab value="explain">{t("explain")}</Tab>
          </TabList>}
        <AccessTask enabled={localDirectory} value="groups">
        <section className="access-grid">
          <div className="access-panel">
            <div className="access-panel-head">
              <h2>{t("groups")}</h2>
              {localDirectory && teamId ? (
                <Button onClick={() => setRuleDialog({ teamId })}>
                  {directoryText("createRule")}
                </Button>
              ) : <span>{groups.length}</span>}
            </div>
            <form className="access-form access-group-form" onSubmit={onCreateGroup}>
              <Field id={`${idBase}-group-name`} label={t("name")} required>
                <Input
                  required
                  value={groupForm.name}
                  onValueChange={(name) => setGroupForm((f) => ({ ...f, name }))}
                />
              </Field>
              <Field id={`${idBase}-group-description`} label={t("description")}>
                <Input
                  value={groupForm.description}
                  onValueChange={(description) => setGroupForm((f) => ({ ...f, description }))}
                />
              </Field>
              <Field
                id={`${idBase}-group-space`}
                label={t("space_label")}
                hint={t("group_space_hint")}
                className="access-group-form__wide"
              >
                <DirectoryPicker<"space">
                  label={t("space_label")}
                  labelledBy={`${idBase}-group-space-label`}
                  placeholder={t("space_placeholder")}
                  kinds={["space"]}
                  load={loadActiveSpaces}
                  emptyText={() => t("space_no_results")}
                  selected={groupSpace}
                  onPick={setGroupSpace}
                  onDeselect={() => setGroupSpace(null)}
                />
              </Field>
              <div className="access-group-form__actions">
                <Button type="submit" variant="primary">{t("create")}</Button>
              </div>
            </form>
            <div className="access-list">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={selectedGroup?.id === g.id ? "selected" : ""}
                  onClick={() => setSelectedGroupId(g.id)}
                >
                  <strong>{g.name}</strong>
                  {g.membership_rule && <span>{directoryText("ruleGroup")}</span>}
                  <span>
                    {g.workspace_id ? spaceNames.get(g.workspace_id) ?? shortId(g.workspace_id) : t("group_scope_team")}
                    {" · "}
                    {t("users_suffix", { count: g.member_count })}
                  </span>
                </button>
              ))}
              {groups.length === 0 ? <EmptyState layout="inline" announce="off" title={t("no_groups")} /> : null}
            </div>
          </div>

          <div className="access-panel">
            <div className="access-panel-head">
              <h2 ref={membersHeadingRef} tabIndex={-1}>{t("members")}</h2>
              <span>{selectedGroup ? selectedGroup.name : "-"}</span>
            </div>
            {selectedGroup?.membership_rule ? <div>
              <RuleSummary key={selectedGroup.id} rule={selectedGroup.membership_rule} teamId={selectedGroup.team_id} departmentsEnabled={departmentsEnabled} />
              {localDirectory && teamId && (departmentsEnabled || !selectedGroup.membership_rule.department_id) && (
                <>
                  <Button onClick={() => setRuleDialog({ teamId, group: selectedGroup })}>
                    {directoryText("editRule")}
                  </Button>
                  {!selectedGroup.directory_managed && !selectedGroup.workspace_id && selectedGroup.team_id === teamId && (
                    <Button variant="secondary" onClick={() => setPendingRuleDelete(selectedGroup)}>
                      {directoryText("deleteRule")}
                    </Button>
                  )}
                </>
              )}
            </div> : selectedGroup?.directory_managed ? <p>{t("directory_managed")}</p> : <form className="access-form" onSubmit={onAddMember}>
              {localDirectory ? <GrantTarget
                label={directoryText("member")}
                searchLabel={directoryText("findMember")}
                load={teamMemberOptions}
                value={memberForm.user_id ? { id: memberForm.user_id, label: memberLabel || memberForm.user_id } : null}
                onChange={option => {
                  setMemberForm(f => ({ ...f, user_id: option?.id ?? "" }));
                  setMemberLabel(option?.label ?? "");
                }}
              /> :
              <Field id={`${idBase}-member-user`} label={t("user_id")} required>
                <Input
                  required
                  mono
                  value={memberForm.user_id}
                  onValueChange={(user_id) => setMemberForm((f) => ({ ...f, user_id }))}
                />
              </Field>}
              <Field id={`${idBase}-member-role`} label={t("role")}>
                <Select
                  value={memberForm.role}
                  onValueChange={(role) => setMemberForm((f) => ({ ...f, role }))}
                  options={[
                    { value: "member", label: t("role_member") },
                    { value: "manager", label: t("role_manager") },
                  ]}
                />
              </Field>
              <Button type="submit" variant="primary" disabled={!selectedGroup || !memberForm.user_id.trim()}>{t("add")}</Button>
            </form>}
            <div className="access-table-wrap ui-table-frame">
              {listLayout ? (
                <ListRows label={t("members")} className="access-list-rows">
                  {members.map((m) => (
                    <ListRow
                      key={m.user_id}
                      title={m.email || shortId(m.user_id)}
                      subtitle={m.display_name || m.user_id}
                      status={<span className="access-role-badge">{t(m.role === "manager" ? "role_manager" : "role_member")}</span>}
                      actions={!selectedGroup?.directory_managed && !selectedGroup?.membership_rule &&
                        <RowActionsMenu
                          label={t("more_actions_for", { name: m.email || shortId(m.user_id) })}
                          actions={[{
                            id: "remove",
                            label: t("remove"),
                            danger: true,
                            onSelect: () => setPendingRemoval({ userId: m.user_id, name: m.email || shortId(m.user_id) }),
                          }]}
                        />
                      }
                    />
                  ))}
                </ListRows>
              ) : (
              <Table frame={false} className="access-table access-table--members" label={t("members")}>
                <thead>
                  <tr>
                    <th>{t("col_user")}</th>
                    <th>{t("col_role")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <TableRow key={m.user_id}>
                      <td>
                        <strong>{m.email || shortId(m.user_id)}</strong>
                        <span>{m.display_name || m.user_id}</span>
                      </td>
                      <td>{t(m.role === "manager" ? "role_manager" : "role_member")}</td>
                      <TableActionsCell>
                        {!selectedGroup?.directory_managed && !selectedGroup?.membership_rule && <RowActionsMenu
                          label={t("more_actions_for", { name: m.email || shortId(m.user_id) })}
                          actions={[{
                            id: "remove",
                            label: t("remove"),
                            danger: true,
                            onSelect: () => setPendingRemoval({ userId: m.user_id, name: m.email || shortId(m.user_id) }),
                          }]}
                        />}
                      </TableActionsCell>
                    </TableRow>
                  ))}
                </tbody>
              </Table>
              )}
              {members.length === 0 ? <EmptyState layout="inline" announce="off" title={t("no_members")} /> : null}
            </div>
          </div>
        </section>

        {auth.me && <DirectoryProvisioning key={auth.me.team_id} teamId={auth.me.team_id} onPublished={reload} />}

        </AccessTask>
        <AccessTask enabled={localDirectory} value="grants">
        <section className="access-panel access-wide">
          <div className="access-panel-head">
            <h2 ref={grantsHeadingRef} tabIndex={-1}>{t("resource_grants")}</h2>
            <span>{grants.length}</span>
          </div>
          {auth.me ? <ResourceGrantForm key={`${auth.me.team_id}:${auth.me.id}`} me={auth.me} groups={groups}
            onStart={() => setError(null)} onSaved={reload} onError={showFailure} /> : null}
          <div className="access-table-wrap ui-table-frame">
            {listLayout ? (
              <ListRows label={t("resource_grants")} className="access-list-rows">
                {grants.map((g) => {
                  const view = grantView(g, nameBook, t);
                  return (
                  <ListRow
                    key={g.id}
                    title={`${view.kind} · ${view.resource}`}
                    subtitle={`${view.type} · ${view.principal}`}
                    meta={view.permission}
                    status={
                      <span className={g.effect === "deny" ? "pill deny" : "pill allow"}>
                        {t(g.effect === "deny" ? "effect_deny" : "effect_allow")}
                      </span>
                    }
                    actions={
                      <RowActionsMenu
                        label={t("more_actions_for", { name: `${view.resource} · ${view.principal}` })}
                        actions={[{
                          id: "revoke",
                          label: t("revoke"),
                          danger: true,
                          onSelect: () => setPendingRevoke(grantConfirmTarget(g, view)),
                        }]}
                      />
                    }
                  />
                  );
                })}
              </ListRows>
            ) : (
            <Table frame={false} className="access-table" label={t("resource_grants")}>
              <thead>
                <tr>
                  <th>{t("col_resource")}</th>
                  <th>{t("col_principal")}</th>
                  <th>{t("col_permission")}</th>
                  <th>{t("col_effect")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {grants.map((g) => {
                  const view = grantView(g, nameBook, t);
                  return (
                  <TableRow key={g.id}>
                    <td>
                      <strong>{view.resource}</strong>
                      <span>{view.resourceSub}</span>
                    </td>
                    <td>
                      <strong>{view.principal}</strong>
                      <span>{view.principalSub}</span>
                    </td>
                    <td>{view.permission}</td>
                    <td>
                      <span className={g.effect === "deny" ? "pill deny" : "pill allow"}>
                        {t(g.effect === "deny" ? "effect_deny" : "effect_allow")}
                      </span>
                    </td>
                    <TableActionsCell>
                      <RowActionsMenu
                        label={t("more_actions_for", { name: `${view.resource} · ${view.principal}` })}
                        actions={[{
                          id: "revoke",
                          label: t("revoke"),
                          danger: true,
                          onSelect: () => setPendingRevoke(grantConfirmTarget(g, view)),
                        }]}
                      />
                    </TableActionsCell>
                  </TableRow>
                  );
                })}
              </tbody>
            </Table>
            )}
          </div>
        </section>

        <KnowledgeGrantReport refreshKey={refreshTick} />

        </AccessTask>
        <AccessTask enabled={localDirectory} value="explain">
        <section className="access-panel access-wide">
          <div className="access-panel-head">
            <h2>{t("explain")}</h2>
            <span>{explainResult ? t(explainResult.allowed ? "allowed" : "denied") : t("idle")}</span>
          </div>
          <form className="grant-form explain-form" onSubmit={onExplain}>
            <Field
              id={`${idBase}-explain-space`}
              label={t("space_label")}
              error={explainSpaceMissing && !explainSpace ? t("space_required") : undefined}
              required
            >
              <DirectoryPicker<"space">
                label={t("space_label")}
                labelledBy={`${idBase}-explain-space-label`}
                placeholder={t("space_placeholder")}
                kinds={["space"]}
                load={loadSpaces}
                renderMeta={(space) => (archivedSpaces.current.has(space.id) ? t("space_archived") : null)}
                emptyText={() => t("space_no_results")}
                selected={explainSpace}
                onPick={(space) => {
                  setExplainSpace(space);
                  setExplainSpaceMissing(false);
                }}
                onDeselect={() => setExplainSpace(null)}
                inputRef={explainSpaceInput}
              />
            </Field>
            <Field id={`${idBase}-explain-kind`} label={t("grant.resource_kind")}>
              <Select
                value={explainForm.resource_kind}
                onValueChange={(resourceKind) => {
                  setExplainForm((f) => ({
                    ...f,
                    resource_kind: resourceKind,
                    permission: f.permission === "invoke" && !permissionsForResource(resourceKind).includes("invoke") ? "use" : f.permission,
                  }));
                }}
                options={RESOURCE_KINDS.map((k) => ({ value: k, label: t(`grant.resource.${k}`) }))}
              />
            </Field>
            <Field id={`${idBase}-explain-resource`} label={t("grant.resource_label")} required>
              <Input
                required
                mono
                placeholder="resource_id"
                title={resourcePlaceholder(explainForm.resource_kind, t)}
                list={explainForm.resource_kind === "builtin_capability" ? "builtin-capability-options" : undefined}
                value={explainForm.resource_id}
                onValueChange={(resource_id) => setExplainForm((f) => ({ ...f, resource_id }))}
              />
            </Field>
            <Field
              id={`${idBase}-explain-permission`}
              label={t("grant.permission_label")}
              hint={t(`grant.permission_hint_${explainForm.permission}`)}
            >
              <Select
                value={explainForm.permission}
                onValueChange={(permission) => setExplainForm((f) => ({ ...f, permission }))}
                options={permissionsForResource(explainForm.resource_kind).map((k) => ({ value: k, label: t(`grant.permission.${k}`) }))}
              />
            </Field>
            <Button type="submit" variant="primary">{t("explain")}</Button>
          </form>
          {explainResult ? (
            <div className="explain-result">
              <span className={explainResult.allowed ? "status-ok" : "status-stop"}>
                {explainResult.allowed ? t("allowed") : t("denied")}
              </span>
              {t.has(`explain_reason_${explainResult.reason}`) ? (
                <span>{t(`explain_reason_${explainResult.reason}`)}</span>
              ) : EXPLAIN_REASONS_WITHOUT_DETAIL.has(explainResult.reason) ? null : (
                <code>{explainResult.reason}</code>
              )}
              {explainResult.shadow ? <span className="pill shadow">{t("shadow_badge")}</span> : null}
              <span>{t("role_meta", { role: explainResult.access_context.workspace_role || "-" })}</span>
              <span>{t("groups_meta", { count: (explainResult.access_context.group_ids || []).length })}</span>
              <span>{t("epoch_meta", { epoch: explainResult.access_context.policy_epoch ?? 0 })}</span>
            </div>
          ) : null}
        </section>
        </AccessTask>
        </Tabs>
      </div>

      {ruleDialog && localDirectory && ruleDialog.teamId === teamId && (
        <RuleGroupDialog
          departmentsEnabled={departmentsEnabled}
          teamId={ruleDialog.teamId}
          group={ruleDialog.group}
          onClose={() => {
            setRuleDialog(null);
            if (ruleDialog.group) reload();
          }}
          onSaved={id => {
            setSelectedGroupId(id);
            setRuleDialog(null);
            reload();
          }}
        />
      )}
      {pendingRuleDelete?.membership_rule && localDirectory && teamId && pendingRuleDelete.team_id === teamId ? (
        <ConfirmDialog
          role="alertdialog"
          title={directoryText("deleteFor", { name: pendingRuleDelete.name })}
          description={directoryText("deleteHint", { count: pendingRuleDelete.member_count })}
          confirmLabel={directoryText("deleteRule")}
          busy={confirmBusy}
          closeOnBackdrop={false}
          onCancel={() => setPendingRuleDelete(null)}
          onConfirm={() =>
            void runConfirmed(
              async () => {
                if (!pendingRuleDelete.membership_rule) return;
                await deleteRuleGroup(teamId, pendingRuleDelete.id, pendingRuleDelete.membership_rule.revision);
                setSelectedGroupId("");
                setGroups((current) => current.filter((group) => group.id !== pendingRuleDelete.id));
                setMembers([]);
                setGrants((current) =>
                  current.filter((grant) => grant.principal_type !== "group" || grant.principal_id !== pendingRuleDelete.id),
                );
              },
              () => setPendingRuleDelete(null),
              () => membersHeadingRef.current,
              (err) => setError(shownError(directoryText(directoryError(err, "deleteFailed")), err)),
            )
          }
        />
      ) : null}
      {pendingRemoval && selectedGroup ? (
        <ConfirmDialog
          title={t("remove_member_confirm_title", { name: pendingRemoval.name })}
          description={t("remove_member_confirm_body")}
          confirmLabel={t("remove")}
          cancelLabel={t("cancel")}
          busy={confirmBusy}
          onCancel={() => setPendingRemoval(null)}
          onConfirm={() =>
            void runConfirmed(
              () => removeGroupMember(selectedGroup.id, pendingRemoval.userId),
              () => setPendingRemoval(null),
              () => membersHeadingRef.current,
            )
          }
        />
      ) : null}
      {pendingRevoke ? (
        <ConfirmDialog
          title={t("revoke_grant_confirm_title")}
          description={t(REVOKE_BODY_KEY[pendingRevoke.kind], {
            principal: pendingRevoke.principal,
            resource: pendingRevoke.resource,
            permission: pendingRevoke.permission,
          })}
          confirmLabel={t("revoke")}
          cancelLabel={t("cancel")}
          busy={confirmBusy}
          onCancel={() => setPendingRevoke(null)}
          onConfirm={() =>
            void runConfirmed(
              () => revokeResourceGrant(pendingRevoke.id),
              () => setPendingRevoke(null),
              () => grantsHeadingRef.current,
            )
          }
        />
      ) : null}

      <style jsx>{`
        .access-page {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          color: var(--c-ink);
        }
        .access-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: 14px;
          margin-bottom: 14px;
        }
        .access-panel {
          border: 1px solid var(--c-line);
          border-radius: 8px;
          background: var(--c-surface);
          padding: 14px;
          min-width: 0;
        }
        .access-wide {
          margin-bottom: 14px;
        }
        .access-panel-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          margin-bottom: 12px;
        }
        .access-panel-head h2 {
          margin: 0;
          font-size: 0.9375rem;
          font-weight: 620;
          letter-spacing: 0;
        }
        .access-panel-head span {
          color: var(--c-ink-3);
          font-size: 0.75rem;
        }
        .access-form,
        .grant-form {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 8px;
          align-items: end;
          margin-bottom: 12px;
        }
        /* Create group: name and description side by side, the Space picker with its hint on its own row, then Create
           on the right. Top alignment keeps every label on one line whatever hint a field carries. */
        .access-group-form {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          align-items: start;
          gap: var(--space-3) var(--space-2);
        }
        .access-group-form > :global(.access-group-form__wide),
        .access-group-form__actions {
          grid-column: 1 / -1;
        }
        .access-group-form__actions {
          display: flex;
          justify-content: flex-end;
        }
        .grant-form {
          grid-template-columns: 140px minmax(160px, 1fr) 130px minmax(160px, 1fr) 110px 90px minmax(120px, 1fr) auto;
        }
        .explain-form {
          grid-template-columns: minmax(140px, 1fr) 140px minmax(160px, 1fr) 110px auto;
        }
        .access-list {
          display: grid;
          gap: 6px;
          max-height: 280px;
          overflow: auto;
        }
        .access-list button {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          width: 100%;
          text-align: left;
          border: 1px solid var(--c-line);
          border-radius: 6px;
          padding: 8px 10px;
          background: transparent;
          color: var(--c-ink);
          cursor: pointer;
          min-width: 0;
        }
        .access-list button.selected {
          background: var(--c-surface-2);
        }
        .access-list strong,
        .access-list span,
        :global(.access-table) span,
        :global(.access-table) strong {
          overflow-wrap: anywhere;
        }
        .access-list span {
          color: var(--c-ink-3);
          font-size: 0.75rem;
        }
        .access-table-wrap {
          overflow: auto;
          border: 1px solid var(--c-line);
          border-radius: 8px;
        }
        /* The shared Table renders the <table> and TableRow its <tr>, outside this page's style scope. */
        :global(.access-table) {
          width: 100%;
          border-collapse: collapse;
          min-width: 560px;
          font-size: 0.8125rem;
        }
        /* User, role and actions fit the narrow member card; only the grant table needs the scrolling minimum. */
        :global(.access-table.access-table--members) {
          min-width: 0;
        }
        :global(.access-table) th {
          text-align: left;
          color: var(--c-ink-3);
          font-weight: 500;
          padding: 8px 10px;
          border-bottom: 1px solid var(--c-line);
          white-space: nowrap;
        }
        :global(.access-table) td {
          padding: 9px 10px;
          border-bottom: 1px solid var(--c-line);
          vertical-align: top;
        }
        :global(.access-table tr:last-child) td {
          border-bottom: 0;
        }
        :global(.access-table) td > span {
          display: block;
          color: var(--c-ink-3);
          font-size: 0.75rem;
          margin-top: 2px;
        }
        .text-button {
          border: 0;
          background: transparent;
          color: var(--c-accent);
          cursor: pointer;
          font-size: 0.75rem;
          padding: 0;
        }
        .pill {
          display: inline-flex;
          align-items: center;
          height: 22px;
          padding: 0 8px;
          border-radius: 999px;
          font-size: 0.75rem;
          border: 1px solid var(--c-line);
        }
        .pill.allow {
          color: var(--c-pos-ink);
          background: var(--c-pos-soft);
        }
        .pill.deny,
        .status-stop {
          color: var(--c-err-ink);
        }
        .pill.deny {
          background: var(--c-err-soft);
        }
        .pill.shadow {
          color: var(--c-ink-3);
          background: var(--c-surface-2);
        }
        .explain-result {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          align-items: center;
          font-size: 0.8125rem;
          padding-top: 2px;
        }
        .explain-result code {
          border: 1px solid var(--c-line);
          border-radius: 6px;
          padding: 3px 6px;
          background: var(--c-surface-2);
        }
        .status-ok {
          color: var(--c-pos-ink);
          font-weight: 650;
        }
        .access-placeholder {
          padding: 40px;
          text-align: center;
          color: var(--c-ink-3);
        }
        @media (max-width: 900px) {
          .access-grid {
            grid-template-columns: minmax(0, 1fr);
          }
          .access-form,
          .grant-form,
          .explain-form {
            grid-template-columns: minmax(0, 1fr);
          }
          .access-form > *,
          .grant-form > *,
          .explain-form > * {
            min-width: 0;
            max-width: 100%;
          }
        }
      `}</style>
    </AdminShell>
  );
}
