"use client";

import { useCallback, useEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Tabs, TabList, Tab, TabPanel } from "@/components/ui/tabs";
import type { FileDTO } from "@/lib/api";
import { ListRows, ListRow } from "@/components/ui/list-rows";
import { ListTime } from "@/components/ui/list-time";
import { SearchField } from "@/components/ui/search-field";
import { SlidersHorizontal } from "lucide-react";
import { DialogShell } from "@/components/ui/dialog";
import { useMediaQuery } from "@/lib/use-media-query";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/state-block";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { ChevronLeft } from "@/components/icons";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SectionHeading } from "@/components/ui/section-heading";
import { LibraryStorage } from "./library-storage";
import {
  defaultFilters,
  filterKeys,
  LibraryFilterDialog,
  useLibraryFilterLabels,
  type LibraryFilters,
} from "./library-filters";
import { deriveArtifactViewerProfile } from "@/lib/artifact-viewer-profile";
import { appPath } from "@/lib/base-path";
import { fmtSize, type FilesTab } from "@/lib/files-taxonomy";
import { libraryRead, libraryViews, type LibraryFile, type LibraryView, type LibraryPage } from "@/lib/file-library";
import { formatDateTime, getCurrentLocale } from "@/lib/locale";

type Props = {
  revision: number;
  onPage: (rows: FileDTO[]) => void;
  onTab: (tab: FilesTab) => void;
  onUpload: () => void;
  onRestore: (file: LibraryFile) => void;
  onPurge: (id: string) => void;
  onSelection: (ids: string[], rows?: LibraryFile[]) => void;
  selected: string[];
  selecting: boolean;
  selectionTrigger: RefObject<HTMLButtonElement | null>;
  onSelecting: (value: boolean) => void;
  renderFile: (file: LibraryFile, close: () => void) => ReactNode;
};
const available = (f: LibraryFile) => deriveArtifactViewerProfile(f.mime, f.filename) !== "unsupported";
const pageSize = 50;
const date = (value: string) => formatDateTime(value, getCurrentLocale());

// Compact shells can scroll the page frame while a desktop split scrolls its list pane.
function listScroller(list: HTMLElement | null): Element | null {
  for (let node = list; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement;
}

function readLocation() {
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const scope = params.get("view");
  const view =
    !scope && params.get("manage") === "1"
      ? "all"
      : [...libraryViews, "trash"].includes(scope ?? "")
        ? (scope as LibraryView)
        : "deliverables";
  const filters = { ...defaultFilters };
  for (const key of filterKeys) filters[key] = params.get(key) || defaultFilters[key];
  for (const key of ["since", "until"] as const) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filters[key]) || !Number.isFinite(Date.parse(filters[key]))) filters[key] = "";
  }
  return {
    view,
    storage: view === "trash" || (view === "all" && params.get("manage") === "1" && !params.has("focus")),
    focus: params.get("focus"),
    q: params.get("q") ?? "",
    filters,
    sourceTitle: params.get("source_title") ?? "",
  };
}

function updateLocation(
  id: string | null,
  view: LibraryView,
  storage: boolean,
  q: string,
  filters: LibraryFilters,
  sourceTitle: string,
  push = false,
) {
  const url = new URL(window.location.href);
  const values = {
    focus: id,
    view: view === "deliverables" ? null : view,
    manage: storage ? "1" : null,
    q,
    source_title: sourceTitle,
    ...Object.fromEntries(filterKeys.map((key) => [key, filters[key] !== defaultFilters[key] ? filters[key] : null])),
  };
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href === window.location.href) return;
  if (push) window.history.pushState(window.history.state, "", url);
  else window.history.replaceState(window.history.state, "", url);
}

