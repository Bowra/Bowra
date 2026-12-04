import type { AgentArchivedItem, AgentCatalogItem, AgentManagementItem, AgentManagementView } from "./agents-api";

/**
 * My Agents tables behind FEATURE_AGENT_RELEASE_BAR (design canvas-1129 MineTable / MineTabs): every tab is one
 * table over the rows loaded in the background (up to 500), searched, filtered and sorted in the browser.
 */

/** The table loads the remaining pages in the background, up to this many rows (decision SD2). */
export const CREATED_SEARCH_ROW_CAP = 500;

export type RowException = "disabled" | "unavailable" | "archived_by_owner" | null;

export function isCatalogRow(item: AgentManagementItem): item is AgentCatalogItem {
  return item.kind !== "agent_archived_management_item";
}

export function isArchivedRow(item: AgentManagementItem): item is AgentArchivedItem {
  return item.kind === "agent_archived_management_item";
}

/** The one exception a row states; rows that work state none. */
export function rowException(item: AgentCatalogItem, view: "created" | "hired" | "shared"): RowException {
  if (item.assignment.status === "personal_disabled" || item.availability.public_reason === "personally_disabled") return "disabled";
  if (view === "hired" && item.lifecycle_state === "archived") return "archived_by_owner";
  if (item.availability.runnable) return null;
  // An Agent the viewer has not added (or removed) is not broken: its own button says what to do.
  const reason = item.availability.public_reason;
  if (reason === "not_hired" || item.assignment.status === "not_hired" || item.assignment.status === "removed") return null;
  return "unavailable";
}

/** Archived Agents listed under 我创建的 (the server includes them there); they move to one pointer line. */
export function archivedCreatedCount(items: readonly AgentManagementItem[]): number {
  return items.filter((item) => isCatalogRow(item) && item.lifecycle_state === "archived").length;
}

/** The 状态 column: three states only (在用 / 已停用 / 用不了). */
export type ManageRowStatus = "active" | "disabled" | "unavailable";
/** 分享给我的 › 我聘用了吗. */
export type HiredState = "not_hired" | "hired" | "disabled";
/** 我创建的 › 版本 filter: a release awaiting review, never released, released. */
export type VersionState = "pending" | "unreleased" | "released";
export type ManageSortKey = "name" | "updated" | "archived";
export type SortDirection = "ascending" | "descending";

export interface ManageTableQuery {
  query: string;
  status: "all" | ManageRowStatus;
  /** A capability id, or "all". */
  capability: string;
  /** A team tag id, or "all". */
  tag: string;
  version: "all" | VersionState;
  /** An owner key (`ownerKey`), or "all". */
  owner: string;
  hired: "all" | HiredState;
  teamDefault: "all" | "yes" | "no";
  /** 「只看没成功的」 after a bulk action: only these rows; null otherwise. */
  only: readonly string[] | null;
  sort: { key: ManageSortKey; direction: SortDirection };
}

const BASE_QUERY: Omit<ManageTableQuery, "sort"> = {
  query: "",
  status: "all",
  capability: "all",
  tag: "all",
  version: "all",
  owner: "all",
  hired: "all",
  teamDefault: "all",
  only: null,
};

/** Each tab's starting point: 我聘用的 shows the Agents in use; 我创建的 shows the latest changes first. */
export function defaultTableQuery(view: AgentManagementView): ManageTableQuery {
  if (view === "created") return { ...BASE_QUERY, sort: { key: "updated", direction: "descending" } };
  if (view === "archived") return { ...BASE_QUERY, sort: { key: "archived", direction: "descending" } };
  if (view === "hired") return { ...BASE_QUERY, status: "active", sort: { key: "name", direction: "ascending" } };
  return { ...BASE_QUERY, sort: { key: "name", direction: "ascending" } };
}

/** Whether the conditions differ from the tab's default (search, filters, failed-only); the sort does not count. */
export function tableQueryNarrowed(query: ManageTableQuery, view: AgentManagementView): boolean {
  const base = defaultTableQuery(view);
  return query.query.trim() !== ""
    || query.status !== base.status
    || query.capability !== "all"
    || query.tag !== "all"
    || query.version !== "all"
    || query.owner !== "all"
    || query.hired !== "all"
    || query.teamDefault !== "all"
    || query.only !== null;
}

/** Every condition cleared (清除全部条件): nothing narrows the list, the sort stays. */
export function clearedTableQuery(query: ManageTableQuery): ManageTableQuery {
  return { ...BASE_QUERY, sort: query.sort };
}

function ownAgentOff(item: AgentCatalogItem): boolean {
  return item.assignment.status === "not_hired" || item.assignment.status === "removed";
}

export function rowStatus(item: AgentCatalogItem, view: AgentManagementView): ManageRowStatus {
  if (view === "team") {
    // The Team's view of the Agent itself, not the administrator's own use of it.
    return item.lifecycle_state === "archived" || rowException(item, "shared") === "unavailable" ? "unavailable" : "active";
  }
  const exception = rowException(item, view === "hired" ? "hired" : view === "shared" ? "shared" : "created");
  if (exception === "disabled") return "disabled";
  if (exception) return "unavailable";
  // The Owner took their own Agent off their list: off for them, like a pause.
  if (view === "created" && ownAgentOff(item)) return "disabled";
  return "active";
}

