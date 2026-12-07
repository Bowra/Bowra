"use client";

/**
 * My Agents as tables with FEATURE_AGENT_RELEASE_BAR on (design canvas-1129 MineTable / MineTabs). Every tab uses
 * the same toolbar (search, filter menus, chips at two or more conditions), table and bulk bar; only the columns
 * differ. Phones (< 640) get list rows without selection. Search, filters and sort run over the loaded rows; the
 * parent page keeps every request, dialog and the per-tab conditions.
 */

import { useEffect, useMemo, useRef, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, ChevronsUpDown, FilePenLine } from "lucide-react";

import type { AgentArchivedItem, AgentCatalogItem, AgentManagementItem, AgentManagementView } from "@/lib/agents-api";
import {
  archivedTableRows,
  clearedTableQuery,
  CREATED_SEARCH_ROW_CAP,
  defaultTableQuery,
  filterTableRows,
  hiredState,
  isArchivedRow,
  ownerKey,
  rowException,
  rowStatus,
  statusCounts,
  tableQueryNarrowed,
  viewRows,
  type ManageSortKey,
  type ManageTableQuery,
} from "@/lib/agent-management-list";
import { agentDashboardCounts } from "@/lib/agent-dashboard";
import { withAgentReturnView } from "@/lib/agent-navigation";
import { appPath } from "@/lib/base-path";
import { formatDateTime } from "@/lib/locale";
import { shouldHandleMenuLinkSelect } from "@/lib/navigation-click";
import type { SubagentDraftListItem } from "@/lib/subagent-drafts-api";
import { toast } from "@/lib/use-toast";
import { LucideGlyph } from "@/components/icon-refresh";
import { ActiveFilterChips, type ActiveFilter } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { BulkActionBar, type BulkAction } from "@/components/ui/bulk-action-bar";
import { FilterMenuButton, type FilterMenuOption } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { useListDate } from "@/components/ui/list-time";
import { withConfirmEllipsis } from "@/components/ui/menu";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import { TableSelectAllCell, TableSelectCell } from "@/components/ui/table-select-cell";
import { useSelection } from "@/components/ui/use-selection";
import { agentArtworkStyle } from "./agent-artwork";
import { agentMark } from "./agent-mark";
import { useAgentListingText } from "./agent-listing-text";
import { LimitedStatus, ReasonLine, reasonText, useAvailabilityReason } from "./availability-reason";
import { useCapabilityLabel } from "./capability-label";
import { EmptyState } from "@/components/ui/state-block";
import { Button } from "@/components/ui/button";
import { AppLink, ButtonLink } from "@/components/ui/button-link";

export type BulkKind = "pause" | "enable" | "archive" | "unhire" | "hire";

/** What a bulk run did: rows changed, rows already in the asked state, and rows that failed with a user-facing reason. */
export interface BulkOutcome {
  done: string[];
  already: string[];
  failed: Array<{ id: string; name: string; reason: string }>;
  /** Scheduled tasks that archiving paused. */
  pausedSchedules?: number;
}

export interface ManageTableHost {
  view: AgentManagementView;
  /** A request is running: row and bulk actions wait. */
  pending: boolean;
  canDirectUse: boolean;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
  /** Opens an in-app path (whole-row open on phones). */
  onOpen: (path: string) => void;
  onStartUse: (item: AgentCatalogItem) => void;
  onHire: (item: AgentCatalogItem) => void;
  onSetStatus: (item: AgentCatalogItem, status: "active" | "disabled") => void;
  /** Opens the unhire confirmation; focus returns to `trigger` afterwards. */
  onUnhire: (item: AgentCatalogItem, trigger: HTMLElement) => void;
  /** Opens the team default preview; focus returns to `trigger` afterwards. */
  onTeamDefault: (item: AgentCatalogItem, trigger: HTMLElement) => void;
  onRetry: () => void;
  /** Runs one action on each row in turn (archive and unhire confirm first); null when the viewer cancelled. */
  onBulk: (kind: BulkKind, items: AgentCatalogItem[]) => Promise<BulkOutcome | null>;
  /** How far a running bulk action has got: each Agent is its own request, so a long run says where it is. */
  bulkProgress?: { kind: BulkKind; done: number; total: number } | null;
}

type FilterKey = "status" | "capability" | "tag" | "version" | "owner" | "hired" | "teamDefault";

const BULK_PROGRESS_KEY = {
  pause: "bulk_progress_pause",
  enable: "bulk_progress_enable",
  archive: "bulk_progress_archive",
  unhire: "bulk_progress_unhire",
  hire: "bulk_progress_hire",
} as const satisfies Record<BulkKind, string>;

/** The "Label: value" button text and the menu name of each filter. */
const FILTER_COPY = {
  status: { format: "filter_status", menu: "menu_status" },
  capability: { format: "filter_capability", menu: "menu_capability" },
  tag: { format: "filter_tag", menu: "menu_tag" },
  version: { format: "filter_version", menu: "menu_version" },
  owner: { format: "filter_owner", menu: "menu_owner" },
  hired: { format: "filter_hired", menu: "menu_hired" },
  teamDefault: { format: "filter_team_default", menu: "menu_team_default" },
} as const satisfies Record<FilterKey, { format: string; menu: string }>;

const BULK: Record<"created" | "hired" | "shared", BulkKind[]> = {
  created: ["pause", "enable", "archive"],
  hired: ["pause", "enable", "unhire"],
  shared: ["hire", "pause"],
};

