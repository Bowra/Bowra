"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";

import { Plus } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { SpaceDetailDrawer } from "@/components/settings/space-detail-drawer";
import { SettingsHeaderSlot } from "@/components/settings/settings-shell";
import {
  SPACE_NAME_MAX_LENGTH as NAME_MAX_LENGTH,
  isStaleSpace as isStale,
  spaceErrorReason,
  spaceFailureMessage as failureMessage,
  type SpaceActionFailure as ActionFailure,
  type SpacesTranslator as Translator,
} from "@/components/settings/team-spaces-errors";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ActiveFilterChips, type ActiveFilter } from "@/components/ui/active-filter-chips";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { Pagination } from "@/components/ui/pagination";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import {
  AdminSpacesError,
  archiveTeamSpace,
  createTeamSpace,
  fetchTeamSpace,
  fetchTeamSpacesPage,
  permanentlyDeleteTeamSpace,
  restoreTeamSpace,
  type TeamSpaceRow,
} from "@/lib/admin-spaces-api";
import {
  fetchAdminMembers,
  type AdminMemberRow,
} from "@/lib/admin-members-api";
import { formatDate } from "@/lib/locale";
import { useSpaceRoleLabel } from "@/lib/space-roles";
import { invalidateSpaces, switchActiveSpace, useSpace } from "@/lib/use-space";
import { toast } from "@/lib/use-toast";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { ErrorDiagnosticsInline, useCopyDiagnosticsToastAction } from "@/components/error-notice";
import { withHttpFailureReason } from "@/lib/user-facing-error";

const PAGE_SIZE_OPTIONS = [20, 50, 100];
type StatusFilter = "active" | "archived" | "all";
/** The open Space drawer: a Space, or a link to one that could not be read (with the reason). */
type DrawerState =
  | { kind: "space"; space: TeamSpaceRow; focusAdd: boolean }
  | { kind: "loading"; id: string }
  | { kind: "error"; id: string; failure: ActionFailure };
/** The query parameter that names the open Space, so a link or Back opens and closes it. */
const SPACE_PARAM = "space";

function writeSpaceParam(id: string | null, mode: "push" | "replace") {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set(SPACE_PARAM, id);
  else url.searchParams.delete(SPACE_PARAM);
  if (url.href === window.location.href) return;
  if (mode === "push") window.history.pushState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
  else window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
}

