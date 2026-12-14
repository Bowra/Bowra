"use client";

/**
 * The Results list (results pane redesign §5): the pane's home, one list for every result of the conversation.
 * Without search or filters it is cut into sections from the explorer query's group-major order (report, recently
 * viewed, document drafts, deliverables, evidence → data, code and runs, input files), with each section's total from
 * `group_counts`; a section's "Show all" applies its type filter. Any search or filter shows one flat, paged list.
 */

import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import clsx from "clsx";
import { useLocale, useTranslations } from "next-intl";
import {
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  X as LucideX,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { LucideGlyph } from "@/components/icon-refresh";
import { ActiveFilterChips, type ActiveFilter } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { FilterMenuButton, type FilterMenuOption } from "@/components/ui/filter-menu-button";
import { useListDate } from "@/components/ui/list-time";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { fileExtensionLabel, fileTypeIcon } from "@/lib/file-type-icon";
import { formatByteSize } from "@/lib/format";
import {
  resultItemMatchesKey,
  type ResultItemDTO,
  type ResultsApiErrorCode,
  type ResultsFiltersDTO,
  type ResultsQueryResponse,
} from "@/lib/results-api";
import {
  RESULTS_LIST_DEFAULT_FILTERS as DEFAULT_FILTERS,
  buildResultsListRows,
  resultsListConditionsActive,
  resultsListType,
  toggleResultsListSection,
  withResultsListType,
  type ResultsListEvidenceGroup,
  type ResultsListRow,
  type ResultsListScope,
  type ResultsListSection,
  type ResultsListType,
} from "@/lib/results-list-model";
import { resultDisplayTitle } from "@/lib/results-workspace-model";
import type { ResultsCompletedView } from "@/lib/use-results-query";

import styles from "./results-list.module.css";

const SEARCH_LIMIT = 120;

type Props = {
  anchor: { key: string; offset_px: number } | null;
  checkingChanges: boolean;
  completedView: ResultsCompletedView | null;
  /** The object the reader came from or last opened; its rows are marked current. */
  currentKey: string | null;
  /** Document drafts of this conversation (the page's own list), shown as their own section. */
  documentDrafts?: ReactNode;
  entryId: string;
  error: ResultsApiErrorCode | null;
  errorDirection: "base" | "next" | "previous" | null;
  expandedGroups: readonly string[];
  filters: ResultsFiltersDTO;
  focusKey: string | null;
  groupCounts: ResultsQueryResponse["group_counts"] | null;
  hasMore: boolean;
  hasPrevious: boolean;
  /** The conversation has a report: Evidence starts closed and "Used in this report" can be offered. */
  hasReport: boolean;
  items: readonly ResultItemDTO[];
  loading: boolean;
  loadingMore: boolean;
  loadingPrevious: boolean;
  newResultsCount: number | null;
  projectionChanged: boolean;
  projectionStatus: ResultsQueryResponse["projection_status"] | null;
  query: string;
  /** Recently viewed objects, newest first, already resolved to their entries. */
  recentItems: readonly ResultItemDTO[];
  onAcceptChanges: () => void;
  onAnchorChange: (anchor: { key: string; offset_px: number } | null) => void;
  onExpandedGroupsChange: (groups: string[]) => void;
  onFiltersChange: (filters: ResultsFiltersDTO) => void;
  onFocusKeyChange: (key: string | null) => void;
  onLoadNext: () => void;
  onLoadPrevious: () => void;
  onQueryChange: (query: string) => void;
  onRetry: () => void;
  /** `rowKey` names the row that was opened (an object can show in Recently viewed and in its group). */
  onSelect: (item: ResultItemDTO, rowKey: string) => void;
};

export function ResultsList(props: Props) {
  const {
    anchor,
    checkingChanges,
    completedView,
    currentKey,
    documentDrafts,
    entryId,
    error,
    errorDirection,
    expandedGroups,
    filters,
    focusKey,
    groupCounts,
    hasMore,
    hasPrevious,
    hasReport,
    items,
    loading,
    loadingMore,
    loadingPrevious,
    newResultsCount,
    projectionChanged,
    projectionStatus,
    query,
    recentItems,
    onAcceptChanges,
    onAnchorChange,
    onExpandedGroupsChange,
    onFiltersChange,
    onFocusKeyChange,
    onLoadNext,
    onLoadPrevious,
    onQueryChange,
    onRetry,
    onSelect,
  } = props;
  const t = useTranslations("results_workspace");
  const locale = useLocale();
  const listDate = useListDate();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const anchorTimerRef = useRef<number | null>(null);
  const restoredEntryRef = useRef<string | null>(null);
  const [draftQuery, setDraftQuery] = useState(query);
  useEffect(() => {
    if (!composingRef.current) setDraftQuery(query);
  }, [query]);

  const displayedFilters = completedView?.filters ?? DEFAULT_FILTERS;
  const displayedQuery = completedView?.query ?? "";
  const conditionsDiffer = displayedQuery !== query.trim()
    || resultsListType(displayedFilters) !== resultsListType(filters)
    || displayedFilters.lens !== filters.lens
    || (displayedFilters.turn_id ?? null) !== (filters.turn_id ?? null);
  const flat = resultsListConditionsActive(displayedQuery, displayedFilters);
  const conditionsActive = resultsListConditionsActive(query, filters);
  const rows = useMemo(() => buildResultsListRows({
    expandedGroups,
    flat,
    groupCounts,
    hasDrafts: Boolean(documentDrafts),
    hasReport,
    items,
    recentItems: flat ? [] : recentItems,
  }), [documentDrafts, expandedGroups, flat, groupCounts, hasReport, items, recentItems]);
  const currentRowKeys = useMemo(() => new Set(
    rows.flatMap((row) => row.kind === "item" && currentKey && resultItemMatchesKey(row.item, currentKey) ? [row.key] : []),
  ), [currentKey, rows]);
  const forcedIndexes = useMemo(() => {
    const keys = new Set([...currentRowKeys, ...(focusKey ? [focusKey] : [])]);
    return rows.flatMap((row, index) => (keys.has(row.key) ? [index] : []));
  }, [currentRowKeys, focusKey, rows]);
  const rangeExtractor = useCallback((range: Range) => (
    [...new Set([...defaultRangeExtractor(range), ...forcedIndexes])].sort((a, b) => a - b)
  ), [forcedIndexes]);
  const virtual = rows.length >= 60;
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    estimateSize: (index) => estimateRowSize(rows[index]),
    getItemKey: (index) => rows[index]?.key ?? index,
    getScrollElement: () => scrollerRef.current,
    initialRect: { height: 600, width: 0 },
    overscan: 8,
    rangeExtractor,
  });

  // Returning to this list entry restores where the reader was and the row they opened.
  useEffect(() => {
    if (restoredEntryRef.current === entryId) return;
    const target = anchor?.key ?? focusKey;
    const index = target ? rows.findIndex((row) => row.key === target) : -1;
    if (target && index < 0 && loading) return;
    restoredEntryRef.current = entryId;
    if (index < 0) return;
    // Not cancelled when the rows change: the restore runs once per list entry.
    requestAnimationFrame(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      if (anchor) {
        if (virtual) virtualizer.scrollToIndex(index, { align: "start" });
        else scroller.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(anchor.key)}"]`)?.scrollIntoView({ block: "start" });
        scroller.scrollTop += anchor.offset_px;
      }
      const active = document.activeElement;
      if (focusKey && (!active || active === document.body || !active.isConnected)) {
        scroller.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(focusKey)}"] button`)?.focus({ preventScroll: true });
      }
    });
  }, [anchor, entryId, focusKey, loading, rows, virtual, virtualizer]);

  // A new search or filter starts at the top.
  const viewKey = `${displayedQuery}\n${resultsListType(displayedFilters)}\n${displayedFilters.lens}\n${displayedFilters.turn_id ?? ""}`;
  const viewKeyRef = useRef(viewKey);
  useEffect(() => {
    if (viewKeyRef.current === viewKey) return;
    viewKeyRef.current = viewKey;
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [viewKey]);

  const captureAnchor = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const top = scroller.getBoundingClientRect().top;
    const visible = Array.from(scroller.querySelectorAll<HTMLElement>("[data-anchor-key]"))
      .find((element) => element.getBoundingClientRect().bottom > top);
    const key = visible?.dataset.anchorKey;
    onAnchorChange(key
      ? { key, offset_px: Math.round((visible?.getBoundingClientRect().top ?? top) - top) }
      : null);
  }, [onAnchorChange]);
  useEffect(() => () => {
    if (anchorTimerRef.current !== null) window.clearTimeout(anchorTimerRef.current);
  }, []);
  const scheduleAnchor = () => {
    if (anchorTimerRef.current !== null) window.clearTimeout(anchorTimerRef.current);
    anchorTimerRef.current = window.setTimeout(() => {
      anchorTimerRef.current = null;
      captureAnchor();
    }, 120);
  };

  const commitQuery = (value: string) => onQueryChange(truncateCodePoints(value, SEARCH_LIMIT));
  const clearSearch = () => {
    setDraftQuery("");
    onQueryChange("");
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  const clearAll = () => {
    setDraftQuery("");
    onQueryChange("");
    onFiltersChange({ ...DEFAULT_FILTERS });
  };
  const listType = resultsListType(filters);
  const scopeValue: ResultsListScope = filters.lens === "current_report" ? "current_report" : "all";
  const reportRelations = projectionStatus?.report_relations;
  const typeOptions: Array<FilterMenuOption<ResultsListType>> = [
    { value: "all", label: t("explorer_all") },
    { value: "deliverables", label: t("deliverables") },
    { value: "evidence", label: t("list_type_evidence_all") },
    { value: "data", label: t("data") },
    { value: "code", label: t("code") },
    { value: "input", label: t("input_files") },
    ...(projectionStatus?.execution_relations === "ready"
      ? [{ value: "technical" as const, label: t("explorer_technical") }]
      : []),
  ];
  const scopeOffered = hasReport && reportRelations !== undefined && reportRelations !== "unavailable";
  const scopeOptions: Array<FilterMenuOption<ResultsListScope>> = [
    { value: "all", label: t("explorer_all") },
    { value: "current_report", label: t("explorer_current_report"), disabled: reportRelations !== "ready" },
  ];
  const typeLabel = typeOptions.find((option) => option.value === listType)?.label ?? t("explorer_all");
  const activeFilters: ActiveFilter[] = [
    ...(listType !== "all" ? [{
      key: "type",
      label: t("list_type_value", { value: typeLabel }),
      onRemove: () => onFiltersChange(withResultsListType(filters, "all")),
    }] : []),
    ...(scopeValue !== "all" ? [{
      key: "scope",
      label: t("list_scope_value", { value: t("explorer_current_report") }),
      onRemove: () => onFiltersChange({ ...filters, lens: "all" }),
    }] : []),
    ...(filters.turn_id ? [{
      key: "turn",
      label: t("explorer_turn_files"),
      onRemove: () => onFiltersChange({ ...filters, turn_id: null }),
    }] : []),
  ];

  const toggleSection = (section: "recent" | "deliverables" | "evidence", expanded: boolean) => {
    onExpandedGroupsChange(toggleResultsListSection(expandedGroups, section, !expanded));
  };
  const select = (item: ResultItemDTO, rowKey: string) => {
    if (anchorTimerRef.current !== null) {
      window.clearTimeout(anchorTimerRef.current);
      anchorTimerRef.current = null;
    }
    captureAnchor();
    onSelect(item, rowKey);
  };
  // Up/Down/Home/End move between the list's controls; Enter and Space open the focused one.
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const targets = Array.from(scroller.querySelectorAll<HTMLElement>("[data-list-nav]"));
    if (targets.length === 0) return;
    event.preventDefault();
    const index = targets.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Home" || event.key === "End") {
      if (virtual) virtualizer.scrollToIndex(event.key === "Home" ? 0 : rows.length - 1);
      requestAnimationFrame(() => {
        const next = Array.from(scroller.querySelectorAll<HTMLElement>("[data-list-nav]"));
        (event.key === "Home" ? next[0] : next[next.length - 1])?.focus();
      });
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = targets[index < 0 ? 0 : Math.min(targets.length - 1, Math.max(0, index + step))];
    // Focusing scrolls the row into view.
    next?.focus();
  };

  const sectionTitle = (section: ResultsListSection) => {
    switch (section) {
      case "report": return t("report");
      case "recent": return t("quick_group_recent");
      case "deliverables": return t("deliverables");
      default: return t("evidence");
    }
  };
  const groupTitle = (group: ResultsListEvidenceGroup) => (
    group === "data" ? t("data") : group === "code" ? t("code") : t("input_files")
  );
  const itemMeta = (item: ResultItemDTO): string => {
    if (item.object_type === "report") {
      const editable = item.capabilities.includes("edit_report");
      return [
        t(editable ? "report_meta" : "report_readonly_meta"),
        listDate(item.display_context.occurred_at)?.label,
      ].filter(Boolean).join(" · ");
    }
    if (item.object_type === "code") {
      // The title already says "Code and runs"; the meta says which run and when, as report rows do.
      return [item.execution?.label ?? null, listDate(item.display_context.occurred_at)?.label]
        .filter(Boolean).join(" · ");
    }
    const context = item.display_context;
    const format = fileExtensionLabel(item.title);
    const size = item.artifact_metadata?.size ? formatByteSize(item.artifact_metadata.size, locale) : "";
    const duplicate = context.duplicate_ordinal && context.duplicate_count
      ? t("quick_duplicate", { ordinal: context.duplicate_ordinal, count: context.duplicate_count })
      : null;
    const version = item.lineage && item.lineage.count > 1
      ? t("file_version_label", { number: item.lineage.number })
      : null;
    return [
      format,
      size,
      context.execution_label,
      duplicate,
      version,
      listDate(context.occurred_at)?.label,
    ].filter(Boolean).join(" · ");
  };

  const renderRow = (row: ResultsListRow) => {
    if (row.kind === "heading") {
      return (
        <div className={styles.heading} role="heading" aria-level={3}>
          {row.collapsible ? (
            <button
              type="button"
              className={styles.headingButton}
              aria-expanded={row.expanded}
              data-list-nav
              onClick={() => toggleSection(row.section as "recent" | "deliverables" | "evidence", row.expanded)}
            >
              <LucideGlyph icon={row.expanded ? ChevronDown : ChevronRight} size={14} aria-hidden="true" />
              <span>{sectionTitle(row.section)}</span>
              {row.count !== null ? <span className={styles.count}>{row.count}</span> : null}
            </button>
          ) : (
            <span className={styles.headingLabel}>{sectionTitle(row.section)}</span>
          )}
        </div>
      );
    }
    if (row.kind === "subheading") {
      return (
        <div className={styles.subheading} role="heading" aria-level={4}>
          <strong>{groupTitle(row.group)}</strong>
          <span>{row.count}</span>
        </div>
      );
    }
    if (row.kind === "show-all") {
      return (
        <div className={styles.more}>
          <Button
            variant="ghost"
            size="sm"
            data-list-nav
            onClick={() => onFiltersChange(withResultsListType(filters, row.type))}
          >
            {t("list_show_all", { count: row.total })}
          </Button>
        </div>
      );
    }
    if (row.kind === "drafts") return <div>{documentDrafts}</div>;
    const item = row.item;
    const current = currentRowKeys.has(row.key);
    const usedInReport = item.relation_roles.some((role) => role.startsWith("report_"));
    return (
      <div role="listitem" data-row-key={row.key} data-anchor-key={row.key} data-result-key={item.key}>
        <button
          type="button"
          className={clsx(styles.row, { [styles.current]: current })}
          aria-current={current ? "true" : undefined}
          data-list-nav
          onClick={() => select(item, row.key)}
          onFocus={() => onFocusKeyChange(row.key)}
        >
          <span className={styles.icon} aria-hidden="true">
            <LucideGlyph icon={itemIcon(item)} size={16} aria-hidden="true" />
          </span>
          <span className={styles.text}>
            <span className={styles.title}>{resultDisplayTitle(item, t("code"), t("report"))}</span>
            <span className={styles.meta}>{itemMeta(item)}</span>
          </span>
          <span className={styles.tail}>
            {usedInReport ? <Badge tone="outline" size="sm">{t("list_used_in_report")}</Badge> : null}
          </span>
        </button>
      </div>
    );
  };

  const initialLoading = loading && items.length === 0 && !error;
  const initialError = Boolean(error) && items.length === 0;
  const empty = !loading && !error && items.length === 0 && !documentDrafts;
  const changeAvailable = projectionChanged || (newResultsCount ?? 0) > 0;
  const errorText = error === "results_artifact_contract_unsupported"
    ? t("artifact_contract_unsupported")
    : t("quick_error");

  const measured = virtual ? virtualizer.getVirtualItems() : [];
  let body: ReactNode;
  if (initialLoading) {
    body = <LoadingSkeleton rows={4} label={t("list_loading")} />;
  } else if (initialError) {
    body = (
      <EmptyState
        kind="error"
        layout="list"
        title={errorText}
        primaryAction={{ label: t("list_retry"), onClick: onRetry }}
        // Outside the alert, so the announcement is only the error.
        aside={
          <CopyButton
            appearance="text"
            label={t("list_copy_diagnostics")}
            fallbackPrompt={t("list_copy_diagnostics")}
            text={() => `results ${error ?? "unknown"} · ${new Date().toISOString()}`}
          />
        }
      />
    );
  } else if (empty) {
    const query = displayedQuery.trim();
    const conditions =
      resultsListType(displayedFilters) !== "all" || displayedFilters.lens !== "all" || Boolean(displayedFilters.turn_id);
    body = (
      <EmptyState
        kind={flat ? "no-match" : "empty"}
        layout="list"
        // A search or filter that found nothing is announced; an empty conversation is not.
        announce={flat ? "polite" : "off"}
        title={query ? t("quick_no_match_hint", { query }) : flat ? t("search_empty") : t("results_empty")}
        body={flat ? undefined : t("list_empty_hint")}
        secondaryActions={
          flat
            ? [
                ...(query ? [{ label: t("quick_clear_search"), onClick: clearSearch }] : []),
                ...(conditions ? [{ label: t("explorer_clear_conditions"), onClick: clearAll }] : []),
              ]
            : undefined
        }
      />
    );
  } else if (virtual) {
    const rendered = measured.length > 0 ? measured : fallbackVirtualRows(rows, forcedIndexes);
    body = (
      <div
        className={styles.virtual}
        style={{ height: measured.length > 0 ? virtualizer.getTotalSize() : rows.reduce((sum, row) => sum + estimateRowSize(row), 0) }}
      >
        {rendered.map((virtualRow) => {
          const row = rows[virtualRow.index];
          return row ? (
            <div
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className={styles.virtualRow}
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              {renderRow(row)}
            </div>
          ) : null;
        })}
      </div>
    );
  } else {
    body = rows.map((row) => <div key={row.key}>{renderRow(row)}</div>);
  }

  // Part of the list did not load while the rest stays: a condition of the list, polite like the status it replaced.
  const pageError = error && !initialError ? (
    <div className={styles.pageError}>
      <Banner
        tone="error"
        layout="inline"
        announce="polite"
        actions={<Button size="sm" variant="ghost" onClick={onRetry}>{t("list_retry")}</Button>}
      >
        {error === "results_artifact_contract_unsupported" ? t("artifact_contract_unsupported") : t("explorer_page_error")}
      </Banner>
    </div>
  ) : null;

  return (
    <section className={styles.root} aria-label={t("explorer_results")}>
      <div className={styles.tools}>
        <SearchField
          ref={searchRef}
          className={styles.search}
          label={t("search_results")}
          value={draftQuery}
          onChange={(value) => {
            const next = composingRef.current ? value : truncateCodePoints(value, SEARCH_LIMIT);
            setDraftQuery(next);
            if (!composingRef.current) commitQuery(next);
          }}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(value) => {
            composingRef.current = false;
            const next = truncateCodePoints(value, SEARCH_LIMIT);
            setDraftQuery(next);
            commitQuery(next);
          }}
        />
        <FilterMenuButton
          value={listType}
          options={typeOptions}
          onChange={(type) => onFiltersChange(withResultsListType(filters, type))}
          format={(value) => t("list_type_value", { value })}
          menuLabel={t("list_type_menu")}
          active={listType !== "all"}
        />
        {scopeOffered ? (
          <FilterMenuButton
            value={scopeValue}
            options={scopeOptions}
            onChange={(scope) => onFiltersChange({ ...filters, lens: scope })}
            format={(value) => t("list_scope_value", { value })}
            menuLabel={t("list_scope_menu")}
            active={scopeValue !== "all"}
          />
        ) : null}
        {filters.turn_id && activeFilters.length < 2 ? (
          <button
            type="button"
            className={styles.turn}
            aria-label={t("explorer_turn_files_clear")}
            aria-busy={loading && (displayedFilters.turn_id ?? null) !== filters.turn_id}
            onClick={() => onFiltersChange({ ...filters, turn_id: null })}
          >
            <span>{t("explorer_turn_files")}</span>
            <LucideGlyph icon={LucideX} size={12} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <ActiveFilterChips
        className={styles.chips}
        filters={activeFilters}
        onClearAll={clearAll}
      />
      {changeAvailable ? (
        <div className={styles.notice} role="status">
          <span className={styles.dot} aria-hidden="true" />
          <span>{projectionChanged
            ? t("explorer_projection_changed")
            : t("explorer_new_results", { count: newResultsCount ?? 0 })}</span>
          <Button size="sm" variant="ghost" onClick={onAcceptChanges}>{t("explorer_refresh")}</Button>
        </div>
      ) : null}
      {projectionStatus?.delivery_evidence === "unavailable" && (
        <Banner tone="warning">{t("delivery_unavailable")}</Banner>
      )}
      {conditionsDiffer && completedView ? (
        <p className={styles.status} role="status">
          {t(loading ? "explorer_query_pending" : "explorer_query_failed", {
            target: conditionsSummary(filters, query, t, typeOptions),
          })}
        </p>
      ) : checkingChanges ? (
        <p className={styles.status} role="status">{t("explorer_checking")}</p>
      ) : null}
      {hasPrevious && !(error && errorDirection === "previous") ? (
        <div className={styles.page}>
          <Button size="sm" variant="ghost" loading={loadingPrevious} disabled={loading || loadingMore || loadingPrevious || conditionsDiffer} onClick={onLoadPrevious}>
            {loadingPrevious ? t("list_loading_more") : t("explorer_load_previous")}
          </Button>
        </div>
      ) : null}
      {errorDirection === "previous" ? pageError : null}
      <div
        ref={scrollerRef}
        className={styles.scroll}
        role="list"
        aria-label={t("explorer_results")}
        aria-busy={loading}
        onScroll={scheduleAnchor}
        onKeyDown={onListKeyDown}
      >
        {body}
        {flat && hasMore && !error ? (
          <div className={styles.page}>
            <Button size="sm" variant="ghost" loading={loadingMore} disabled={loading || loadingMore || loadingPrevious || conditionsDiffer} onClick={onLoadNext}>
              {loadingMore ? t("list_loading_more") : t("list_load_more")}
            </Button>
          </div>
        ) : null}
      </div>
      {errorDirection !== "previous" ? pageError : null}
    </section>
  );
}