/** Where a row opens: the workbench for the viewer's own Agents under 我创建的, otherwise the details page. */
function catalogPath(item: AgentCatalogItem, view: AgentManagementView): string | null {
  if (view === "created" && item.actions.manage && item.manager_url) return withAgentReturnView(item.manager_url, view);
  return item.actions.view_detail ? withAgentReturnView(`/agents/detail/?id=${encodeURIComponent(item.agent_id)}`, view) : null;
}

function managePath(item: AgentCatalogItem, view: AgentManagementView): string | null {
  return item.actions.manage && item.manager_url ? withAgentReturnView(item.manager_url, view) : null;
}

function archivedPath(item: AgentArchivedItem): string {
  return withAgentReturnView(`/agents/manage/configure/?agent_id=${encodeURIComponent(item.agent_id)}`, "archived");
}

/** The row's own "⋯" trigger, where a dialog opened from its menu returns focus. */
export function rowMoreTrigger(agentId: string): HTMLElement {
  const row = Array.from(document.querySelectorAll<HTMLElement>("[data-agent-id]")).find((element) => element.dataset.agentId === agentId);
  return row?.querySelector<HTMLElement>(".ui-row-more") ?? document.body;
}

function Mark({ identity, name }: { identity: string; name: string }) {
  return <span className="am-mt-mark" style={agentArtworkStyle(identity)} aria-hidden="true">{agentMark(name)}</span>;
}

/** Name and one-line summary; the name is the link a keyboard reaches (the row click is a pointer shortcut). */
function NameCell({ name, summary, identity, path, onNavigate }: {
  name: string;
  summary: string;
  identity: string;
  path: string | null;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
}) {
  const body = <>
    <Mark identity={identity} name={name} />
    <span className="am-mt-name-text">
      <span className="am-mt-name-title">{name}</span>
      {summary ? <span className="am-mt-name-sub" title={summary}>{summary}</span> : null}
    </span>
  </>;
  return path
    ? <AppLink className="am-mt-name" href={path} onClick={(event) => onNavigate(event, path)}>{body}</AppLink>
    : <span className="am-mt-name">{body}</span>;
}

/** The viewer's own archived Agent says 你把它归档了, not 所有者把它归档了. */
function archivedReasonKey(item: AgentCatalogItem): "reason_archived_by_you" | "reason_archived_by_owner" {
  return item.relationship === "owned" ? "reason_archived_by_you" : "reason_archived_by_owner";
}

/** 在用 as plain text, 已停用 as a neutral badge, 用不了 as a warning badge with the row's reason under it. */
function StatusCell({ item, view }: { item: AgentCatalogItem; view: AgentManagementView }) {
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  const reason = useAvailabilityReason(item);
  const status = rowStatus(item, view);
  const blocked = item.listing_safety?.effective_status === "blocked"
    ? <span className="am-mt-reason" data-reason="listing-blocked">{t("listing_safety_blocked")}</span> : null;
  if (status === "active") {
    return <>
      <span className="am-mt-plain">{tList("status_active")}</span>
      <LimitedStatus item={item} enabled={view === "hired"} />
      {blocked}
    </>;
  }
  if (status === "disabled") {
    const ownOff = item.assignment.status === "not_hired" || item.assignment.status === "removed";
    return <>
      <Badge tone="neutral" size="sm">{ownOff ? t(`assignment_${item.assignment.status}` as never) : tList("status_disabled")}</Badge>
      {blocked}
    </>;
  }
  const archived = view === "hired" ? rowException(item, "hired") === "archived_by_owner" : item.lifecycle_state === "archived";
  return <>
    <Badge tone="warning" size="sm">{tList("status_unavailable")}</Badge>
    {archived
      ? <span className="am-mt-reason">{tList(archivedReasonKey(item))}</span>
      : reason ? <ReasonLine view={reason} className="am-mt-reason" /> : null}
    {blocked}
  </>;
}

function useOwnerLabel() {
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  return (item: AgentCatalogItem): string => {
    const key = ownerKey(item);
    if (key === "me") return tList("owner_me");
    if (key === "system") return t("source_system");
    return item.source.owner_label ?? "—";
  };
}

/** 来源: the assignment source in the words the rows used before. */
function sourceKey(item: AgentCatalogItem): string | null {
  const source = item.assignment.source;
  if (!source) return null;
  if (item.relationship === "owned" && source === "user_hired") return "source_owner_added";
  return source === "system" ? "source_assignment_system" : `source_${source}`;
}

/** A row's actions: one inline (a link or a button) on wide screens, the rest in ⋯; phones put the inline one first in ⋯. */
interface RowActions {
  primary: { action: InlineRowAction; ariaLabel: string } | null;
  more: RowAction[];
}

