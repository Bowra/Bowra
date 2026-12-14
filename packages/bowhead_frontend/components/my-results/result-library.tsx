"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FileSpreadsheet, Presentation, FileText, FileImage, ScrollText } from "lucide-react";
import { appPath } from "@/lib/base-path";
import { useSpaceSelection } from "@/lib/use-space";
import { ReportStatusBadge } from "@/components/canvas/report-status";
import { useToastClearance } from "@/lib/toast-clearance";
import { useMediaQuery } from "@/lib/use-media-query";
import { useAppRouter } from "@/lib/use-app-router";
import {
  queryResults,
  readResultLocation,
  resultsHref,
  resultId,
  resultTitle,
  resultViews,
  type Filters,
  type ResultView,
  type LibraryResult,
  type Target,
  type ResultPage,
} from "@/lib/results-library";
import { Button } from "@/components/ui/button";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { FilterMenuButton, type FilterMenuGroup } from "@/components/ui/filter-menu-button";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { SearchField } from "@/components/ui/search-field";
import { ListRows, ListRow, ListRowLabel } from "@/components/ui/list-rows";
import { ListTime, useListDate } from "@/components/ui/list-time";
import { LoadMore } from "@/components/ui/load-more";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { EmptyState } from "@/components/ui/state-block";
import { Banner } from "@/components/ui/banner";
import { DialogShell } from "@/components/ui/dialog";
import { FileReader, ReportReader, ResultExports } from "./result-reader";

function resultIcon(item: LibraryResult) {
  const Icon =
    item.kind === "report"
      ? ScrollText
      : item.mime.startsWith("image/")
        ? FileImage
        : ["XLSX", "XLS", "CSV"].includes(item.format)
          ? FileSpreadsheet
          : item.format === "PPTX"
            ? Presentation
            : FileText;
  return <Icon size={17} aria-hidden />;
}

type LocationState = ReturnType<typeof readResultLocation>;
function read(activeId: string): LocationState {
  return readResultLocation(new URLSearchParams(window.location.search), activeId);
}
function write(filters: Filters, target?: Target, push = false) {
  const href = appPath(resultsHref(filters, target));
  if (href === location.pathname + location.search) return;
  if (push && !history.state?.resultReader) history.pushState({ resultReader: true }, "", href);
  else history.replaceState({ resultReader: Boolean(target && history.state?.resultReader) }, "", href);
}