function conditionsSummary(
  filters: ResultsFiltersDTO,
  query: string,
  t: ReturnType<typeof useTranslations>,
  typeOptions: ReadonlyArray<FilterMenuOption<ResultsListType>>,
): string {
  const type = resultsListType(filters);
  return [
    type !== "all" ? typeOptions.find((option) => option.value === type)?.label ?? null : null,
    filters.lens !== "all" ? t("explorer_current_report") : null,
    filters.turn_id ? t("explorer_turn_files") : null,
    query.trim() ? `“${query.trim()}”` : null,
  ].filter(Boolean).join(" · ") || t("explorer_all");
}

function itemIcon(item: ResultItemDTO): LucideIcon {
  if (item.object_type === "report") return FileText;
  if (item.object_type === "code") return Code2;
  return fileTypeIcon(item.title, item.artifact_metadata?.mime ?? "");
}

function estimateRowSize(row: ResultsListRow | undefined): number {
  if (!row) return 44;
  if (row.kind === "heading") return 38;
  if (row.kind === "subheading" || row.kind === "show-all") return 32;
  if (row.kind === "drafts") return 120;
  return 44;
}

function fallbackVirtualRows(rows: readonly ResultsListRow[], forced: readonly number[]) {
  const indexes = [...new Set([...Array.from({ length: Math.min(rows.length, 14) }, (_, index) => index), ...forced])]
    .sort((a, b) => a - b);
  const starts = rows.reduce<number[]>((positions, row, index) => {
    positions[index + 1] = positions[index] + estimateRowSize(row);
    return positions;
  }, [0]);
  return indexes.map((index) => ({ index, start: starts[index] }));
}

function truncateCodePoints(value: string, limit: number): string {
  return Array.from(value).slice(0, limit).join("");
}