function useRowActions(host: ManageTableHost, onArchive: (item: AgentCatalogItem) => void) {
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  const { displayName } = useAgentListingText();
  return (item: AgentCatalogItem, reasonAction: string | null): RowActions => {
    const name = displayName(item);
    const view = host.view;
    const canStart = host.canDirectUse && item.availability.runnable && item.assignment.status === "active";
    const disabled = host.pending;
    // A link inline or in ⋯ (the menu may already have prevented the click while closing): plain clicks navigate in place.
    const link = (id: string, label: string, path: string): InlineRowAction => ({
      id, label, href: appPath(path), path, onSelect: (event) => {
        if (!shouldHandleMenuLinkSelect(event)) return;
        event.preventDefault();
        host.onOpen(path);
      },
    });
    const startUse: RowAction = { id: "start_use", label: t("start_use"), disabled, onSelect: () => host.onStartUse(item) };
    const hire: RowAction = { id: "hire", label: t("hire"), disabled, onSelect: () => host.onHire(item) };
    const pause: RowAction = { id: "pause", label: t("pause"), disabled, onSelect: () => host.onSetStatus(item, "disabled") };
    const enable: RowAction = {
      id: "enable", label: view === "created" ? t("enable") : tList("reenable"), disabled, onSelect: () => host.onSetStatus(item, "active"),
    };
    const unhire: RowAction = {
      id: "unhire", label: t("unhire"), danger: true, disabled,
      onSelect: (event) => host.onUnhire(item, event.currentTarget.closest("[data-agent-id]") ? event.currentTarget : rowMoreTrigger(item.agent_id)),
    };
    if (view === "created") {
      const manage = managePath(item, view);
      const archive: RowAction = { id: "archive", label: tList("archive"), disabled, onSelect: () => onArchive(item) };
      return {
        primary: manage ? { action: link("manage", tList("manage"), manage), ariaLabel: tList("manage_named", { name }) } : null,
        more: [
          ...(canStart ? [startUse] : []),
          ...(item.actions.hire ? [hire] : []),
          ...(item.actions.disable ? [pause] : []),
          ...(item.actions.enable ? [enable] : []),
          ...(item.actions.manage ? [archive] : []),
          ...(item.actions.unhire ? [unhire] : []),
        ],
      };
    }
    if (view === "hired") {
      // A row that cannot run gets the action that resolves it, as before: 重新启用, 重试, 管理 or 解聘.
      const manage = item.relationship === "owned" ? managePath(item, view) : null;
      const primary: RowActions["primary"] = canStart ? { action: startUse, ariaLabel: tList("start_use_named", { name }) }
        : item.actions.enable ? { action: enable, ariaLabel: tList("reenable_named", { name }) }
          : reasonAction === "retry" ? { action: { id: "retry", label: t("reason_retry"), disabled, onSelect: host.onRetry }, ariaLabel: t("reason_retry") }
            : manage ? { action: link("manage", tList("manage"), manage), ariaLabel: tList("manage_named", { name }) }
              : item.actions.unhire ? { action: { ...unhire, label: tList("unhire"), danger: false }, ariaLabel: tList("unhire_named", { name }) }
                : null;
      return {
        primary,
        more: [
          ...(item.actions.disable ? [pause] : []),
          ...(item.actions.enable && primary?.action.id !== "enable" ? [enable] : []),
          ...(item.actions.unhire && primary?.action.id !== "unhire" ? [unhire] : []),
        ],
      };
    }
    if (view === "shared") {
      const primary: RowActions["primary"] = item.actions.hire ? { action: hire, ariaLabel: tList("hire_named", { name }) }
        : canStart ? { action: startUse, ariaLabel: tList("start_use_named", { name }) }
          : item.actions.enable ? { action: enable, ariaLabel: tList("reenable_named", { name }) }
            : null;
      return {
        primary,
        more: [
          ...(primary?.action.id === "hire" && canStart ? [startUse] : []),
          ...(item.actions.disable ? [pause] : []),
          ...(item.actions.enable && primary?.action.id !== "enable" ? [enable] : []),
          ...(item.actions.unhire ? [unhire] : []),
        ],
      };
    }
    // 团队智能体: 管理 (as on the other tabs, for the viewer's own Agents), and the team default (its preview dialog) in ⋯.
    const manage = managePath(item, view);
    const teamDefault: RowAction = {
      id: "team_default",
      label: withConfirmEllipsis(item.team_default.enabled ? t("remove_team_default") : t("set_team_default")),
      disabled,
      onSelect: () => host.onTeamDefault(item, rowMoreTrigger(item.agent_id)),
    };
    return {
      primary: manage ? { action: link("manage", tList("manage"), manage), ariaLabel: tList("manage_named", { name }) } : null,
      more: [...(canStart ? [startUse] : []), ...(item.actions.manage_team_default ? [teamDefault] : [])],
    };
  };
}

/** A row action that can also show inline: `path` is the unprefixed route behind a link action's `href`. */
type InlineRowAction = RowAction & { path?: string };

/** The inline action as a link or a button; a button that opens a dialog hands itself over as the return target. */
function InlineAction({ action, ariaLabel }: { action: InlineRowAction; ariaLabel: string }) {
  if (action.path) {
    return <ButtonLink href={action.path} aria-label={ariaLabel} onClick={(event) => action.onSelect?.(event)}>{action.label}</ButtonLink>;
  }
  return <Button disabled={action.disabled} aria-label={ariaLabel} onClick={(event) => action.onSelect?.(event)}>{action.label}</Button>;
}

function CatalogActions({ item, host, phone, rowActions }: {
  item: AgentCatalogItem;
  host: ManageTableHost;
  phone: boolean;
  rowActions: ReturnType<typeof useRowActions>;
}) {
  const t = useTranslations("agents_marketplace");
  const { displayName } = useAgentListingText();
  const reason = useAvailabilityReason(item);
  const actions = rowActions(item, reason?.action ?? null);
  const menu = (
    <RowActionsMenu
      label={t("more_actions_for", { name: displayName(item) })}
      pending={host.pending}
      actions={phone && actions.primary ? [actions.primary.action, ...actions.more] : actions.more}
    />
  );
  if (phone) return menu;
  return <span className="am-mt-actions">{actions.primary ? <InlineAction {...actions.primary} /> : null}{menu}</span>;
}