export function TeamSpacesAdmin() {
  const t = useTranslations("settings.workspaces");
  const locale = useLocale();
  const format = useFormatter();
  const spaceRoleLabel = useSpaceRoleLabel();
  const listLayout = useListRowsLayout();
  const copyDiagnosticsAction = useCopyDiagnosticsToastAction();
  const currentSpace = useSpace();
  const searchParams = useSearchParams();
  const requestedSpaceId = searchParams?.get(SPACE_PARAM) ?? null;
  const [items, setItems] = useState<TeamSpaceRow[]>([]);
  const [status, setStatus] = useState<StatusFilter>("active");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(20);
  const [cursor, setCursor] = useState<string | null>(null);
  const [previousCursors, setPreviousCursors] = useState<Array<string | null>>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<TeamSpaceRow | null>(null);
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const drawerId = drawer ? (drawer.kind === "space" ? drawer.space.workspace_id : drawer.id) : null;
  const drawerIdRef = useRef(drawerId);
  drawerIdRef.current = drawerId;
  // Whether this page pushed the history entry of the open drawer, so closing it goes Back instead of adding one.
  const drawerPushed = useRef(false);
  const [recoveryMembers, setRecoveryMembers] = useState<AdminMemberRow[]>([]);
  const [recoveryAdminId, setRecoveryAdminId] = useState("");
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [restoreFailure, setRestoreFailure] = useState<ActionFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // A failed read replaces the list; a failed change is a notice above it, so the list stays usable.
  const [loadError, setLoadError] = useState<{ message: string; cause: unknown } | null>(null);
  const [actionFailure, setActionFailure] = useState<ActionFailure | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const busyRef = useRef(false);
  const quietRefresh = useRef(false);

  const reload = useCallback(() => {
    quietRefresh.current = false;
    setRefreshTick((value) => value + 1);
  }, []);
  const resetPage = () => {
    setCursor(null);
    setPreviousCursors([]);
    setNextCursor(null);
  };

  // The list follows the search as it is typed (the same 250 ms pause as People).
  useEffect(() => {
    const next = queryInput.trim();
    if (next === query) return;
    const timer = window.setTimeout(() => {
      setQuery(next);
      setCursor(null);
      setPreviousCursors([]);
      setNextCursor(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, queryInput]);

  useEffect(() => {
    let cancelled = false;
    const quietly = quietRefresh.current;
    quietRefresh.current = false;
    if (!quietly) {
      setLoading(true);
      setLoadError(null);
      setItems([]);
      setNextCursor(null);
    }
    void fetchTeamSpacesPage({ status, q: query, pageSize, cursor })
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setNextCursor(result.next_cursor);
        if (result.items.length === 0 && previousCursors.length > 0) {
          setCursor(previousCursors.at(-1) ?? null);
          setPreviousCursors((current) => current.slice(0, -1));
        }
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        // A cursor from before the list changed (or from other filters) is not an error to show: start again at page 1.
        if (cause instanceof AdminSpacesError && (cause.code === "invalid_cursor" || cause.code === "cursor_filter_mismatch") && cursor) {
          setCursor(null);
          setPreviousCursors([]);
          return;
        }
        if (!quietly) setLoadError({ message: withHttpFailureReason(t("load_failed"), cause, { read: true }), cause });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cursor, pageSize, previousCursors.length, query, refreshTick, status, t]);

  const beginBusy = () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    return true;
  };

  const endBusy = () => {
    busyRef.current = false;
    setBusy(false);
  };

  const created = (space: TeamSpaceRow) => {
    setCreateOpen(false);
    if (!currentSpace.activeId) switchActiveSpace(space.workspace_id);
    invalidateSpaces();
    setQueryInput("");
    setQuery("");
    setStatus("active");
    resetPage();
    reload();
    // The new Space opens with the cursor in its add-person search: adding people is the next step.
    openDrawer(space, true);
  };

  // The drawer follows the link: opening a link (or Back/Forward to one) opens its Space; Back past it closes it.
  useEffect(() => {
    if (requestedSpaceId === drawerIdRef.current) return;
    if (!requestedSpaceId) {
      drawerPushed.current = false;
      setDrawer(null);
      return;
    }
    let cancelled = false;
    setDrawer({ kind: "loading", id: requestedSpaceId });
    void fetchTeamSpace(requestedSpaceId)
      .then((space) => {
        if (!cancelled) setDrawer({ kind: "space", space, focusAdd: false });
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setDrawer({ kind: "error", id: requestedSpaceId, failure: { message: failureMessage(t, "drawer_load_failed", caught, {}, { read: true }), cause: caught } });
      });
    return () => {
      cancelled = true;
    };
  }, [requestedSpaceId, t]);

  // A list read refreshes the open Space's row (counts, status) when the page shows it.
  useEffect(() => {
    setDrawer((current) => {
      if (current?.kind !== "space") return current;
      const fresh = items.find((item) => item.workspace_id === current.space.workspace_id);
      return fresh ? { ...current, space: fresh } : current;
    });
  }, [items]);

  const openDrawer = (space: TeamSpaceRow, focusAdd = false) => {
    setDrawer({ kind: "space", space, focusAdd });
    drawerIdRef.current = space.workspace_id;
    drawerPushed.current = true;
    writeSpaceParam(space.workspace_id, "push");
  };
  const closeDrawer = () => {
    setDrawer(null);
    drawerIdRef.current = null;
    if (drawerPushed.current) {
      drawerPushed.current = false;
      window.history.back();
    } else {
      writeSpaceParam(null, "replace");
    }
  };
  // Archive and restore answer with the Space as it is now; an open drawer for it shows that at once.
  const showInDrawer = (space: TeamSpaceRow) => {
    setDrawer((current) => current?.kind === "space" && current.space.workspace_id === space.workspace_id
      ? { ...current, space: { ...current.space, ...space } }
      : current);
  };

  // Undo archive: restore immediately using returned version. Failure shows localized error (Copy Diagnostics) and throws, keeping Undo retryable.
  // Exceptions: space no longer archived (`workspace_not_archived`) or version changed by another user (`stale_workspace_update`);
  // retrying that old version would always fail—refresh list, finish normally (closing Undo Toast), replace it with an accurate explanation.
  const undoArchive = async (archived: TeamSpaceRow) => {
    try {
      await restoreTeamSpace(archived.workspace_id, archived.revision);
    } catch (caught) {
      const code = caught instanceof AdminSpacesError ? caught.code : null;
      if (code === "workspace_not_archived" || code === "stale_workspace_update") {
        invalidateSpaces();
        reload();
        toast({
          kind: code === "workspace_not_archived" ? "info" : "warning",
          text: t(code === "workspace_not_archived" ? "archive_undo_already_restored" : "archive_undo_conflict", {
            name: archived.name,
          }),
        });
        return;
      }
      toast({
        kind: "error",
        text: withHttpFailureReason(t("archive_undo_failed", { name: archived.name }), caught),
        action: copyDiagnosticsAction(caught, "settings"),
      });
      throw caught;
    }
    invalidateSpaces();
    reload();
  };

  const archive = async (target: TeamSpaceRow) => {
    if (!beginBusy()) return;
    setActionFailure(null);
    try {
      const archived = await archiveTeamSpace(target.workspace_id, target.revision);
      showInDrawer(archived);
      invalidateSpaces();
      reload();
      toast({
        kind: "success",
        undo: true,
        text: t("archive_done", { name: target.name }),
        durationMs: 8_000,
        action: {
          label: t("archive_undo"),
          onAction: () => undoArchive({ ...target, ...archived }),
        },
      });
    } catch (caught) {
      setActionFailure({ message: failureMessage(t, "archive_failed", caught, { name: target.name }), cause: caught });
      if (isStale(caught)) reload();
    } finally {
      endBusy();
    }
  };

  const openRestore = async (target: TeamSpaceRow) => {
    setRestoreTarget(target);
    setRestoreFailure(null);
    setRecoveryAdminId("");
    setRecoveryMembers([]);
    if (target.admin_count > 0) return;
    setRecoveryLoading(true);
    try {
      const members = await fetchAdminMembers();
      setRecoveryMembers(members.items);
    } catch (caught) {
      setRestoreFailure({ message: failureMessage(t, "recovery_members_failed", caught), cause: caught });
    } finally {
      setRecoveryLoading(false);
    }
  };

  const restore = async (target: TeamSpaceRow) => {
    if (target.admin_count === 0 && !recoveryAdminId) return;
    if (!beginBusy()) return;
    setRestoreFailure(null);
    try {
      const restored = await restoreTeamSpace(
        target.workspace_id,
        target.revision,
        target.admin_count === 0 ? recoveryAdminId : undefined,
      );
      showInDrawer(restored);
      invalidateSpaces();
      reload();
      setRestoreTarget(null);
    } catch (caught) {
      const failure = { message: failureMessage(t, "restore_failed", caught, { name: target.name }), cause: caught };
      // A choice the server refused (a recovery admin who left the Team) is fixed in the dialog; anything else closes it.
      if (caught instanceof AdminSpacesError && (caught.code === "recovery_admin_not_active" || caught.code === "restore_admin_required")) {
        setRestoreFailure(failure);
      } else {
        setRestoreTarget(null);
        setActionFailure(failure);
        if (isStale(caught)) reload();
      }
    } finally {
      endBusy();
    }
  };

  const deletionPending = items.some((item) => item.deletion_pending);
  useEffect(() => {
    if (!deletionPending) return;
    const timer = window.setTimeout(() => {
      quietRefresh.current = true;
      setRefreshTick((value) => value + 1);
    }, 3_000);
    return () => window.clearTimeout(timer);
  }, [deletionPending, refreshTick]);

  const deletePermanently = async (target: TeamSpaceRow) => {
    setActionFailure(null);
    try {
      const result = await permanentlyDeleteTeamSpace(target.workspace_id);
      toast({
        kind: result.status === "completed" ? "success" : "info",
        text: t(result.status === "completed" ? "permanent_delete_completed" : "permanent_delete_started", { name: target.name }),
      });
      reload();
    } catch (caught) {
      setActionFailure({ message: failureMessage(t, "permanent_delete_failed", caught, { name: target.name }), cause: caught });
      if (isStale(caught)) reload();
    }
  };

  const clearFilters = () => {
    setQueryInput("");
    setQuery("");
    setStatus("active");
    resetPage();
  };
  // Active filters (tradeoff 20): the search and a nondefault status.
  const activeFilters: ActiveFilter[] = [
    ...(query ? [{ key: "q", label: t("filter_chip_query", { q: query }), onRemove: () => { setQueryInput(""); setQuery(""); resetPage(); } }] : []),
    ...(status !== "active" ? [{ key: "status", label: t("filter_chip_status", { status: t(`status_${status}`) }), onRemove: () => { setStatus("active"); resetPage(); } }] : []),
  ];
  const filtered = Boolean(query) || status !== "active";

  const rowActions = (item: TeamSpaceRow): RowAction[] => item.status === "active"
    ? [
        { id: "open", label: t("open_details"), onSelect: () => openDrawer(item) },
        {
          id: "switch",
          label: t("switch_to"),
          disabled: !item.caller_membership,
          disabledReason: item.caller_membership ? undefined : t("not_member_reason"),
          onSelect: () => {
            switchActiveSpace(item.workspace_id);
            toast({ kind: "success", text: t("switched", { name: item.name }) });
          },
        },
        { id: "archive", label: t("archive"), disabled: busy, onSelect: () => void archive(item) },
      ]
    : [
        { id: "open", label: t("open_details"), onSelect: () => openDrawer(item) },
        {
          id: "restore",
          label: t("restore"),
          disabled: busy || item.deletion_pending || item.deletion_restore_blocked,
          disabledReason: item.deletion_pending || item.deletion_restore_blocked ? t("err_workspace_deletion_pending") : undefined,
          onSelect: () => void openRestore(item),
        },
        ...(item.can_permanently_delete ? [{
          id: "permanent-delete",
          label: t("permanent_delete"),
          danger: true,
          confirms: false,
          onSelect: () => void deletePermanently(item),
        }] : []),
      ];
  const membersSummary = (item: TeamSpaceRow) => t("members_summary", { members: item.member_count, admins: item.admin_count });
  // The caller's own role in the Space, from the list read (no extra request); "Not joined" when they are not in it.
  const yourRole = (item: TeamSpaceRow) => item.caller_membership ? spaceRoleLabel(item.caller_membership) : t("you_not_joined");
  const createdOn = (item: TeamSpaceRow) => formatDate(item.created_at, locale) || "—";
  const name = (item: TeamSpaceRow) => (
    <span className="team-spaces-name" title={item.workspace_id}>
      {item.name}
      <small>{item.workspace_id}</small>
      {/* Only archived rows carry a status; under the default filter every row is active. */}
      {item.status === "archived" ? <Badge tone="outline" size="sm">{t("status_archived")}</Badge> : null}
      {item.deletion_failure ? <small role="status">{t("permanent_delete_failed", {
        name: item.name,
        err: item.deletion_failure.code === "workspace_archive_retention" && item.deletion_failure.eligible_at
          ? t("workspace_archive_retry_after", { date: format.dateTime(new Date(item.deletion_failure.eligible_at), { dateStyle: "medium", timeStyle: "short" }) })
          : spaceErrorReason(t, new AdminSpacesError(409, item.deletion_failure.code, "")) ?? t("err_generic"),
      })}</small> : null}
      {item.deletion_retry ? <small role="status">{t.has(item.deletion_retry.code) ? t(item.deletion_retry.code) : t("workspace_deletion_cleanup_retry")}{" "}
        {t("deletion_next_attempt", { date: format.dateTime(new Date(item.deletion_retry.next_attempt_at), { dateStyle: "medium", timeStyle: "short" }) })}
      </small> : item.deletion_retrying ? <small role="status">{t("permanent_delete_retrying")}</small> : null}
    </span>
  );

  return (
    <div className="team-spaces-page">
      {/* The page head (title and description) is drawn by the route; the page adds its create action to it. */}
      <SettingsHeaderSlot
        actions={<Button variant="primary" icon={Plus} onClick={() => setCreateOpen(true)}>{t("new_btn")}</Button>}
      />
      <div className="team-spaces-toolbar">
        <SearchField
          id="settings-team-spaces-search"
          label={t("search_label")}
          placeholder={t("search_placeholder")}
          value={queryInput}
          maxLength={NAME_MAX_LENGTH}
          onChange={setQueryInput}
        />
        <FilterMenuButton<StatusFilter>
          value={status}
          onChange={(next) => { setStatus(next); resetPage(); }}
          options={[
            { value: "active", label: t("status_active") },
            { value: "archived", label: t("status_archived") },
            { value: "all", label: t("status_all") },
          ]}
          format={(value) => t("filter_status", { value })}
          menuLabel={t("status_label")}
          active={status !== "active"}
        />
      </div>
      <ActiveFilterChips filters={activeFilters} onClearAll={clearFilters} />

      {actionFailure ? (
        <div className="team-spaces-failure">
          <Notice tone="error">{actionFailure.message}</Notice>
          <ErrorDiagnosticsInline error={actionFailure.cause} surface="settings" />
        </div>
      ) : null}

      {loadError ? (
        <EmptyState kind="error" layout="list" title={loadError.message} primaryAction={{ label: t("retry"), onClick: reload }}
          aside={<ErrorDiagnosticsInline error={loadError.cause} surface="settings" />} />
      ) : loading ? (
        <LoadingSkeleton label={t("loading")} />
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState kind="no-match" layout="list" title={t("empty_filter")}
            primaryAction={{ label: t("clear_filters"), onClick: clearFilters }} />
        ) : (
          <EmptyState layout="list" title={t("empty_none_title")} body={t("empty_none_hint")}
            primaryAction={{ label: t("new_btn"), onClick: () => setCreateOpen(true) }} />
        )
      ) : listLayout ? (
        <ListRows label={t("list_label")} className="team-spaces-rows">
          {items.map((item) => (
            <ListRow
              key={item.workspace_id}
              onOpen={() => openDrawer(item)}
              openLabel={t("open_details")}
              title={name(item)}
              subtitle={membersSummary(item)}
              meta={t("row_meta", { you: yourRole(item), created: createdOn(item) })}
              muted={item.status === "archived"}
              actions={<RowActionsMenu label={t("more_actions_for", { name: item.name })} pending={busy} actions={rowActions(item)} />}
            />
          ))}
        </ListRows>
      ) : (
        <Table label={t("list_label")} className="team-spaces-table" fixed columns={[null, "11rem", "7rem", "8rem", "3.5rem"]}>
          <thead>
            <tr>
              <th scope="col">{t("col_space")}</th>
              <th scope="col">{t("col_members")}</th>
              <th scope="col">{t("col_you")}</th>
              <th scope="col">{t("col_created")}</th>
              <th scope="col" className="ui-table-actions"><span className="sr-only">{t("col_actions")}</span></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <TableRow
                key={item.workspace_id}
                onOpen={() => openDrawer(item)}
                selected={drawerId === item.workspace_id}
                className={item.status === "archived" ? "team-spaces-row--archived" : undefined}
              >
                <td>{name(item)}</td>
                <td className="ui-tabular">{membersSummary(item)}</td>
                <td className={item.caller_membership ? undefined : "team-spaces-cell--muted"}>{yourRole(item)}</td>
                <td className="ui-tabular team-spaces-cell--muted">{createdOn(item)}</td>
                <TableActionsCell>
                  <RowActionsMenu label={t("more_actions_for", { name: item.name })} pending={busy} actions={rowActions(item)} />
                </TableActionsCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      )}
      {!loadError ? (
        <Pagination
          mode="cursor"
          label={t("pagination_label")}
          page={previousCursors.length + 1}
          hasPrevious={previousCursors.length > 0}
          hasNext={Boolean(nextCursor)}
          loading={loading}
          onPrevious={() => {
            setCursor(previousCursors.at(-1) ?? null);
            setPreviousCursors((current) => current.slice(0, -1));
          }}
          onNext={() => {
            if (!nextCursor) return;
            setPreviousCursors((current) => [...current, cursor]);
            setCursor(nextCursor);
          }}
          pageSize={{
            value: pageSize,
            options: PAGE_SIZE_OPTIONS,
            onChange: (size) => {
              setPageSize(size);
              resetPage();
            },
          }}
          // The server gives only a cursor, so a single page cannot be told from a reload; the bar (and its page
          // size) always stays, and focus stays on it while the next page loads.
          hideWhenSingle={false}
        />
      ) : null}

      {createOpen ? (
        <CreateSpaceDialog
          t={t}
          setAsCurrent={!currentSpace.activeId}
          onClose={() => setCreateOpen(false)}
          onCreated={created}
        />
      ) : null}
      {drawer?.kind === "space" ? (
        <SpaceDetailDrawer
          space={drawer.space}
          focusAdd={drawer.focusAdd}
          busy={busy}
          onClose={closeDrawer}
          onChanged={reload}
          onArchive={(space) => void archive(space)}
          onRestore={(space) => void openRestore(space)}
        />
      ) : drawer ? (
        <Dialog title={drawer.kind === "error" ? t("drawer_unavailable_title") : t("loading")} variant="drawer" width={560} onClose={closeDrawer}>
          {drawer.kind === "error" ? (
            <EmptyState kind="error" layout="list" title={drawer.failure.message}
              aside={<ErrorDiagnosticsInline error={drawer.failure.cause} surface="settings" />} />
          ) : <LoadingSkeleton label={t("loading")} />}
        </Dialog>
      ) : null}
      {restoreTarget && restoreTarget.admin_count > 0 ? (
        <ConfirmDialog
          title={t("restore")}
          description={t("restore_confirm", { name: restoreTarget.name })}
          confirmLabel={t("restore")}
          cancelLabel={t("cancel")}
          busy={busy}
          onCancel={() => setRestoreTarget(null)}
          onConfirm={() => void restore(restoreTarget)}
        />
      ) : null}
      {restoreTarget && restoreTarget.admin_count === 0 ? (
        <Dialog
          title={t("restore")}
          busy={busy}
          onClose={() => setRestoreTarget(null)}
          footer={(
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setRestoreTarget(null)}
              >
                {t("cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={busy || recoveryLoading || !recoveryAdminId}
                onClick={() => void restore(restoreTarget)}
              >
                {t("restore")}
              </Button>
            </>
          )}
        >
          <p>{t("restore_recovery_detail", { name: restoreTarget.name })}</p>
          {restoreFailure ? (
            <>
              <Notice tone="error">{restoreFailure.message}</Notice>
              <ErrorDiagnosticsInline error={restoreFailure.cause} surface="settings" />
            </>
          ) : null}
          <Field
            id="settings-team-spaces-recovery-admin"
            label={t("restore_recovery_label")}
          >
            <select
              id="settings-team-spaces-recovery-admin"
              className="settings-input"
              value={recoveryAdminId}
              disabled={recoveryLoading}
              onChange={(event) => setRecoveryAdminId(event.target.value)}
            >
              <option value="">{t("restore_recovery_placeholder")}</option>
              {recoveryMembers.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.display_name || member.email}
                </option>
              ))}
            </select>
          </Field>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Name only: the creator becomes the Space's first administrator, and people are added from the Space's roster. */
function CreateSpaceDialog({
  t,
  setAsCurrent,
  onClose,
  onCreated,
}: {
  t: Translator;
  setAsCurrent: boolean;
  onClose: () => void;
  onCreated: (space: TeamSpaceRow) => void;
}) {
  const tCommon = useTranslations("common");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async () => {
    if (busy) return;
    const trimmed = name.trim();
    // 创建 is not disabled for an empty name (config-form D1): the click names it under the field.
    if (!trimmed) {
      setNameError(tCommon("field_required", { field: t("create_name_label") }));
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      onCreated(await createTeamSpace({ name: trimmed, set_as_current: setAsCurrent }));
    } catch (caught) {
      const code = caught instanceof AdminSpacesError ? caught.code : null;
      // Problems with the name itself are shown under the field, where they are fixed.
      if (code === "workspace_name_required" || code === "workspace_name_too_long") {
        setNameError(spaceErrorReason(t, caught) ?? t("err_generic"));
        inputRef.current?.focus();
      } else {
        setFailure({ message: failureMessage(t, "create_failed", caught), cause: caught });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("create_title")}
      width={520}
      busy={busy}
      onClose={onClose}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>{t("create_submit")}</Button>
        </>
      )}
    >
      {failure ? (
        <>
          <Notice tone="error">{failure.message}</Notice>
          <ErrorDiagnosticsInline error={failure.cause} surface="settings" />
        </>
      ) : null}
      <Field id="settings-team-spaces-new-name" label={t("create_name_label")} hint={t("create_name_hint")} error={nameError}>
        <Input
          id="settings-team-spaces-new-name"
          ref={inputRef}
          value={name}
          maxLength={NAME_MAX_LENGTH}
          autoFocus
          onValueChange={(next) => { setName(next); setNameError(null); }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
      </Field>
    </Dialog>
  );
}