export function hiredState(item: AgentCatalogItem): HiredState {
  if (ownAgentOff(item)) return "not_hired";
  if (item.assignment.status === "personal_disabled") return "disabled";
  return "hired";
}

/** Owner filter key: the viewer, the product, or a team member. */
export function ownerKey(item: AgentCatalogItem): string {
  if (item.relationship === "owned") return "me";
  if (item.source.kind === "system") return "system";
  if (item.source.owner_user_id) return `user:${item.source.owner_user_id}`;
  return item.source.owner_label ? `label:${item.source.owner_label}` : "unknown";
}

/** A tab's rows before any condition: 我创建的 leaves archived Agents to their pointer line. */
export function viewRows(items: readonly AgentManagementItem[], view: AgentManagementView): AgentCatalogItem[] {
  const rows = items.filter(isCatalogRow);
  return view === "created" ? rows.filter((item) => item.lifecycle_state !== "archived") : rows;
}

export interface RowText {
  name: (item: AgentCatalogItem) => string;
  summary: (item: AgentCatalogItem) => string;
  /** The owner as the 所有者 column shows it (searched on 团队智能体). */
  owner: (item: AgentCatalogItem) => string;
  locale: string;
}

function normalized(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase();
}

function timeOf(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function directed(value: number, direction: SortDirection): number {
  return direction === "ascending" ? value : -value;
}

/** Search, conditions and sort of one tab, over its loaded rows. Names are the localized ones the row shows. */
export function filterTableRows(
  rows: readonly AgentCatalogItem[],
  query: ManageTableQuery,
  view: AgentManagementView,
  text: RowText,
): AgentCatalogItem[] {
  const needle = normalized(query.query.trim());
  const only = query.only ? new Set(query.only) : null;
  const matched = rows.filter((item) => {
    if (only && !only.has(item.agent_id)) return false;
    if (query.status !== "all" && rowStatus(item, view) !== query.status) return false;
    if (query.capability !== "all" && !item.capabilities.some((capability) => capability.id === query.capability)) return false;
    if (query.tag !== "all" && !(item.facets.team_tags ?? []).some((tag) => tag.id === query.tag)) return false;
    if (query.version !== "all") {
      // The three options overlap: a released Agent can also have a version awaiting review.
      const summary = item.release_summary;
      if (!summary) return false;
      if (query.version === "pending" && summary.pending_review_sequence === null) return false;
      if (query.version === "unreleased" && summary.release_sequence !== null) return false;
      if (query.version === "released" && summary.release_sequence === null) return false;
    }
    if (query.owner !== "all" && ownerKey(item) !== query.owner) return false;
    if (query.hired !== "all" && hiredState(item) !== query.hired) return false;
    if (query.teamDefault !== "all" && item.team_default.enabled !== (query.teamDefault === "yes")) return false;
    if (!needle) return true;
    return normalized(text.name(item)).includes(needle)
      || normalized(text.summary(item)).includes(needle)
      || (view === "team" && normalized(text.owner(item)).includes(needle));
  });
  const collator = new Intl.Collator(text.locale, { sensitivity: "base", numeric: true });
  const byName = (left: AgentCatalogItem, right: AgentCatalogItem) =>
    collator.compare(text.name(left), text.name(right)) || left.agent_id.localeCompare(right.agent_id);
  return [...matched].sort((left, right) => query.sort.key === "updated"
    ? directed(timeOf(left.updated_label?.at) - timeOf(right.updated_label?.at), query.sort.direction) || byName(left, right)
    : directed(byName(left, right), query.sort.direction));
}

/** 已归档: searched by name or summary, sorted by when it was archived (newest first by default) or by name. */
export function archivedTableRows(items: readonly AgentManagementItem[], query: ManageTableQuery, locale: string): AgentArchivedItem[] {
  const needle = normalized(query.query.trim());
  const rows = items.filter(isArchivedRow).filter((item) => !needle
    || normalized(item.display_name).includes(needle)
    || normalized(item.summary).includes(needle));
  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  const byName = (left: AgentArchivedItem, right: AgentArchivedItem) =>
    collator.compare(left.display_name, right.display_name) || left.agent_id.localeCompare(right.agent_id);
  return [...rows].sort((left, right) => query.sort.key === "archived"
    ? directed(timeOf(left.archived_at) - timeOf(right.archived_at), query.sort.direction) || byName(left, right)
    : directed(byName(left, right), query.sort.direction));
}

/** How many rows of a tab are in each state, whatever the status filter (the line under 我聘用的). */
export function statusCounts(rows: readonly AgentCatalogItem[], view: AgentManagementView): Record<ManageRowStatus, number> {
  const counts: Record<ManageRowStatus, number> = { active: 0, disabled: 0, unavailable: 0 };
  for (const item of rows) counts[rowStatus(item, view)] += 1;
  return counts;
}