function SortHeader({ label, sortKey, query, onSort }: {
  label: string;
  sortKey: ManageSortKey;
  query: ManageTableQuery;
  onSort: (key: ManageSortKey) => void;
}) {
  const active = query.sort.key === sortKey;
  const icon = !active ? ChevronsUpDown : query.sort.direction === "ascending" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? query.sort.direction : undefined}>
      <button type="button" className="am-mt-sort" data-active={active || undefined} onClick={() => onSort(sortKey)}>
        {label}
        <LucideGlyph icon={icon} size={12} aria-hidden="true" />
      </button>
    </th>
  );
}

export interface ManageTableProps {
  view: AgentManagementView;
  items: readonly AgentManagementItem[];
  /** First page still loading (no rows to show yet). */
  loading: boolean;
  loaded: boolean;
  error: boolean;
  /** The server's count for the view (archived Agents included under 我创建的). */
  totalCount: number;
  /** More pages exist; they load in the background up to the cap. */
  nextCursor: string | null;
  query: ManageTableQuery;
  onQueryChange: (next: ManageTableQuery) => void;
  host: ManageTableHost;
  /** Shown when the view has no Agents at all. */
  emptyState: ReactNode;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** 我创建的: the drafts strip above the toolbar, and the 已归档 pointer under the table; 团队智能体: its summary line. */
  before?: ReactNode;
  after?: ReactNode;
  /** An action of the whole tab at the right end of the toolbar, outside its search region (团队智能体 › 管理标签). */
  toolbarEnd?: ReactNode;
  /** 我创建的 with only archived Agents: say so instead of the first-run empty state. */
  onlyArchived?: boolean;
}