export function LibraryBrowser({
  revision,
  onPage,
  onTab,
  selected,
  onSelection,
  selecting,
  selectionTrigger,
  onSelecting,
  onUpload,
  onRestore,
  onPurge,
  renderFile,
}: Props) {
  const t = useTranslations("file_library");
  const f = useTranslations("files_page");
  const { describe } = useLibraryFilterLabels();
  const common = useTranslations("common");
  const [initial] = useState(readLocation);
  const [view, setView] = useState<LibraryView>(initial.view);
  const [storage, setStorage] = useState(initial.storage);
  const overview = storage && view !== "trash";
  const [input, setInput] = useState(initial.q);
  const [q, setQ] = useState(initial.q);
  const [filters, setFilters] = useState(initial.filters);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [data, setData] = useState<LibraryPage | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [file, setFile] = useState<LibraryFile | null>(null);
  const [focus, setFocus] = useState(initial.focus);
  const [focusedItem, setFocusedItem] = useState<LibraryFile | null>(null);
  const paging = useRef(false);
  const focusPage = useRef(false);
  const [focusError, setFocusError] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sourceTitle, setSourceTitle] = useState(initial.sourceTitle);
  const listRef = useRef<HTMLDivElement>(null);
  const filterTrigger = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const openingRow = useRef<HTMLButtonElement | null>(null);
  const restoreScroll = useRef<number | null>(null);
  const picked = useRef<string | null>(null);
  const selectedManually = useRef(false);
  const cursor = cursors[cursors.length - 1];
  const trail = data?.previous_cursors ? [null, ...data.previous_cursors] : cursors;
  useEffect(() => {
    function syncLocation() {
      const target = readLocation();
      setView(target.view);
      setStorage(target.storage);
      setCursors([null]);
      setInput(target.q);
      setQ(target.q);
      setFilters(target.filters);
      setSourceTitle(target.sourceTitle);
      setData(null);
      setFocusedItem(null);
      onSelection([]);
      onSelecting(false);
      paging.current = false;
      picked.current = null;
      selectedManually.current = false;
      setFile(null);
      setFocusError(false);
      setFocus(target.focus);
      setRetry((n) => n + 1);
    }
    window.addEventListener("popstate", syncLocation);
    return () => window.removeEventListener("popstate", syncLocation);
  }, [onSelection, onSelecting]);
  useEffect(() => {
    onTab(view === "trash" ? "trash" : view === "run" ? "run" : "assets");
  }, [onTab, view]);
  const changeView = useCallback(
    (next: LibraryView, manage = false) => {
      paging.current = false;
      setFilterOpen(false);
      onSelecting(false);
      setView(next);
      setStorage(manage);
      if (next !== "all" && next !== "trash")
        setFilters((current) => (current.sort === "date" ? current : { ...current, sort: "date" }));
      setQ(input.trim());
      setFocusedItem(null);
      restoreScroll.current = 0;
      setCursors([null]);
      setFile(null);
      setFocus(null);
      setFocusError(false);
      picked.current = null;
      selectedManually.current = false;
      setData(null);
      onSelection([]);
    },
    [input, onSelection, onSelecting],
  );
  const resetPaging = useCallback(() => {
    paging.current = false;
    selectedManually.current = false;
    picked.current = null;
    setFocusedItem(null);
    restoreScroll.current = 0;
    setCursors([null]);
    setFocus(null);
    setFocusError(false);
    onSelection([]);
    onSelecting(false);
  }, [onSelection, onSelecting]);
  useEffect(() => {
    const normalized = input.trim();
    if (normalized === q) return;
    const handle = setTimeout(() => {
      resetPaging();
      setQ(normalized);
    }, 250);
    return () => clearTimeout(handle);
  }, [input, q, resetPaging]);
  useEffect(() => {
    if (!focus) return;
    setFile(null);
    setFocusError(false);
    const ctrl = new AbortController();
    libraryRead<LibraryFile>("/items/" + encodeURIComponent(focus), ctrl.signal)
      .then((item) => {
        if (ctrl.signal.aborted) return;
        const requested = readLocation();
        const next = item.views.includes(requested.view)
          ? requested.view
          : (libraryViews.find((v) => item.views.includes(v)) ?? "trash");
        setView(next);
        setStorage(next === "trash");
        setFocusedItem(item);
        picked.current = item.file_id;
        selectedManually.current = true;
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setFile(null);
          setFocusedItem(null);
          setFocusError(true);
        }
      });
    return () => ctrl.abort();
  }, [focus, revision, retry]);
  useEffect(() => {
    if (overview) {
      updateLocation(null, "all", true, q, filters, sourceTitle);
      onPage([]);
      return;
    }
    if (focus && focusedItem?.file_id !== focus && !focusError) return;
    const ctrl = new AbortController();
    const params = new URLSearchParams({ view, limit: String(pageSize) });
    if (view === "trash" || (view === "all" && filters.sort === "size")) params.set("retention", "true");
    if (q) params.set("q", q);
    if (filters.session_id && sourceTitle) params.set("exact_source", "true");
    Object.entries(filters).forEach(([key, value]) => {
      if (!value) return;
      if (key === "until" || key === "since") {
        const d = new Date(value + "T00:00:00");
        if (key === "until") d.setDate(d.getDate() + 1);
        params.set(key, d.toISOString());
      } else params.set(key, value);
    });
    if (cursor) params.set("cursor", cursor);
    const desktop = window.matchMedia?.("(min-width: 768px)").matches;
    setLoading(true);
    setError(false);

    const load = async () => {
      if (ctrl.signal.aborted) return;
      if (!cursor && focusedItem && focus) params.set("locate", focusedItem.file_id);
      else if (!cursor && desktop && view === "deliverables" && !focus && !paging.current && !selectedManually.current)
        params.set("initial_preview", "true");
      const result = await libraryRead<LibraryPage>("?" + params, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setData(result);
      onPage(result.items);
      const chosen = result.items.find((row) => row.file_id === picked.current);
      const linked =
        focus &&
        picked.current === focus &&
        focusedItem &&
        result.items.some(
          (row) =>
            row.file_id === focus ||
            (row.lineage_id === focusedItem.lineage_id && row.deleted_at === focusedItem.deleted_at),
        )
          ? focusedItem
          : null;
      let defaultFile: LibraryFile | undefined;
      if (desktop && paging.current) defaultFile = result.items[0];
      else if (desktop && view === "deliverables") defaultFile = result.items.find(available) ?? result.items[0];
      const next =
        focusError || (focus && !linked)
          ? null
          : (linked ?? chosen ?? (selectedManually.current && !picked.current ? null : defaultFile) ?? null);
      setFile(next);
      if (!focusError) updateLocation(next?.file_id ?? null, view, storage, q, filters, sourceTitle);
      setLoading(false);
    };
    void Promise.resolve()
      .then(load)
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setError(true);
          setLoading(false);
          setFile(null);
          setData(null);
          onPage([]);
        }
      });
    return () => ctrl.abort();
  }, [
    overview,
    storage,
    view,
    q,
    filters,
    sourceTitle,
    cursors,
    cursor,
    focus,
    focusedItem,
    focusError,
    revision,
    retry,
    onPage,
  ]);

  useEffect(() => {
    if (loading || !data || !listRef.current) return;
    if (focusPage.current) {
      listRef.current.querySelector<HTMLButtonElement>(".ui-list-row-open")?.focus({ preventScroll: true });
      focusPage.current = false;
    } else if (restoreScroll.current === null) {
      listRef.current.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
      return;
    }
    const scroller = listScroller(listRef.current);
    if (scroller) scroller.scrollTop = restoreScroll.current ?? 0;
    restoreScroll.current = null;
  }, [loading, data]);

  function applyFilters(next: LibraryFilters, title: string) {
    setFilterOpen(false);
    if (title === sourceTitle && filterKeys.every((key) => next[key] === filters[key])) return;
    setSourceTitle(title);
    resetPaging();
    setFilters(next);
  }
  function clearFilters() {
    setQ("");
    setInput("");
    setSourceTitle("");
    resetPaging();
    setFilters(defaultFilters);
  }
  const activeFilters = filterKeys.filter((key) => filters[key] !== defaultFilters[key]);
  const chips = activeFilters.map((key) => ({
    key,
    label: describe(key, filters[key], sourceTitle),
    onRemove: () => applyFilters({ ...filters, [key]: defaultFilters[key] }, key === "session_id" ? "" : sourceTitle),
    restoreFocus: () => searchRef.current?.focus(),
  }));
  const filtered = Boolean(q || activeFilters.length);
  function openStorageView(next: "largest" | "trash" | "overview") {
    const target = next === "trash" ? "trash" : "all";
    const manage = next !== "largest";
    const fresh = { ...defaultFilters, sort: next === "largest" ? "size" : "date" };
    updateLocation(null, target, manage, "", fresh, "", true);
    changeView(target, manage);
    setQ("");
    setInput("");
    setFilters(fresh);
    setSourceTitle("");
  }
  function choose(item: LibraryFile) {
    if (focus) {
      setFocus(null);
      setFocusedItem(null);
      setCursors(trail);
    }
    updateLocation(item.file_id, view, storage, q, filters, sourceTitle, true);
    setFocusError(false);
    picked.current = item.file_id;
    selectedManually.current = true;
    setFile(item);
  }
  const compact = useMediaQuery("(max-width: 767px)");
  function closeReader() {
    updateLocation(null, view, storage, q, filters, sourceTitle);
    if (focus) setCursors(trail);
    selectedManually.current = true;
    picked.current = null;
    setFile(null);
    setFocus(null);
    const row = openingRow.current?.isConnected
      ? openingRow.current
      : listRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"] button');
    (row ?? searchRef.current)?.focus({ preventScroll: true });
  }
  function goToPage(next: (string | null)[]) {
    paging.current = true;
    setLoading(true);
    focusPage.current = true;
    restoreScroll.current = 0;
    picked.current = null;
    selectedManually.current = !file;
    openingRow.current = null;
    setFile(null);
    setFocusedItem(null);
    setFocus(null);
    setFocusError(false);
    setCursors(next);
  }
  const pageIds = data?.items.map((item) => item.file_id) ?? [];
  const allChecked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const activeTab = storage ? "manage" : view;
  const tabValues = [...libraryViews, "manage"] as const;
  const content = overview ? (
    <LibraryStorage
      revision={revision}
      openLargest={() => openStorageView("largest")}
      openTrash={() => openStorageView("trash")}
    />
  ) : (
    <>
      {view === "trash" && (
        <div className="library-trash-heading">
          <Button variant="plain" onClick={() => openStorageView("overview")}>
            <ChevronLeft aria-hidden />
            {t("manage")}
          </Button>
          <SectionHeading level={2} title={t("trash")} />
        </div>
      )}
      <div className="library-tools">
        <SearchField ref={searchRef} label={t("search")} className="library-search" value={input} onChange={setInput} />
        <Button
          aria-haspopup="dialog"
          aria-expanded={filterOpen}
          onClick={(event) => {
            filterTrigger.current = event.currentTarget;
            setFilterOpen(true);
          }}
        >
          <SlidersHorizontal size={15} aria-hidden="true" /> {t("filters")}
          {activeFilters.length ? " (" + activeFilters.length + ")" : ""}
        </Button>
        <Button
          aria-pressed={selecting}
          onClick={(event) => {
            selectionTrigger.current = event.currentTarget;
            onSelection([]);
            onSelecting(!selecting);
          }}
        >
          {selecting ? common("cancel") : t("select_files")}
        </Button>
        {view !== "trash" && <Button onClick={onUpload}>{f("upload_btn")}</Button>}
      </div>
      {filterOpen && (
        <LibraryFilterDialog
          trigger={filterTrigger}
          filters={filters}
          view={view}
          showSort={view === "all" || view === "trash"}
          sourceTitle={sourceTitle}
          onClose={() => setFilterOpen(false)}
          onApply={applyFilters}
        />
      )}
      <ActiveFilterChips minimum={1} filters={chips} onClearAll={() => applyFilters(defaultFilters, "")} />
      {focusError && (
        <Banner
          tone="error"
          actions={
            <Button size="sm" onClick={() => changeView("all")}>
              {t("all")}
            </Button>
          }
        >
          {t("unavailable")}
        </Banner>
      )}
      <div className="library-split">
        <div className="library-list" ref={listRef} aria-busy={loading} aria-label={t(view)} role="region">
          {selecting && pageIds.length > 0 && (
            <Button
              disabled={loading}
              onClick={() =>
                onSelection(
                  allChecked
                    ? selected.filter((id) => !pageIds.includes(id))
                    : Array.from(new Set([...selected, ...pageIds])),
                  data?.items,
                )
              }
            >
              {t(allChecked ? "deselect_page" : "select_page", { count: pageIds.length })}
            </Button>
          )}
          {loading && (
            <p className="library-loading" role="status">
              {common("loading")}
            </p>
          )}
          {error ? (
            <EmptyState
              kind="error"
              layout="list"
              title={f("state.error_title")}
              primaryAction={{ label: f("state.retry"), onClick: () => setRetry((n) => n + 1) }}
            />
          ) : !loading && data && !data.items.length ? (
            filtered ? (
              <EmptyState
                kind="no-match"
                layout="list"
                title={t("no_match", {
                  conditions: [q, ...chips.map((chip) => chip.label)].filter(Boolean).join(", "),
                })}
                secondaryActions={[
                  ...(q && view !== "all"
                    ? [{ label: t("search_all", { query: q }), onClick: () => changeView("all") }]
                    : []),
                  { label: t("clear"), onClick: clearFilters },
                ]}
              />
            ) : (
              <EmptyState
                layout="list"
                announce="off"
                title={t("empty", { view: t(view) })}
                secondaryActions={
                  view === "deliverables"
                    ? (["uploads", "all"] as const).map((v) => ({ label: t(v), onClick: () => changeView(v) }))
                    : undefined
                }
                primaryAction={
                  view !== "deliverables" && view !== "trash"
                    ? { label: f("upload_btn"), onClick: onUpload }
                    : undefined
                }
              />
            )
          ) : (
            <ListRows label={t(view)}>
              {data?.items.map((item) => {
                const stamp =
                  view === "trash" ? item.deleted_at : view === "deliverables" ? item.delivered_at : item.created_at;
                const retention = [
                  storage || filters.sort === "size" ? fmtSize(item.size) : "",
                  item.retention_days != null
                    ? [t("period"), item.retention_days ? t("days", { n: item.retention_days }) : t("off")].join(" · ")
                    : "",
                  item.retention_reason ? t("reason." + item.retention_reason) : "",
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <ListRow
                    key={item.file_id}
                    title={item.filename}
                    selected={
                      file?.file_id === item.file_id ||
                      Boolean(file && !file.deleted_at && file.lineage_id === item.lineage_id)
                    }
                    onOpen={(event) => {
                      openingRow.current = event.currentTarget;
                      choose(item);
                    }}
                    leading={
                      selecting && (
                        <input
                          type="checkbox"
                          aria-label={f("select_file", { name: item.filename })}
                          checked={selected.includes(item.file_id)}
                          onChange={() =>
                            onSelection(
                              selected.includes(item.file_id)
                                ? selected.filter((id) => id !== item.file_id)
                                : [...selected, item.file_id],
                              data?.items,
                            )
                          }
                        />
                      )
                    }
                    actions={
                      view === "trash" && (
                        <RowActionsMenu
                          label={f("more_actions_for", { name: item.filename })}
                          actions={[
                            { id: "restore", label: f("ops.restore"), onSelect: () => onRestore(item) },
                            { id: "purge", label: f("ops.purge"), danger: true, onSelect: () => onPurge(item.file_id) },
                          ]}
                        />
                      )
                    }
                    subtitle={
                      <>
                        {f("family." + (item.mime_family ?? "other"))}
                        {stamp && (
                          <>
                            {" "}
                            · <ListTime value={stamp} />
                          </>
                        )}
                        {item.session_id && (
                          <>
                            {" "}
                            ·{" "}
                            <a href={appPath("/?session=" + encodeURIComponent(item.session_id))}>
                              {item.session_title || f("source_session")}
                            </a>
                          </>
                        )}
                        {item.uncertain_upload && <> · {t("uncertain_upload")}</>}
                        {item.pinned && <> · {t("pinned")}</>}
                      </>
                    }
                    meta={[
                      item.recover_until ? t("recover", { date: date(item.recover_until) }) : "",
                      storage || view === "run" || filters.sort === "size" ? retention : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                );
              })}
            </ListRows>
          )}
          <Pagination
            mode="cursor"
            page={trail.length}
            hasPrevious={trail.length > 1}
            hasNext={Boolean(data?.next_cursor)}
            // The cursor gives no total, but each earlier page held a full page: "显示 51–100".
            range={
              pageIds.length
                ? { start: (trail.length - 1) * pageSize + 1, end: (trail.length - 1) * pageSize + pageIds.length }
                : undefined
            }
            loading={loading}
            onPrevious={() => goToPage(trail.slice(0, -1))}
            onNext={() => data?.next_cursor && goToPage([...trail, data.next_cursor])}
          />
        </div>
        {file &&
          (compact ? (
            <DialogShell
              key={file.file_id}
              panelClassName="library-reader"
              mount="inline"
              overlay="none"
              closeOnBackdrop={false}
              label={file.filename}
              onClose={closeReader}
              returnFocusRef={openingRow.current ? openingRow : searchRef}
            >
              {renderFile(file, closeReader)}
            </DialogShell>
          ) : (
            <div className="library-reader" key={file.file_id}>
              {renderFile(file, closeReader)}
            </div>
          ))}
      </div>
    </>
  );
  return (
    <section className="library-browser">
      <Tabs
        value={activeTab}
        onValueChange={(id) => {
          if (id === activeTab) return;
          changeView(id === "manage" ? "all" : (id as LibraryView), id === "manage");
        }}
      >
        <div
          className="library-nav"
          onFocus={(event) => {
            const strip = event.currentTarget;
            const tab = event.target.getBoundingClientRect();
            const bounds = strip.getBoundingClientRect();
            if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
            else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
          }}
        >
          <TabList appearance="underline" className="library-tabs" aria-label={f("title")}>
            {tabValues.map((id) => (
              <Tab key={id} value={id}>
                {t(id)}
              </Tab>
            ))}
          </TabList>
        </div>
        {tabValues.map((id) => (
          <TabPanel key={id} value={id} keepMounted className={id === activeTab ? "library-panel" : undefined}>
            {id === activeTab && content}
          </TabPanel>
        ))}
      </Tabs>
    </section>
  );
}