export function ResultLibrary({ activeId }: { activeId: string }) {
  const t = useTranslations("my_results");
  const router = useAppRouter();
  const formatDate = useListDate();
  const { items: spaces } = useSpaceSelection();
  const compact = useMediaQuery("(max-width: 767px)");
  const [state, setState] = useState(() => read(activeId));
  const { filters } = state;
  const [input, setInput] = useState(filters.q);
  const [composing, setComposing] = useState(false);
  const [page, setPage] = useState<ResultPage>();
  const [selected, setSelected] = useState<LibraryResult>();
  const [reference, setReference] = useState<string>();
  const [error, setError] = useState("");
  const [moreFailed, setMoreFailed] = useState(false);
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const [appendFrom, setAppendFrom] = useState<number>();
  const focusAfterAppend = useRef(false);
  const [loading, setLoading] = useState(true);
  const [exportsId, setExportsId] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const readerPanel = useRef<HTMLDivElement>(null);
  const segments = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const group = segments.current;
    if (group && group.scrollWidth > group.clientWidth)
      group.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [filters.view, compact]);
  const openingRow = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const manual = useRef(false);
  const picked = useRef<LibraryResult | undefined>(undefined);
  const choose = useCallback((item?: LibraryResult) => {
    picked.current = item;
    setSelected(item);
  }, []);
  const load = useCallback(
    async (current: LocationState, cursor?: string, refreshId?: string) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      if (!cursor) setAppendFrom(undefined);
      setError("");
      setMoreFailed(false);
      setReference(undefined);
      if (!cursor && !refreshId) {
        setPage(undefined);
        setSelected(undefined);
      }
      try {
        const result = await queryResults(current.filters, controller.signal, cursor ? undefined : current.target, cursor);
        if (controller.signal.aborted) return;
        if (refreshId && picked.current?.key !== refreshId) return;
        const failed = (row: LibraryResult) =>
          result.issues.some((issue) => issue.source === (row.kind === "report" ? "reports" : "deliverables"));
        if (cursor) {
          setPage((previous) => {
            const rows = new Map(previous?.items.filter((row) => !failed(row)).map((row) => [row.key, row]));
            for (const row of result.items) rows.set(row.key, row);
            return { ...result, items: [...rows.values()] };
          });
          if (picked.current && failed(picked.current)) choose();
        } else if (refreshId) {
          const next = result.selection?.state === "ready" ? result.selection.item : undefined;
          if (current.target?.kind === "artifact") {
            // A version choice revalidates the exact target. Keep the independent
            // page cursor and mounted rows only for a confirmed, readable sibling.
            const sibling = next?.key === refreshId && resultId(next) === current.target.id;
            setPage((previous) =>
              sibling && previous && !result.issues.length ? { ...previous, selection: result.selection } : result,
            );
            choose(next);
            requestAnimationFrame(() => readerPanel.current?.focus({ preventScroll: true }));
            return;
          }
          setPage({ ...result, selection: null });
          choose(next);
          if (!next) {
            manual.current = true;
            write(current.filters);
            requestAnimationFrame(() => search.current?.focus({ preventScroll: true }));
          }
        } else {
          setPage(result);
          const keep = result.items.find((row) => row.key === picked.current?.key);
          const first = window.matchMedia("(max-width: 767px)").matches || manual.current ? undefined : result.items[0];
          choose(current.target ? (result.selection?.state === "ready" ? result.selection.item : undefined) : (keep ?? first));
        }
      } catch (err) {
        if (controller.signal.aborted || (refreshId && picked.current?.key !== refreshId)) return;
        const { code, status, requestId } = err as { code?: string; status?: number; requestId?: string };
        setReference(requestId);
        if (cursor && (code === "results_cursor_stale" || status === 409)) {
          void load(read(activeId));
          return;
        }
        if (cursor && (!status || status >= 500 || status === 429) && code !== "results_configuration_required") {
          setMoreFailed(true);
          return;
        }
        choose();
        setPage(undefined);
        setError(
          code === "results_configuration_required"
            ? "configuration"
            : status === 403 || status === 401
              ? "scope_error"
              : current.filters.view === "shared"
                ? "share_error"
                : "load_error",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [choose, activeId],
  );
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load(state);
    });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, [load, state]);
  const restoreList = useCallback(() => {
    manual.current = true;
    choose();
    setPage((previous) => (previous ? { ...previous, selection: null } : previous));
    const focus = openingRow.current?.isConnected
      ? openingRow.current
      : (list.current?.querySelector<HTMLButtonElement>('[aria-current="true"] .ui-list-row-open') ?? search.current);
    focus?.focus({ preventScroll: true });
    if (focus !== search.current) focus?.scrollIntoView({ block: "nearest" });
  }, [choose]);
  useEffect(() => {
    const pop = () => {
      const next = read(activeId);
      if (!next.target && resultsHref(next.filters) === resultsHref(filters)) {
        restoreList();
        return;
      }
      manual.current = !next.target;
      choose();
      setInput(next.filters.q);
      setState(next);
    };
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      const next = read(activeId);
      void load(next);
    };
    window.addEventListener("popstate", pop);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("popstate", pop);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [activeId, load, choose, filters, restoreList]);
  const change = useCallback(
    (patch: Partial<Filters>) => {
      const next = { ...filters, ...patch };
      if (next.view !== "deliverables") {
        delete next.source_query;
        delete next.source_session_id;
      }
      if (next.view !== "reports") {
        delete next.include_empty;
        delete next.report_state;
      }
      if (next.scope === "all_spaces") delete next.workspace_id;
      else next.workspace_id = next.workspace_id || activeId;
      manual.current = false;
      write(next);
      setState({ filters: next, target: undefined });
      setExportsId(null);
      if (list.current) list.current.scrollTop = 0;
    },
    [filters, activeId],
  );
  useEffect(() => {
    if (composing || input.trim() === filters.q) return;
    const timer = setTimeout(() => change({ q: input.trim() }), 250);
    return () => clearTimeout(timer);
  }, [input, filters.q, change, composing]);
  function select(next: Target) {
    if (!picked.current) return;
    write(filters, next, true);
    void load({ filters, target: next }, undefined, picked.current.key);
  }
  function close() {
    if (history.state?.resultReader) history.back();
    else {
      write(filters);
      restoreList();
    }
  }
  function clear() {
    setInput("");
    change({
      q: "",
      scope: "current",
      sort: "newest",
      source_query: undefined,
      source_session_id: undefined,
      report_state: undefined,
      include_empty: undefined,
    });
  }
  const groups: FilterMenuGroup[] = [
    {
      label: t("scope"),
      value: filters.scope,
      options: [
        { value: "current", label: t("current") },
        { value: "all_spaces", label: t("all_spaces") },
      ],
      onChange: (value) => change({ scope: value === "current" ? "current" : "all_spaces" }),
    },
    {
      label: t("order"),
      value: filters.sort,
      options: [
        { value: "newest", label: t("newest") },
        { value: "oldest", label: t("oldest") },
      ],
      onChange: (value) => change({ sort: value === "newest" ? "newest" : "oldest" }),
    },
  ];
  if (filters.view === "reports") {
    groups.push(
      {
        label: t("state"),
        value: filters.report_state ?? "active",
        options: [
          { value: "active", label: t("active") },
          { value: "archived", label: t("archived") },
        ],
        onChange: (value) => change({ report_state: value === "archived" ? "archived" : undefined }),
      },
      {
        label: t("content"),
        value: filters.include_empty ? "include" : "body",
        options: [
          { value: "body", label: t("body") },
          { value: "include", label: t("include") },
        ],
        onChange: (value) => change({ include_empty: value === "include" || undefined }),
      },
    );
  }
  const chips = [
    ...(filters.scope === "all_spaces"
      ? [{ key: "scope", label: t("all_spaces"), onRemove: () => change({ scope: "current" }) }]
      : []),
    ...(filters.sort === "oldest" ? [{ key: "sort", label: t("oldest"), onRemove: () => change({ sort: "newest" }) }] : []),
    ...(filters.source_session_id || filters.source_query
      ? [
          {
            key: "source",
            label: filters.source_query || page?.items[0]?.source?.title || t("source"),
            onRemove: () => change({ source_session_id: undefined, source_query: undefined }),
          },
        ]
      : []),
    ...(filters.report_state
      ? [{ key: "archive", label: t("archived"), onRemove: () => change({ report_state: undefined }) }]
      : []),
    ...(filters.include_empty
      ? [{ key: "include", label: t("include"), onRemove: () => change({ include_empty: undefined }) }]
      : []),
  ];
  const restoreFilter = () => filterButton.current?.focus({ preventScroll: true });
  const filtered = Boolean(filters.q || chips.length);
  const names = new Map<string, number>();
  const origins = new Map<string, string>();
  const collisions = new Set<string>();
  const originKey = (row: LibraryResult) => JSON.stringify([resultTitle(row), row.source?.title ?? ""]);
  for (const row of page?.items ?? []) {
    const title = resultTitle(row);
    names.set(title, (names.get(title) ?? 0) + 1);
    const key = originKey(row);
    if (origins.has(key) && origins.get(key) !== row.workspace_id) collisions.add(key);
    origins.set(key, row.workspace_id);
  }
  const spaceName = (row: LibraryResult) => spaces.find((space) => space.id === row.workspace_id)?.name;
  const readerSpace =
    selected && (filters.scope === "all_spaces" || selected.workspace_id !== activeId) ? spaceName(selected) : undefined;
  const retry = useCallback(() => void load(read(activeId)), [load, activeId]);
  const unavailable = page?.selection?.state === "unavailable";
  useToastClearance(compact && selected ? null : tools);
  const reader = unavailable ? (
    <EmptyState kind="forbidden" title={t("unavailable")} primaryAction={{ label: t("back"), onClick: close }} />
  ) : !selected ? null : selected.kind === "artifact" ? (
    <FileReader space={readerSpace} row={selected} select={select} retry={retry} close={close} />
  ) : (
    <ReportReader
      row={selected}
      space={readerSpace}
      retry={retry}
      close={close}
      showExports={() => setExportsId(selected.canvas_id)}
      changed={() => {
        if (picked.current?.key !== selected.key) return;
        // Resolve this ID even if its new timestamp moved it beyond the first page.
        void load({ filters, target: { kind: "report", id: selected.canvas_id } }, undefined, selected.key);
      }}
    />
  );
  const readerKey = selected ? resultId(selected) : "unavailable";
  return (
    <section className="library-browser my-results">
      <div className="library-panel">
        <div ref={setTools}>
          <div className="results-library-tools">
            <SegmentedControl<ResultView>
              ref={segments}
              value={filters.view}
              aria-label={t("title")}
              onValueChange={(view) => {
                if (view !== filters.view) change({ view });
              }}
            >
              {resultViews.map((view) => (
                <Segment key={view} value={view} aria-label={t(view)}>
                  {compact && (view === "deliverables" || view === "shared") ? t("short_" + view) : t(view)}
                </Segment>
              ))}
            </SegmentedControl>
            <SearchField
              ref={search}
              label={t("search_" + filters.view)}
              maxLength={512}
              value={input}
              onChange={setInput}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={(value) => {
                setComposing(false);
                setInput(value);
              }}
              className="results-library-search"
            />
            <FilterMenuButton
              triggerRef={filterButton}
              menuLabel={t("filters")}
              groups={groups}
              active={chips.length > 0}
              format={(value) => value}
            />
          </div>
          <ActiveFilterChips
            minimum={1}
            filters={chips.map((chip) => ({ ...chip, restoreFocus: restoreFilter }))}
            onClearAll={() => {
              clear();
              restoreFilter();
            }}
          />
        </div>
        {page?.issues.map((issue) => (
          <Banner
            key={issue.source}
            tone="warning"
            actions={
              <Button size="sm" onClick={retry}>
                {t("retry")}
              </Button>
            }
          >
            {t("partial_" + issue.source)}
          </Banner>
        ))}
        <div className="library-split">
          <div ref={list} className="library-list" role="region" aria-label={t(filters.view)} aria-busy={loading}>
            {error ? (
              <EmptyState
                kind="error"
                title={reference ? t("error_reference", { message: t(error), reference }) : t(error)}
                primaryAction={{ label: t("retry"), onClick: retry }}
              />
            ) : !page ? (
              <LoadingSkeleton rows={5} label={t("loading")} />
            ) : !page.items.length ? (
              page.issues.length ? null : (
                <EmptyState
                  secondaryActions={
                    filters.q && filters.view !== "shared"
                      ? [{ label: t("search_files"), href: "/files/?view=all&q=" + encodeURIComponent(filters.q) }]
                      : undefined
                  }
                  kind={filtered ? "no-match" : "empty"}
                  title={filtered ? t("no_match") : t("empty_" + filters.view)}
                  primaryAction={
                    filtered
                      ? { label: t("clear"), onClick: clear }
                      : filters.view !== "shared"
                        ? { label: t("new"), onClick: () => router.push("/") }
                        : undefined
                  }
                />
              )
            ) : (
              <ListRows label={t(filters.view)}>
                {page.items.map((row) => {
                  const title = resultTitle(row);
                  const duplicate = (names.get(title) ?? 0) > 1;
                  const source =
                    duplicate || !row.title || /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(row.title)
                      ? row.source?.title
                      : undefined;
                  const space = collisions.has(originKey(row)) ? spaceName(row) : undefined;
                  const context = [source, space].filter(Boolean).join(" · ");
                  const type = row.kind === "report" ? t("reports") : row.format || t("file");
                  const label = [title, context, formatDate(row.event_at)?.title].filter(Boolean).join(" · ");
                  return (
                    <ListRow
                      key={row.key}
                      title={<ListRowLabel text={title} />}
                      openLabel={label}
                      leading={resultIcon(row)}
                      selected={selected?.key === row.key}
                      subtitle={
                        <span className="results-row-details">
                          {source ? <ListRowLabel text={source} keepEnd={5} /> : type}
                          {space && <ListRowLabel text={space} keepEnd={4} />}
                          <ListTime value={row.event_at} />
                        </span>
                      }
                      meta={
                        row.kind === "report" && row.effective_status && row.effective_status !== "active" ? (
                          <ReportStatusBadge status={row.effective_status} />
                        ) : undefined
                      }
                      onOpen={(event) => {
                        openingRow.current = event.currentTarget;
                        manual.current = false;
                        write(filters, { kind: row.kind, id: resultId(row) }, true);
                        setPage((previous) => (previous ? { ...previous, selection: null } : previous));
                        choose(row);
                        if (!compact && event.detail === 0) {
                          requestAnimationFrame(() => readerPanel.current?.focus({ preventScroll: true }));
                        }
                      }}
                    />
                  );
                })}
              </ListRows>
            )}
            {page && (
              <LoadMore
                hasMore={Boolean(page.next_cursor)}
                announcement={
                  appendFrom !== undefined && page.items.length > appendFrom
                    ? t("more_loaded", { count: page.items.length - appendFrom, shown: page.items.length })
                    : undefined
                }
                focusFirstNew={() => {
                  if (!focusAfterAppend.current || appendFrom === undefined) return null;
                  const active = document.activeElement;
                  if (active !== document.body && !active?.closest(".ui-load-more")) return null;
                  const row = list.current?.querySelectorAll<HTMLButtonElement>(".ui-list-row-open")[appendFrom];
                  if (row) focusAfterAppend.current = false;
                  return row ?? null;
                }}
                loading={loading}
                error={moreFailed}
                labels={{ failed: reference ? t("error_reference", { message: t("more_error"), reference }) : t("more_error") }}
                onLoadMore={() => {
                  if (!page.next_cursor) return;
                  focusAfterAppend.current = Boolean(document.activeElement?.closest(".ui-load-more"));
                  setAppendFrom(page.items.length);
                  return load({ filters, target: undefined }, page.next_cursor);
                }}
              />
            )}
          </div>
          {reader &&
            (compact ? (
              <DialogShell
                key={readerKey}
                panelClassName="library-reader"
                mount="inline"
                overlay="none"
                closeOnBackdrop={false}
                label={selected ? resultTitle(selected) : t("unavailable")}
                onClose={close}
                returnFocusRef={openingRow.current ? openingRow : search}
              >
                {reader}
              </DialogShell>
            ) : (
              <div
                className="library-reader"
                key={readerKey}
                ref={readerPanel}
                role="region"
                aria-label={selected ? resultTitle(selected) : t("unavailable")}
                tabIndex={-1}
                onKeyDownCapture={(event) => {
                  // RowActionsMenu consumes keys on its trigger. Leave open menus,
                  // nested dialogs and preview-specific Escape handling alone.
                  if (event.key !== "Escape" || event.defaultPrevented) return;
                  const panel = event.currentTarget;
                  const bar = panel.querySelector(".library-reader-bar");
                  if (event.target !== panel && !bar?.contains(event.target as Node)) return;
                  if (bar?.querySelector('[aria-expanded="true"]')) return;
                  event.preventDefault();
                  close();
                }}
              >
                {reader}
              </div>
            ))}
        </div>
      </div>
      <ResultExports row={selected?.kind === "report" ? selected : undefined} canvasId={exportsId} setCanvasId={setExportsId} />
    </section>
  );
}