export function AgentManagementTable({
  view,
  items,
  loading,
  loaded,
  error,
  totalCount,
  nextCursor,
  query,
  onQueryChange,
  host,
  emptyState,
  headingRef,
  before,
  after,
  toolbarEnd,
  onlyArchived = false,
}: ManageTableProps) {
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  const locale = useLocale();
  const listDate = useListDate();
  const phone = useListRowsLayout();
  const capabilityLabel = useCapabilityLabel();
  const { displayName, summary } = useAgentListingText();
  const ownerLabel = useOwnerLabel();
  const headerRef = useRef<HTMLInputElement | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;

  const archivedView = view === "archived";
  const base = useMemo(() => viewRows(items, view), [items, view]);
  const rows = archivedView ? [] : filterTableRows(base, query, view, { name: displayName, summary, owner: ownerLabel, locale });
  const archivedRows = archivedView ? archivedTableRows(items, query, locale) : [];
  const archivedTotal = archivedView ? items.filter(isArchivedRow).length : 0;
  const shown = archivedView ? archivedRows.length : rows.length;
  const baseCount = archivedView ? archivedTotal : base.length;
  // A tab's default filter (我聘用的 starts at 在用) also hides rows, so the count says how many show of how many.
  const narrowed = tableQueryNarrowed(query, view) || shown < baseCount;
  const capped = Boolean(nextCursor) && items.length >= CREATED_SEARCH_ROW_CAP;
  const backgroundLoading = Boolean(nextCursor) && !capped;
  const bulkKinds = !phone && (view === "created" || view === "hired" || view === "shared") ? BULK[view] : [];
  const selectable = bulkKinds.length > 0;

  const rowIds = rows.map((item) => item.agent_id);
  const selection = useSelection<string>({ pageIds: rowIds, scope: "persistent" });
  // Rows that left the tab (archived, unhired, refreshed away) leave the selection too.
  const baseKey = base.map((item) => item.agent_id).join("\u0000");
  const pruneSelection = selection.prune;
  useEffect(() => {
    pruneSelection(baseKey ? baseKey.split("\u0000") : []);
  }, [baseKey, pruneSelection]);

  const set = (patch: Partial<ManageTableQuery>) => onQueryChange({ ...query, ...patch });
  const onSort = (key: ManageSortKey) => {
    const newestFirst = key === "updated" || key === "archived";
    const direction = query.sort.key === key
      ? (query.sort.direction === "ascending" ? "descending" : "ascending")
      : (newestFirst ? "descending" : "ascending");
    set({ sort: { key, direction } });
  };

  /** One toast per run: what changed, and each row that did not with the server's reason (never a code). */
  const report = (kind: BulkKind, outcome: BulkOutcome) => {
    const listed = outcome.failed.slice(0, 3).map((failure) => tList("bulk_failure_item", { name: failure.name, reason: failure.reason }));
    if (outcome.failed.length > 3) listed.push(tList("bulk_failure_more", { count: outcome.failed.length - 3 }));
    const done = !outcome.done.length ? null
      : kind === "archive" && outcome.pausedSchedules
        ? tList("bulk_done_archive_schedules", { count: outcome.done.length, schedules: outcome.pausedSchedules })
        : tList(`bulk_done_${kind}`, { count: outcome.done.length });
    const failed = outcome.failed.length ? tList(`bulk_failed_${kind}`, { count: outcome.failed.length, items: listed.join(tList("bulk_list_separator")) }) : null;
    const already = kind === "pause" || kind === "enable" || kind === "hire" ? tList(`bulk_already_${kind}`) : "";
    const failedIds = outcome.failed.map((failure) => failure.id);
    toast({
      kind: !failed ? "success" : done ? "warning" : "error",
      text: done && failed ? tList("bulk_summary", { done, failed }) : done ?? failed ?? already,
      // 只看没成功的 shows exactly those rows: the other conditions could hide some of them.
      action: failed ? { label: tList("bulk_only_failed"), onAction: () => onQueryChange({ ...clearedTableQuery(queryRef.current), only: failedIds }) } : undefined,
    });
  };
  const run = async (kind: BulkKind, chosen: AgentCatalogItem[], fromBar: boolean) => {
    if (!chosen.length) return;
    const outcome = await host.onBulk(kind, chosen);
    if (!outcome) return;
    // Failed rows stay selected, to retry them or narrow the table to them with 只看没成功的.
    if (fromBar) selection.replace(outcome.failed.map((failure) => failure.id));
    report(kind, outcome);
  };
  // 归档… in a row's ⋯ runs the same confirmation and summary for that one Agent.
  const rowActions = useRowActions(host, (item) => void run("archive", [item], false));

  // Filter menus; the options come from the loaded rows.
  const allOption: FilterMenuOption = { value: "all", label: tList("filter_all") };
  const withCurrent = (options: FilterMenuOption[], value: string): FilterMenuOption[] =>
    value === "all" || options.some((option) => option.value === value) ? options : [...options, { value, label: value }];
  const fromRows = (entries: Array<[string, string]>, value: string): FilterMenuOption[] => withCurrent([
    allOption,
    ...[...new Map(entries).entries()].map(([key, label]) => ({ value: key, label })).sort((a, b) => a.label.localeCompare(b.label, locale)),
  ], value);
  const statusOptions: FilterMenuOption[] = [allOption, ...(["active", "disabled", "unavailable"] as const).map((value) => ({ value, label: tList(`status_${value}`) }))];
  const capabilityOptions = fromRows(base.flatMap((item) => item.capabilities.map((capability): [string, string] => [capability.id, capabilityLabel(capability)])), query.capability);
  const tagOptions = fromRows(base.flatMap((item) => (item.facets.team_tags ?? []).map((tag): [string, string] => [tag.id, tag.label])), query.tag);
  const ownerOptions = fromRows(base.map((item): [string, string] => [ownerKey(item), ownerLabel(item)]), query.owner);
  const versionOptions: FilterMenuOption[] = [allOption, ...(["pending", "unreleased", "released"] as const).map((value) => ({ value, label: tList(`version_option_${value}`) }))];
  const hiredOptions: FilterMenuOption[] = [allOption, ...(["not_hired", "hired", "disabled"] as const).map((value) => ({ value, label: tList(`hired_state_${value}`) }))];
  const teamDefaultOptions: FilterMenuOption[] = [allOption, { value: "yes", label: tList("team_default_yes") }, { value: "no", label: tList("team_default_no") }];
  const hasVersions = base.some((item) => item.release_summary);

  const OPTIONS: Record<FilterKey, FilterMenuOption[]> = {
    status: statusOptions, capability: capabilityOptions, tag: tagOptions, version: versionOptions,
    owner: ownerOptions, hired: hiredOptions, teamDefault: teamDefaultOptions,
  };
  const filterKeys: FilterKey[] = view === "created" ? ["status", "capability", "tag", ...(hasVersions || query.version !== "all" ? ["version" as const] : [])]
    : view === "hired" ? ["status", "owner", "capability"]
      : view === "shared" ? ["hired", "owner"]
        : view === "team" ? ["teamDefault", "owner"] : [];
  const filters = filterKeys.map((key) => {
    const value = String(query[key]);
    const format = (text: string) => tList(FILTER_COPY[key].format, { value: text });
    const label = OPTIONS[key].find((option) => option.value === value)?.label ?? value;
    return { key, value, options: OPTIONS[key], format, menu: tList(FILTER_COPY[key].menu), label: format(label) };
  });

  const searchValue = query.query.trim();
  const conditions: ActiveFilter[] = [
    ...(searchValue ? [{ key: "query", label: tList("chip_search", { value: searchValue }), onRemove: () => set({ query: "" }) }] : []),
    ...filters.filter((filter) => filter.value !== "all").map((filter) => ({
      key: filter.key, label: filter.label, onRemove: () => set({ [filter.key]: "all" } as Partial<ManageTableQuery>),
    })),
    ...(query.only ? [{ key: "only", label: tList("chip_only_failed"), onRemove: () => set({ only: null }) }] : []),
  ];
  const conditionText = [
    ...filters.filter((filter) => filter.value !== "all").map((filter) => tList("condition_quoted", { label: filter.label })),
    ...(searchValue ? [tList("condition_search", { value: searchValue })] : []),
    ...(query.only ? [tList("condition_quoted", { label: tList("chip_only_failed") })] : []),
  ].join(tList("condition_join"));

  const countText = loading ? t("view_loading")
    : backgroundLoading ? tList("count_loading", { loaded: items.length, total: Math.max(totalCount, items.length) })
      : narrowed ? tList("count_filtered", { shown, total: baseCount })
        : tList("count_total", { count: baseCount });

  const tableLabel = view === "created" ? tList("created_heading") : tList(`table_${view}` as never);
  const bulkLabel = (kind: BulkKind) => kind === "pause" ? t("pause") : kind === "enable" ? t("enable") : kind === "hire" ? t("hire") : kind === "archive" ? tList("archive") : tList("unhire");
  const bulkActions: BulkAction[] = bulkKinds.map((kind) => ({
    id: kind,
    label: bulkLabel(kind),
    danger: kind === "unhire",
    onSelect: () => void run(kind, base.filter((item) => selection.isSelected(item.agent_id)), true),
  }));
  const selecting = selectable && selection.count > 0;

  // Selecting swaps the toolbar for the bulk bar (same place, same height).
  const toolbar = selecting ? (
    <BulkActionBar
      count={selection.count}
      countLabel={host.bulkProgress
        ? tList(BULK_PROGRESS_KEY[host.bulkProgress.kind], { done: host.bulkProgress.done, total: host.bulkProgress.total })
        : tList("bulk_selected", { count: selection.count })}
      label={tList("bulk_label")}
      selectAll={selection.pageState !== "all" && rows.length > 0
        ? { label: tList("bulk_select_all", { count: rows.length }), onSelect: () => selection.setMany(rowIds, true) }
        : undefined}
      actions={bulkActions}
      onClear={selection.clear}
      busy={host.pending}
      narrow="hide"
      returnFocus={() => headerRef.current}
      className="am-mt-bulkbar"
    />
  ) : (
    <div className="am-mt-toolbar" role="search">
      <SearchField label={tList(view === "team" ? "search_placeholder_team" : "search_placeholder")} value={query.query} onChange={(value) => set({ query: value })} />
      {filters.map((filter) => (
        <FilterMenuButton
          key={filter.key}
          value={filter.value}
          options={filter.options}
          onChange={(value) => set({ [filter.key]: value } as Partial<ManageTableQuery>)}
          format={filter.format}
          menuLabel={filter.menu}
          active={filter.value !== "all"}
          testId={`am-filter-${filter.key}`}
        />
      ))}
      <span className="am-mt-count" role="status">{countText}</span>
    </div>
  );
  const toolbarRow = toolbarEnd && !selecting ? <div className="am-mt-toolbar-row">{toolbar}{toolbarEnd}</div> : toolbar;

  const header: Array<{ key: string; node: ReactNode }> = [];
  const col = (key: string, label: string, className?: string) => header.push({ key, node: <th key={key} scope="col" className={className}>{label}</th> });
  const sortCol = (key: ManageSortKey, label: string) => header.push({ key, node: <SortHeader key={key} label={label} sortKey={key} query={query} onSort={onSort} /> });
  sortCol("name", tList("col_agent"));
  if (view === "created") {
    col("status", tList("col_status"));
    if (hasVersions) {
      col("version", tList("col_version"));
      col("audience", tList("col_audience"));
    }
    col("capabilities", tList("col_capabilities"), "am-mt-wide");
    col("tags", tList("col_tags"), "am-mt-wide");
    sortCol("updated", tList("col_updated"));
  } else if (view === "hired") {
    col("owner", tList("col_owner"));
    col("source", tList("col_source"));
    col("status", tList("col_status"));
  } else if (view === "shared") {
    col("owner", tList("col_owner"));
    col("hired", tList("col_hired"));
  } else if (view === "archived") {
    col("version", tList("col_last_version"));
    sortCol("archived", tList("col_archived_at"));
  } else {
    col("owner", tList("col_owner"));
    col("team_default", tList("col_team_default"));
    col("status", tList("col_status"));
  }
  const columnCount = (selectable ? 1 : 0) + header.length + 1;

  const versionText = (item: AgentCatalogItem): string => {
    const value = item.release_summary;
    if (!value) return "—";
    if (value.release_sequence === null) return tList("version_unreleased");
    if (value.pending_review_sequence !== null) return tList("version_pending", { live: value.release_sequence, pending: value.pending_review_sequence });
    return tList("version_value", { version: value.release_sequence });
  };
  const audienceText = (item: AgentCatalogItem): string => {
    const audience = item.release_summary?.audience;
    if (!audience) return "—";
    if (audience.mode === "custom") return tList("review_audience_custom", { users: audience.user_count, groups: audience.group_count });
    return t(`release_audience_${audience.mode}` as never);
  };
  const capabilityCell = (item: AgentCatalogItem): ReactNode => item.capabilities.length ? <>
    {item.capabilities.slice(0, 2).map((capability) => <span key={capability.id} className="am-mt-cap">{capabilityLabel(capability)}</span>)}
    {item.capabilities.length > 2 ? <span className="am-mt-meta">{tList("more_capabilities", { count: item.capabilities.length - 2 })}</span> : null}
  </> : <span className="am-mt-meta">—</span>;
  const tagsText = (item: AgentCatalogItem) => (item.facets.team_tags ?? []).map((tag) => tag.label).join(tList("review_list_separator")) || "—";
  const hiredCell = (item: AgentCatalogItem): ReactNode => {
    const state = hiredState(item);
    if (state === "not_hired") return <span className="am-mt-plain">{tList("hired_state_not_hired")}</span>;
    return <Badge tone={state === "hired" ? "positive" : "neutral"} size="sm">{tList(`hired_state_${state}`)}</Badge>;
  };

  const catalogCells = (item: AgentCatalogItem): ReactNode => {
    if (view === "created") {
      return <>
        <td><StatusCell item={item} view={view} /></td>
        {hasVersions ? <td className="am-mt-meta">{versionText(item)}</td> : null}
        {hasVersions ? <td className="am-mt-meta">{audienceText(item)}</td> : null}
        <td className="am-mt-wide">{capabilityCell(item)}</td>
        <td className="am-mt-wide am-mt-meta">{tagsText(item)}</td>
        <td className="am-mt-meta">{listDate(item.updated_label?.at)?.label ?? "—"}</td>
      </>;
    }
    if (view === "hired") {
      const source = sourceKey(item);
      return <>
        <td className="am-mt-meta">{ownerLabel(item)}</td>
        <td className="am-mt-meta">{source ? t(source as never) : "—"}</td>
        <td><StatusCell item={item} view={view} /></td>
      </>;
    }
    if (view === "shared") {
      return <>
        <td className="am-mt-meta">{ownerLabel(item)}</td>
        <td>{hiredCell(item)}</td>
      </>;
    }
    return <>
      <td className="am-mt-meta">{ownerLabel(item)}</td>
      <td className="am-mt-meta">{item.team_default.enabled ? tList("team_default_cell") : "—"}</td>
      <td><StatusCell item={item} view={view} /></td>
    </>;
  };

  const emptyFiltered = (
    <EmptyState
      kind="no-match"
      layout="list"
      title={tList("empty_filtered_title")}
      body={conditionText ? tList("empty_filtered_body", { conditions: conditionText }) : undefined}
      secondaryActions={[{ label: tList("clear_all_conditions"), onClick: () => onQueryChange(clearedTableQuery(query)) }]}
    />
  );

  // 我聘用的 opens on 在用; one line says how many others there are, and opens them. A half with nothing to open is left
  // out, and each half is a button in accent text (ghost), so it reads as something to press.
  const hiredLine = (() => {
    if (view !== "hired" || loading || query.status !== defaultTableQuery("hired").status) return null;
    const counts = statusCounts(base, view);
    if (!counts.unavailable && !counts.disabled) return null;
    return (
      <p className="am-mt-footnote">
        {counts.unavailable ? <Button variant="ghost" size="sm" onClick={() => set({ status: "unavailable" })}>{tList("hired_others_unavailable", { count: counts.unavailable })}</Button> : null}
        {counts.unavailable && counts.disabled ? <span aria-hidden="true"> · </span> : null}
        {counts.disabled ? <Button variant="ghost" size="sm" onClick={() => set({ status: "disabled" })}>{tList("hired_others_disabled", { count: counts.disabled })}</Button> : null}
      </p>
    );
  })();

  // A tab with no Agents at all shows its first-run message without a toolbar to filter nothing.
  const emptyTab = loaded && !loading && !error && baseCount === 0;
  let body: ReactNode;
  if (loading) {
    body = <div aria-hidden="true">{[0, 1, 2].map((value) => <div key={value} className="am-management-row am-skeleton" />)}</div>;
  } else if (emptyTab) {
    body = onlyArchived ? <EmptyState layout="inline" title={tList("created_none_active")} /> : emptyState;
  } else if (!loaded) {
    body = null;
  } else if (phone) {
    body = shown === 0 ? emptyFiltered : (
      <ListRows label={tableLabel}>
        {archivedView
          ? archivedRows.map((item) => (
            <ListRow
              key={item.agent_id}
              leading={<Mark identity={`${item.agent_id}:${item.display_name}`} name={item.display_name} />}
              title={item.display_name}
              subtitle={t("release_archived_at", { date: listDate(item.archived_at)?.label ?? "—" })}
              meta={tList("version_value", { version: item.release_sequence })}
              onOpen={() => host.onOpen(archivedPath(item))}
              openLabel={`${t("release_review_and_restore")} ${item.display_name}`}
            />
          ))
          : rows.map((item) => <PhoneRow key={item.agent_id} item={item} host={host} rowActions={rowActions} ownerLabel={ownerLabel} />)}
      </ListRows>
    );
  } else {
    body = (
      <Table label={tableLabel} className="am-mt-table">
        <thead>
          <tr>
            {selectable ? <TableSelectAllCell ref={headerRef} state={selection.pageState} onToggle={selection.togglePage} label={tList("select_all_rows")} disabled={rows.length === 0} /> : null}
            {header.map((cell) => cell.node)}
            <th scope="col" className="ui-table-actions"><span className="sr-only">{tList("col_actions")}</span></th>
          </tr>
        </thead>
        <tbody>
          {shown === 0 ? (
            <tr className="am-mt-empty-row"><td colSpan={columnCount}>{emptyFiltered}</td></tr>
          ) : archivedView ? archivedRows.map((item) => (
            <TableRow key={item.agent_id} href={archivedPath(item)} data-agent-id={item.agent_id}>
              <td><NameCell name={item.display_name} summary={item.summary} identity={`${item.agent_id}:${item.display_name}`} path={archivedPath(item)} onNavigate={host.onNavigate} /></td>
              <td className="am-mt-meta">{tList("version_value", { version: item.release_sequence })}</td>
              <td className="am-mt-meta">{listDate(item.archived_at)?.label ?? "—"}</td>
              <TableActionsCell>
                <ButtonLink href={archivedPath(item)} aria-label={`${t("release_review_and_restore")} ${item.display_name}`}>{t("release_review_and_restore")}</ButtonLink>
              </TableActionsCell>
            </TableRow>
          )) : rows.map((item) => {
            const name = displayName(item);
            const path = catalogPath(item, view);
            const checked = selection.isSelected(item.agent_id);
            return (
              <TableRow key={item.agent_id} href={path ?? undefined} data-agent-id={item.agent_id} className={checked ? "is-selected" : undefined}>
                {selectable ? <TableSelectCell checked={checked} onChange={() => selection.toggle(item.agent_id)} label={tList("select_row", { name })} /> : null}
                <td><NameCell name={name} summary={summary(item)} identity={`${item.agent_id}:${name}`} path={path} onNavigate={host.onNavigate} /></td>
                {catalogCells(item)}
                <TableActionsCell><CatalogActions item={item} host={host} phone={false} rowActions={rowActions} /></TableActionsCell>
              </TableRow>
            );
          })}
        </tbody>
      </Table>
    );
  }

  return (
    <section className="am-mt" aria-busy={loading || backgroundLoading || undefined} data-view={view}>
      <h2 className="sr-only" ref={headingRef} tabIndex={-1}>{tableLabel}</h2>
      {before}
      {emptyTab ? (toolbarEnd ? <div className="am-mt-toolbar-row am-mt-toolbar-row--end">{toolbarEnd}</div> : null) : toolbarRow}
      {!selecting && !emptyTab ? <ActiveFilterChips filters={conditions} minimum={query.only ? 1 : 2} onClearAll={() => onQueryChange(clearedTableQuery(query))} /> : null}
      {capped ? <p className="am-mt-note" role="status">{tList("search_capped", { count: CREATED_SEARCH_ROW_CAP })}</p> : null}
      {body}
      {hiredLine}
      {after}
    </section>
  );
}

/**
 * 团队智能体: the overview's numbers (the same count as `agentDashboardCounts`) over the tab's rows, once every page is
 * loaded, and 查看概览 › when the viewer may open the overview.
 */
export function TeamAgentsSummary({ rows, complete, overviewHref }: {
  rows: readonly AgentCatalogItem[];
  /** Every page of the team view is loaded, so the numbers are the whole Team's. */
  complete: boolean;
  /** The overview, carrying this tab as its back link; null when the viewer may not open it. */
  overviewHref: string | null;
}) {
  const tList = useTranslations("agent_list_v2");
  const counts = agentDashboardCounts(rows);
  if (!complete && !overviewHref) return null;
  return (
    <p className="am-mt-summary">
      {complete ? <span>{tList.rich("team_summary", { count: counts.total, defaults: counts.defaults, blocked: counts.blocked, b: (chunks) => <b>{chunks}</b> })}</span> : null}
      {complete && overviewHref ? <span aria-hidden="true">·</span> : null}
      {overviewHref ? <AppLink href={overviewHref}>{tList("team_summary_overview")}</AppLink> : null}
    </p>
  );
}

function PhoneRow({ item, host, rowActions, ownerLabel }: {
  item: AgentCatalogItem;
  host: ManageTableHost;
  rowActions: ReturnType<typeof useRowActions>;
  ownerLabel: (item: AgentCatalogItem) => string;
}) {
  const tList = useTranslations("agent_list_v2");
  const t = useTranslations("agents_marketplace");
  const listDate = useListDate();
  const { displayName, summary } = useAgentListingText();
  const reason = useAvailabilityReason(item);
  const name = displayName(item);
  const view = host.view;
  const status = view === "shared" ? null : rowStatus(item, view);
  const path = catalogPath(item, view);
  const updated = listDate(item.updated_label?.at)?.label;
  const shared = view === "shared" ? hiredState(item) : null;
  return (
    <ListRow
      leading={<Mark identity={`${item.agent_id}:${name}`} name={name} />}
      title={name}
      subtitle={status === "unavailable" && reason ? reasonText(t, reason.shortKey, reason.values) : summary(item)}
      meta={view === "created" ? (updated ? tList("updated", { date: updated }) : null) : ownerLabel(item)}
      status={status === "unavailable" ? <Badge tone="warning" size="sm">{tList("status_unavailable")}</Badge>
        : status === "disabled" ? <Badge tone="neutral" size="sm">{tList("status_disabled")}</Badge>
          : shared && shared !== "not_hired" ? <Badge tone={shared === "hired" ? "positive" : "neutral"} size="sm">{tList(`hired_state_${shared}`)}</Badge> : null}
      actions={<CatalogActions item={item} host={host} phone rowActions={rowActions} />}
      onOpen={path ? () => host.onOpen(path) : undefined}
      openLabel={name}
    />
  );
}

/** 没建完的草稿: one compact row per draft, with where it was started, when it was saved and when it expires. */
export function CreatedDraftStrip({ drafts, busyDraftId, onNavigate, onDelete }: {
  drafts: readonly SubagentDraftListItem[];
  busyDraftId: string | null;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
  onDelete: (draft: SubagentDraftListItem, trigger: HTMLElement) => void;
}) {
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  const locale = useLocale();
  const listDate = useListDate();
  return (
    <section className="am-mt-drafts" aria-labelledby="am-mt-drafts-heading">
      <h2 id="am-mt-drafts-heading">{tList("drafts_strip_heading")} <span>· {drafts.length}</span></h2>
      <ul>
        {drafts.map((draft) => {
          const path = `/?agent_draft=${encodeURIComponent(draft.draft_id)}`;
          const title = draft.title || t("drafts_untitled");
          const expires = formatDateTime(draft.expires_at, locale, { dateStyle: "medium", timeStyle: "short" });
          return <li key={draft.draft_id}>
            {/* A draft has no name yet (「未命名草稿」 or its purpose sentence), so its mark is a draft icon, not initials. */}
            <span className="am-mt-mark am-mt-mark--draft" aria-hidden="true"><LucideGlyph icon={FilePenLine} size={14} /></span>
            <span className="am-mt-draft-text">
              <span className="am-mt-name-title" title={title}>{title}</span>
              <span className="am-mt-meta">
                {" · "}{tList(draft.source_mode === "manual" ? "draft_source_form" : "draft_source_chat")}
                {" · "}{tList("draft_saved", { date: listDate(draft.updated_at)?.label ?? "—" })}
                {expires ? <>{" · "}{tList("draft_expires_at", { date: expires })}</> : null}
              </span>
            </span>
            <Button variant="plain" disabled={busyDraftId !== null} loading={busyDraftId === draft.draft_id}
              aria-label={tList("draft_delete_named", { name: title })} onClick={(event) => onDelete(draft, event.currentTarget)}>
              {busyDraftId === draft.draft_id ? tList("draft_deleting") : tList("draft_delete")}
            </Button>
            <ButtonLink href={path} aria-label={tList("draft_continue_named", { name: title })} onClick={(event) => onNavigate(event, path)}>{tList("draft_continue")}</ButtonLink>
          </li>;
        })}
      </ul>
    </section>
  );
}
