"use client";
import { readKbFileView, writeKbFileView, type KbFileViewState } from "@/lib/kb-file-view-state";
import { appPath } from "@/lib/base-path";

/**
 * kb-management M1–M4 · the Files tab of one knowledge base's page. Server-backed:
 *  M1 — dual-mode search + status/type/date filters + sort + page-number pagination
 *  M2 — checkbox multi-select + bulk action bar (doc_type / move / delete) + deferred-delete undo
 *  M4 — parse_failed pill → reparse; extract retry preserved
 * Wired to the knowledge base file list (paginated/filtered), bulk*, reparse.
 */
import { useLocale, useTranslations } from "next-intl";
import { formatShortDateTime } from "@/lib/locale";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { DialogShell } from "@/components/ui/dialog";
import {
  MenuFloating,
  MenuItemReason,
  useMenu,
  useMenuItem,
  withConfirmEllipsis,
} from "@/components/ui/menu";
import { ApiError } from "@/lib/api-client";
import { handoffAttachmentsToNewChat } from "@/lib/composer-handoff";
import { kbFileError } from "@/lib/kb-file-error";
import { useAppRouter } from "@/lib/use-app-router";
import { useMediaQuery } from "@/lib/use-media-query";
// Non-UI consumers obtain activeId via useSpaceSelection (no intl context needed for activeName);
// it resolves activeId during render and subscribes to space switches across browser tabs.
import { useSpaceSelection } from "@/lib/use-space";
import {
  type KbExtractRowsJobStatus,
  type KbFileDTO,
  type KbFileListResponse,
  type KbSearchResultChunk,
  bulkDeleteKbFiles,
  extractRowsKbFile,
  fetchExtractRowsStatusBatch,
  formatBytes,
  getKbFile,
  prepareKbChatAttachment,
  reparseKbFile,
  searchKb,
} from "@/lib/kb-api";

import { KbDocTypeModal } from "./kb-doctype-modal";
import { KbFileDrawer, kbChunkLocation, kbHighlight } from "./kb-file-drawer";
import { typeMeta } from "./kb-file-types";
import {
  KbFilesControls,
  type SortDir,
  type SortKey,
  type StatusBucket,
} from "./kb-files-controls";
import {
  IconArrowDn,
  IconArrowUp,
  IconCheck,
  IconDots,
  IconFolder,
  IconRetry,
  IconTag,
  IconTrash,
} from "./kb-icons";
import { useKbMe } from "./use-kb-me";
import { dismissToast, notify, toast as pushToast } from "@/lib/use-toast";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { KbRebuildBatch } from "./kb-rebuild-batch";
import { KbStatusPill, getExtractionState, type ExtractionState } from "./kb-status-pill";
import { kbFailReason, kbFailRetryable, kbFileSettling, kbFileState } from "@/lib/kb-file-status";
import { readableChunkText, snippetWindow } from "@/lib/kb-snippet";
import { evictKbChunks } from "@/lib/canvas-pm-adapter/kb-chunk-cache";
import { writeNewMatrixHandoff } from "@/lib/kb-matrix/new-matrix-handoff";
import { KbUploadModal } from "./kb-upload-modal";
import { KbMoveDialog } from "./bases/kb-move-dialog";
import { knowledgeBaseContact } from "./bases/kb-page-contact";
import { useKnowledgeBaseNamer } from "./bases/use-knowledge-bases";
import { CHUNK_LINK_ORIGIN_PARAM, chunkLinkOrigin, knowledgeBaseHref } from "@/lib/knowledge-base-display";
import {
  listKnowledgeBaseFiles,
  notifyKnowledgeBasesChanged,
  type KnowledgeBaseDTO,
  type KnowledgeBaseFileListParams,
} from "@/lib/knowledge-bases-api";
import {
  Sheet as LucideSheet,
} from "lucide-react";
import { LucideGlyph } from "@/components/icon-refresh";
import { Banner } from "@/components/ui/banner";
import { IconButton } from "@/components/ui/icon-button";
import { Notice } from "@/components/ui/notice";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/state-block";

const PAGE_SIZE = 20;
const POLL_MS = 3000;

// status bucket → parse_status values (server `status` csv param)
const STATUS_BUCKET: Record<StatusBucket, string[]> = {
  processing: ["pending", "parsing", "chunking", "embedding", "queued", "awaiting_upload"],
  done: ["done"],
  failed: ["failed"],
};
// mime group → mime_type prefixes (server `mime` csv param, matched LIKE prefix%)
const MIME_PREFIX: Record<string, string[]> = {
  pdf: ["application/pdf"],
  doc: ["application/vnd.openxmlformats-officedocument.wordprocessingml", "application/msword", "text/markdown", "text/plain"],
  sheet: ["application/vnd.openxmlformats-officedocument.spreadsheetml", "application/vnd.ms-excel", "text/csv"],
  slide: ["application/vnd.openxmlformats-officedocument.presentationml", "application/vnd.ms-powerpoint"],
  image: ["image/"],
};
const ORDER_BY: Record<SortKey, string> = { uploadedAt: "uploaded_at", name: "filename", sizeMB: "size_bytes" };

type Translator = (key: string, values?: Record<string, string | number>) => string;

function fmtAgo(iso: string, t: Translator): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  const s = ms / 1000;
  if (s < 90) return t("manager.time.just_now");
  if (s < 3600) return t("manager.time.minutes_ago", { n: Math.round(s / 60) });
  if (s < 86400) return t("manager.time.hours_ago", { n: Math.round(s / 3600) });
  const d = Math.round(s / 86400);
  if (d < 30) return t("manager.time.days_ago", { n: d });
  return t("manager.time.months_ago", { n: Math.round(d / 30) });
}

// Status column 224px (de-DE "Fehlgeschlagen" + retry + row menu), date 120px ("vor 11 Monaten" on one line), "Added by"
// after the size; hide the "类型" column at ≤ 1280, since filename color blocks already convey type (design 01b·2c).
const COLS = "34px 26px minmax(0,1fr) 96px 84px 112px 120px 224px";
const COLS_NO_TYPE = "34px 26px minmax(0,1fr) 84px 112px 120px 224px";
const NARROW_QUERY = "(max-width: 640px)";
const NO_TYPE_QUERY = "(max-width: 1280px)";

type PerRowJobStatus = KbExtractRowsJobStatus;

function IconGridSmall() {
  return (
    <LucideGlyph icon={LucideSheet} size={13} aria-hidden />
  );
}

/**
 * The Files tab of one knowledge base's page (PRD §4.2): the list, deep search and paging read that knowledge base
 * only, the view state lives at `/knowledge/base/?id=…`, and rows have "Added by" and "Move to another knowledge base…".
 *
 * uploadRequest: the page header owns Add files; each +1 opens the upload dialog (>0 on mount also opens).
 *
 * Deep links (the Files page's "知识库" column, "查看处理进度" after adding, chat citations): the page switches to the
 * link's Space first, then initialFileId opens that file's reader and initialChunkId (citation "在知识库中打开") pins
 * and highlights that chunk.
 */
export function KbFilesManager({
  viewQuery,
  initialFileId,
  initialChunkId,
  uploadRequest,
  knowledgeBase: kb,
}: {
  viewQuery?: string;
  initialFileId?: string | null;
  initialChunkId?: string | null;
  uploadRequest: number;
  knowledgeBase: KnowledgeBaseDTO;
}) {
  const t = useTranslations("knowledge_base");
  const tf = useTranslations("knowledge_bases.files");
  const namer = useKnowledgeBaseNamer();
  const kbId = kb.id;
  // The view state lives on the knowledge base page's own address.
  const viewPath = "/knowledge/base/";
  const router = useAppRouter();
  const toast = notify;
  const retryErrorToastIds = useRef(new Map<string, string>());
  const me = useKbMe();
  const sourceGuard = useOptionalAuthSession()?.me?.capabilities?.kb_use_guard === true;

  // null before space hydration; space-scoped reads must wait, otherwise missing X-Space-Id makes Gateway return 400.
  const { activeId: activeSpaceId, items: spaceItems } = useSpaceSelection();
  const narrow = useMediaQuery(NARROW_QUERY);
  const hideTypeCol = useMediaQuery(NO_TYPE_QUERY);
  const cols = hideTypeCol ? COLS_NO_TYPE : COLS;
  // Off-page selections ("select all N"): their names for the move dialog.
  const selectedMetaRef = useRef(new Map<string, { filename: string }>());

  // controls
  const [query, setQuery] = useState("");
  const [deep, setDeep] = useState(false);
  const [fStatus, setFStatus] = useState<Set<StatusBucket>>(new Set());
  const [fTypes, setFTypes] = useState<Set<string>>(new Set());
  const [fDays, setFDays] = useState<number | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("uploadedAt");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(1);

  // data
  const [files, setFiles] = useState<KbFileDTO[]>([]);
  // First matching chunk per deeply searched file (used by position labels and drawer pinning).
  const [searchIncomplete, setSearchIncomplete] = useState(false);
  const [searchWarning, setSearchWarning] = useState(false);
  const [hits, setHits] = useState<Record<string, KbSearchResultChunk>>({});
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // A failed foreground load (filters, page or retry changed what the list should show) replaces the list
  // with the error card; a failed background refresh (poll, refresh after a mutation) keeps the rows on screen.
  const [errorReplacesList, setErrorReplacesList] = useState(false);
  const [searchTrigger, setSearchTrigger] = useState(0);
  const [jobs, setJobs] = useState<Record<string, PerRowJobStatus>>({});

  // selection + ui
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [drawerFile, setDrawerFile] = useState<KbFileDTO | null>(null);
  const [drawerOpenedWithPointer, setDrawerOpenedWithPointer] = useState(false);
  // Matched chunk / keyword when opening a deep-search hit (pinned drawer highlight).
  const [drawerHit, setDrawerHit] = useState<{ chunk: KbSearchResultChunk; query: string; source?: "citation" } | null>(null);
  // Drawer follows latest polled list data (PRD FR2.2); off-page files (deep links) fall back to their opening snapshot.
  const drawerLive = drawerFile ? (files.find((f) => f.file_id === drawerFile.file_id) ?? drawerFile) : null;
  const [uploadOpen, setUploadOpen] = useState(false);
  const [docTypeIds, setDocTypeIds] = useState<string[] | null>(null);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  // "Move to another knowledge base…" (row, bulk bar, drawer).
  const [moveFiles, setMoveFiles] = useState<Array<{ file_id: string; filename: string }> | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (uploadRequest) setUploadOpen(true);
  }, [uploadRequest]);

  // Inline notice when deep-link opening fails (deleted file / inaccessible space); no silent return to list.
  const [deepLinkFailed, setDeepLinkFailed] = useState(false);

  // After drawer close (or deletion / deep-link failure), remove file_id / chunk_id from the address bar, retaining other parameters:
  // otherwise refresh reopens it, while repeating the same link does nothing because URL did not change.
  // Use window.location as truth; useSearchParams may lag one update. Router through a ref keeps
  // callback identity stable, so deep-link effect below does not reread files when router reference changes.
  const routerRef = useRef(router);
  routerRef.current = router;
  const clearDeepLinkParams = useCallback(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("file_id") && !params.has("chunk_id")) return;
    params.delete("file_id");
    params.delete("chunk_id");
    params.delete(CHUNK_LINK_ORIGIN_PARAM);
    const qs = params.toString();
    routerRef.current.replace(qs ? `${viewPath}?${qs}` : viewPath, { scroll: false });
  }, [viewPath]);

  const ownNavigation = useRef<string | null>(null);
  const fileTrigger = useRef<HTMLElement | null>(null);
  const previousFileId = useRef(initialFileId);
  const openedFromList = useRef(false);
  const viewState: KbFileViewState = { query, deep, status: [...fStatus], types: [...fTypes], days: fDays, sort: sortKey, order: sortDir, page };
  const commitView = (patch: Partial<KbFileViewState>, replace = false) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const next = { ...viewState, ...patch };
    const params = writeKbFileView(window.location.search, next);
    // The address names the knowledge base; the page has already switched to a linked Space.
    params.delete("space");
    const key = params.toString();
    if (key === new URLSearchParams(window.location.search).toString()) return;
    ownNavigation.current = key;
    routerRef.current[replace ? "replace" : "push"](`${viewPath}?${key}`, { scroll: false });
  };
  useEffect(() => {
    if (viewQuery === undefined) return;
    if (ownNavigation.current === viewQuery) { ownNavigation.current = null; return; }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const next = readKbFileView(viewQuery);
    if (JSON.stringify(next) === JSON.stringify({ ...viewState, status: [...viewState.status].sort(), types: [...viewState.types].sort() })) return;
    setQuery(next.query); setDeep(next.deep);
    setFStatus(new Set(next.status as StatusBucket[])); setFTypes(new Set(next.types)); setFDays(next.days);
    setSortKey(next.sort); setSortDir(next.order); setPage(next.page);
    setSelected(new Set()); setSearchTrigger((n) => n + 1);
  }, [viewQuery]);
  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);
  useEffect(() => {
    const wasOpen = previousFileId.current;
    previousFileId.current = initialFileId;
    if (initialFileId) return;
    setDrawerFile(null); setDrawerHit(null);
    if (fileTrigger.current?.isConnected) fileTrigger.current.focus({ preventScroll: true });
    else if (wasOpen) document.querySelector<HTMLInputElement>("[data-kb-refined] input[type=search]")?.focus({ preventScroll: true });
  }, [initialFileId]);

  // deep-link: /knowledge/base/?id=…&file_id=X → open drawer (cite popover chain)
  useEffect(() => {
    if (!initialFileId) return;
    let cancelled = false;
    getKbFile(initialFileId).then((dto) => {
      if (cancelled) return;
      setDeepLinkFailed(false);
      setDrawerFile(dto); setDrawerOpenedWithPointer(false);
      if (initialChunkId) {
        setDrawerHit({
          chunk: {
            chunk_id: initialChunkId,
            content: "",
            file_id: dto.file_id,
            file_name: dto.filename,
            page: null,
            section_title: null,
            role: "",
            score: 0,
            scope: dto.scope,
          },
          query: readKbFileView(viewQuery ?? "").query,
          // A content search hit (`chunk_from=search`, or a search in the address) is labelled as one; other chunk
          // links come from answer citations.
          source: readKbFileView(viewQuery ?? "").query || chunkLinkOrigin(viewQuery) === "search" ? undefined : "citation",
        });
      }
    }).catch((e) => {
      if (cancelled) return;
      // List loading handles 401 login navigation; explicitly explain other failures (404 deleted / 403 no access).
      if (e instanceof ApiError && e.status === 401) return;
      setDrawerFile(null); setDrawerHit(null);
      setDeepLinkFailed(true);
      clearDeepLinkParams();
    });
    return () => { cancelled = true; };
  }, [initialFileId, initialChunkId, clearDeepLinkParams]);

  const fStatusKey = useMemo(() => [...fStatus].sort().join(","), [fStatus]);
  const fTypesKey = useMemo(() => [...fTypes].sort().join(","), [fTypes]);
  const filtersActive = fStatus.size > 0 || fTypes.size > 0 || fDays !== null || query.trim().length > 0;

  // Keyset cursors (page number → next_cursor of the page before it). Any change to filters, search, sort or space
  // starts a new list, so the cursors are dropped (a cursor only fits the sort it was issued for).
  const cursorsRef = useRef(new Map<number, string>());
  const cursorKeyRef = useRef("");
  const buildParams = useCallback((): KnowledgeBaseFileListParams => {
    const statuses = [...fStatus].flatMap((b) => STATUS_BUCKET[b]);
    const prefixes = [...fTypes].flatMap((g) => MIME_PREFIX[g] ?? []);
    const listKey = JSON.stringify([statuses, prefixes, fDays, deep, query.trim(), sortKey, sortDir, activeSpaceId]);
    if (listKey !== cursorKeyRef.current) {
      cursorKeyRef.current = listKey;
      cursorsRef.current.clear();
    }
    // Pages by offset, and by cursor once a response has issued one.
    const cursor = page > 1 ? cursorsRef.current.get(page) : undefined;
    return {
      ...(cursor ? { cursor } : null),
      offset: cursor ? undefined : (page - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
      status: statuses.length ? statuses.join(",") : undefined,
      mime: prefixes.length ? prefixes.join(",") : undefined,
      uploaded_after: fDays != null ? new Date(Date.now() - fDays * 86400000).toISOString() : undefined,
      q: !deep && query.trim() ? query.trim() : undefined,
      order_by: ORDER_BY[sortKey] as "uploaded_at" | "filename" | "size_bytes",
      order_dir: sortDir,
    };
  }, [page, fStatus, fTypes, fDays, deep, query, sortKey, sortDir, activeSpaceId]);

  const listFiles = useCallback(
    (params: KnowledgeBaseFileListParams): Promise<KbFileListResponse> => listKnowledgeBaseFiles(kbId, params),
    [kbId],
  );

  // load-sequence guard: only the most-recently-dispatched reload commits, so a
  // late poll/refresh response can't overwrite a newer filter/page load.
  // Skip polling while a request is in flight (inFlightRef); otherwise server latency above POLL_MS makes each poll mark the previous
  // request stale, discarding every result and freezing the list; even upload/delete refreshes get displaced by the next poll
  // (116 measurement: with processing files present, list stayed unchanged for 5 minutes after upload).
  const loadSeqRef = useRef(0);
  const inFlightRef = useRef(0);
  // Pending deletion during undo: server still returns files through polling / refresh; filter them before updating the list.
  const pendingDeleteIdsRef = useRef<Set<string>>(new Set());
  const withoutPendingDeletes = (rows: KbFileDTO[]) =>
    pendingDeleteIdsRef.current.size === 0
      ? rows
      : rows.filter((row) => !pendingDeleteIdsRef.current.has(row.file_id));
  const reload = useCallback(async ({ poll = false, foreground = false }: { poll?: boolean; foreground?: boolean } = {}) => {
    if (poll && inFlightRef.current > 0) return;
    const seq = ++loadSeqRef.current;
    const current = () => loadSeqRef.current === seq;
    inFlightRef.current += 1;
    try {
      setError(null);
      if (deep && query.trim()) {
        // Deep search stays within this knowledge base (PRD FR6.2); API lacks status/type filters, so apply the same list
        // rules locally.
        const res = await searchKb(query.trim(), { knowledge_base_id: kbId });
        const snip = new Map<string, KbSearchResultChunk>();
        for (const c of res.chunks) if (!snip.has(c.file_id)) snip.set(c.file_id, c);
        const dtos = await Promise.all([...snip.keys()].map((id) => getKbFile(id).catch(() => null)));
        if (!current()) return;
        const statuses = [...fStatus].flatMap((b) => STATUS_BUCKET[b]);
        const prefixes = [...fTypes].flatMap((g) => MIME_PREFIX[g] ?? []);
        const rows = withoutPendingDeletes(dtos.filter((d): d is KbFileDTO => Boolean(d)).filter((d) =>
          (statuses.length === 0 || statuses.includes(d.parse_status))
          && (prefixes.length === 0 || prefixes.some((p) => d.mime_type.startsWith(p))),
        ));
        const filtered = rows.filter((d) => fDays === null || new Date(d.uploaded_at).getTime() >= Date.now() - fDays * 86400000).sort((a, b) => {
          const diff = sortKey === "name" ? a.filename.localeCompare(b.filename) : sortKey === "sizeMB" ? a.size_bytes - b.size_bytes : new Date(a.uploaded_at).getTime() - new Date(b.uploaded_at).getTime();
          return sortDir === "asc" ? diff : -diff;
        });
        setSearchIncomplete(Boolean(res.partial));
        setSearchWarning(res.chunks.some(chunk => Boolean(chunk.source_warning)));
        setFiles(filtered);
        setHits(Object.fromEntries(rows.flatMap((r) => {
          const hit = snip.get(r.file_id);
          return hit ? [[r.file_id, hit]] : [];
        })));
        setTotal(filtered.length);
        setHasMore(false);
      } else {
        const params = buildParams();
        let res: KbFileListResponse;
        try {
          res = await listFiles(params);
        } catch (e) {
          // A stale or foreign cursor is refused (400): drop the cursors and read the page by offset.
          if (!params.cursor || !(e instanceof ApiError) || e.status !== 400) throw e;
          cursorsRef.current.clear();
          res = await listFiles({ ...params, cursor: undefined, offset: (page - 1) * PAGE_SIZE });
        }
        if (!current()) return;
        if (res.next_cursor) cursorsRef.current.set(page + 1, res.next_cursor);
        const rows = withoutPendingDeletes(res.files);
        setFiles(rows);
        setHits({});
        setTotal(Math.max(0, res.total - (res.files.length - rows.length)));
        setHasMore(Boolean(res.has_more));
        const maxPage = Math.max(1, Math.ceil(res.total / PAGE_SIZE));
        if (page > maxPage) { setPage(maxPage); commitView({ page: maxPage }, true); }
      }
    } catch (e) {
      if (!current()) return;
      if (e instanceof ApiError && e.status === 401) {
        // token expired mid-session → bounce to login (preserve return path)
        if (typeof window !== "undefined") {
          window.location.replace(appPath(`/login/?next=${encodeURIComponent(knowledgeBaseHref(kbId))}`));
        }
        return;
      }
      setError(t(kbFileError(e, deep ? "search" : "load")));
      setErrorReplacesList(foreground);
    } finally {
      inFlightRef.current -= 1;
    }
  }, [deep, query, fStatus, fTypes, buildParams, t, fDays, sortKey, sortDir, page, listFiles, kbId]);

  // main load on param change (loadSeqRef inside reload guards stale commits)
  useEffect(() => {
    setLoading(true);
    reload({ foreground: true }).finally(() => setLoading(false));
    // activeSpaceId is also a real list dependency: Space reads use the current Space, which is hydrated after mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fStatusKey, fTypesKey, fDays, sortKey, sortDir, page, deep, searchTrigger, activeSpaceId]);

  // auto-poll while any row is parsing (does NOT toggle the loading skeleton)
  useEffect(() => {
    if (deep) return;
    // Stuck files display as failed and no longer warrant polling (FR1 guarantees convergence in finite time).
    const anyParsing = files.some(kbFileSettling);
    if (!anyParsing && !sourceGuard) return;
    const id = window.setInterval(() => { if (document.visibilityState !== "hidden") void reload({ poll: true }); }, anyParsing ? POLL_MS : 30_000);
    return () => window.clearInterval(id);
  }, [files, deep, reload, sourceGuard]);

  // per-row extraction job polling (ported from kb-file-list)
  useEffect(() => {
    const active = files
      .filter((f) => { const s = f.extracted_rows_status; return s === "queued" || s === "running"; })
      .map((f) => f.file_id);
    if (active.length === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      if (cancelled) return;
      try {
        const data = await fetchExtractRowsStatusBatch(active);
        if (cancelled) return;
        // merge (not replace): a file that finished + dropped out of `active`
        // keeps its last job state for the pill instead of being wiped.
        setJobs((prev) => ({ ...prev, ...(data.jobs || {}) }));
        if (Object.values(data.jobs || {}).every((j) => ["succeeded", "failed", "cancelled"].includes(j.status))) return;
      } catch (e) {
        // 4xx (missing space / non-admins cannot view progress, etc.) cannot recover by retrying: stop polling and show
        // the file's own extraction state. Only network errors / 5xx retry on the next tick.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) return;
      }
      if (!cancelled) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [files.map((f) => `${f.file_id}:${f.extracted_rows_status}`).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- mutators ----
  const resetPage = () => setPage(1);
  const toggleStatus = (v: StatusBucket) => { const n = new Set(fStatus); n.has(v) ? n.delete(v) : n.add(v); setFStatus(n); commitView({ status: [...n], page: 1 }); resetPage(); };
  const toggleType = (v: string) => { const n = new Set(fTypes); n.has(v) ? n.delete(v) : n.add(v); setFTypes(n); commitView({ types: [...n], page: 1 }); resetPage(); };
  const clearStatus = () => { setFStatus(new Set()); commitView({ status: [], page: 1 }); resetPage(); };
  const clearType = () => { setFTypes(new Set()); commitView({ types: [], page: 1 }); resetPage(); };
  // Phone filter sheet: clear only its own groups (status, type, date); keyword and deep search stay.
  const clearSheetFilters = () => { setFStatus(new Set()); setFTypes(new Set()); setFDays(null); commitView({ status: [], types: [], days: null, page: 1 }); resetPage(); };
  const setDays = (v: number | null) => { setFDays(v); commitView({ days: v, page: 1 }); resetPage(); };
  const setSort = (k: SortKey, d: SortDir) => { setSortKey(k); setSortDir(d); commitView({ sort: k, order: d, page: 1 }); resetPage(); };
  const onQuery = (q: string) => {
    setQuery(q);
    if (!deep) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => { commitView({ query: q, page: 1 }); setPage(1); setSearchTrigger((n) => n + 1); }, 300);
    }
  };
  const toggleDeep = () => { if (debounceRef.current) clearTimeout(debounceRef.current); commitView({ deep: !deep, page: 1 }); setDeep((d) => !d); setPage(1); setSearchTrigger((n) => n + 1); };
  const submitDeep = () => { if (debounceRef.current) clearTimeout(debounceRef.current); commitView({ query, page: 1 }); setPage(1); setSearchTrigger((n) => n + 1); };
  const clearFilters = () => { if (debounceRef.current) clearTimeout(debounceRef.current); commitView({ status: [], types: [], days: null, query: "", deep: false, page: 1 }); setFStatus(new Set()); setFTypes(new Set()); setFDays(null); setQuery(""); setDeep(false); setPage(1); setSearchTrigger((n) => n + 1); };
  // After no deep-search hits: other words, or turn off deep search and search filenames.
  const clearQuery = () => { if (debounceRef.current) clearTimeout(debounceRef.current); commitView({ query: "", page: 1 }); setQuery(""); setPage(1); setSearchTrigger((n) => n + 1); };
  const searchByName = () => { commitView({ deep: false, page: 1 }); setDeep(false); setPage(1); setSearchTrigger((n) => n + 1); };
  const closeDrawer = () => {
    setDrawerFile(null);
    setDrawerHit(null);
    if (openedFromList.current && new URLSearchParams(window.location.search).get("file_id") === drawerFile?.file_id) {
      openedFromList.current = false;
      routerRef.current.back();
    } else clearDeepLinkParams();
  };
  const openFile = (f: KbFileDTO, viaPointer = false) => {
    // The reader is a panel beside the list: opening another row while it is open switches the file in place, so the
    // address is replaced and one Back still returns to the list.
    const switching = drawerFile !== null && openedFromList.current;
    setDeepLinkFailed(false);
    setDrawerFile(f);
    setDrawerOpenedWithPointer(viaPointer);
    const hit = deep ? hits[f.file_id] : undefined;
    setDrawerHit(hit ? { chunk: hit, query: query.trim() } : null);
    fileTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openedFromList.current = true;
    const params = writeKbFileView(window.location.search, viewState);
    params.set("file_id", f.file_id);
    if (hit) params.set("chunk_id", hit.chunk_id); else params.delete("chunk_id");
    params.delete(CHUNK_LINK_ORIGIN_PARAM);
    ownNavigation.current = params.toString();
    if (switching) routerRef.current.replace(`${viewPath}?${params}`, { scroll: false });
    else routerRef.current.push(`${viewPath}?${params}`, { scroll: false });
  };

  // Where the list reads: the knowledge base's name.
  const listName = namer(kb);
  /** "Added by" cell; a neutral fallback when the name is unknown, never the ID. */
  const addedByCell = (f: KbFileDTO) => f.uploaded_by_name || tf("added_by_unknown");
  // Tell the page and other readers (directory, pickers) that counts changed.
  const knowledgeBaseChanged = () => notifyKnowledgeBasesChanged();
  // "在对话中使用" reuses "资料库 › 文件"'s action (new session with file); only files uploaded by the current user in the current space
  // qualify: composer attachment validation accepts only that user's uploads in that space, rejecting other users' files.
  const canUseInChat = (f: KbFileDTO) =>
    kbFileState(f) === "ready" && f.source_health?.state !== "paused" && me != null && f.uploaded_by === me.user_id && f.workspace_id === activeSpaceId;
  const sendToChat = async (f: KbFileDTO) => {
    try {
      const attachment = await prepareKbChatAttachment(f.file_id);
      handoffAttachmentsToNewChat([attachment]);
    } catch (reason) {
      closeDrawer();
      setError(t(kbFileError(reason, "load")));
    }
  };
  const drawerScopeLabel = (f: KbFileDTO) => {
    const s = (f.scope as string) === "workspace" ? "space" : f.scope;
    if (s === "personal") return undefined;
    if (s === "space") {
      const name = spaceItems.find((w) => w.id === f.workspace_id)?.name;
      return name ? t("drawer.scope_space_named", { name }) : undefined;
    }
    return undefined;
  };

  const refreshAll = useCallback(() => reload(), [reload]);
  // Undo Toast callback is created at deletion and runs later; use latest refresh function, otherwise deletion-time
  // filters come back in the list.
  const refreshAllRef = useRef(refreshAll);
  refreshAllRef.current = refreshAll;
  const knowledgeBaseChangedRef = useRef(knowledgeBaseChanged);
  knowledgeBaseChangedRef.current = knowledgeBaseChanged;

  // Single-file / ZIP completion; combine ZIP per-file callbacks into one refresh and one message.
  const uploadedRef = useRef<KbFileDTO[]>([]);
  const handleUploaded = (dto: KbFileDTO) => {
    uploadedRef.current.push(dto);
    if (uploadedRef.current.length > 1) return;
    queueMicrotask(() => {
      const batch = uploadedRef.current;
      uploadedRef.current = [];
      knowledgeBaseChanged();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      // Old filters / page may hide newly uploaded files; list effect below refreshes using new conditions.
      setQuery(""); setDeep(false);
      setFStatus(new Set()); setFTypes(new Set()); setFDays(null);
      setSortKey("uploadedAt"); setSortDir("desc"); setPage(1);
      setSelected(new Set()); setSearchTrigger((n) => n + 1);
      commitView({ query: "", deep: false, status: [], types: [], days: null, sort: "uploadedAt", order: "desc", page: 1 });
      toast("success", batch.length === 1
        ? t("toast.uploaded_one", { name: batch[0].filename })
        : t("toast.uploaded_n", { n: batch.length }));
    });
  };

  // sort via column header
  const headerSort = (k: SortKey) => {
    if (sortKey === k) setSort(k, sortDir === "asc" ? "desc" : "asc");
    else setSort(k, k === "name" ? "asc" : "desc");
  };

  // ---- selection ----
  const toggleSel = (id: string) => setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const pageIds = files.map((f) => f.file_id);
  const selOnPage = pageIds.filter((id) => selected.has(id)).length;
  const headState = selOnPage === 0 ? "" : selOnPage === pageIds.length ? "on" : "mixed";
  const toggleSelAll = () => {
    const allSel = pageIds.every((id) => selected.has(id));
    setSelected((p) => { const n = new Set(p); pageIds.forEach((id) => (allSel ? n.delete(id) : n.add(id))); return n; });
  };
  const selectAllMatching = async () => {
    // deep-search results are already fully loaded (no pagination) — select those,
    // NOT a refetch (buildParams drops `q` in deep mode → would select the whole knowledge base).
    if (deep) { setSelected(new Set(files.map((f) => f.file_id))); return; }
    try {
      const res = await listFiles({ ...buildParams(), cursor: undefined, offset: 0, limit: Math.max(total, 1) });
      selectedMetaRef.current = new Map(res.files.map((f) => [f.file_id, { filename: f.filename }]));
      setSelected(new Set(res.files.map((f) => f.file_id)));
    } catch { /* ignore */ }
  };

  // ---- M4 retry ----
  const doReparse = async (f: KbFileDTO) => {
    try {
      await reparseKbFile(f.file_id);
      evictKbChunks(f.file_id);
      const previousError = retryErrorToastIds.current.get(f.file_id);
      if (previousError) dismissToast(previousError);
      retryErrorToastIds.current.delete(f.file_id);
      toast("info", t("toast.requeued_parse", { name: f.filename }));
      void reload();
    } catch (e) {
      const id = pushToast({ kind: "error", text: t("toast.retry_failed", { error: t(kbFileError(e, "reparse")) }) });
      retryErrorToastIds.current.set(f.file_id, id);
    }
  };
  const doExtractRetry = async (f: KbFileDTO) => {
    try {
      await extractRowsKbFile(f.file_id);
      setJobs((p) => ({ ...p, [f.file_id]: { job_id: "pending", status: "queued", total_batches: 0, completed_batches: 0, rows_extracted: 0 } }));
      toast("info", t("toast.requeued_structuring", { name: f.filename }));
    } catch (e) {
      toast("error", t("toast.retry_failed", { error: t(kbFileError(e, "extract")) }));
    }
  };

  // ---- M2 delete (deferred-delete window; no server restore endpoint) ----
  const doDeferredDelete = (ids: string[]) => {
    for (const id of ids) pendingDeleteIdsRef.current.add(id);
    const settle = () => { for (const id of ids) pendingDeleteIdsRef.current.delete(id); };
    setFiles((fs) => fs.filter((f) => !ids.includes(f.file_id)));
    setSelected(new Set());
    closeDrawer();
    // Undo window = Undo Toast lifetime (at least 8 seconds, paused on hover). Delete only when Toast leaves (timeout / manual close),
    // ensuring file exists as long as Undo remains available (I3).
    const commit = async () => {
      try {
        const res = await bulkDeleteKbFiles(ids);
        ids.forEach(evictKbChunks);
        if (res.failed > 0) toast("error", t("toast.deleted_partial", { ok: res.succeeded, failed: res.failed }));
      } catch (e) {
        toast("error", t("toast.delete_failed", { error: t(kbFileError(e, "delete")) }));
      } finally {
        // This refresh restores files whose deletion failed to the list.
        settle();
        void refreshAllRef.current();
        knowledgeBaseChangedRef.current();
      }
    };
    pushToast({
      kind: "success",
      undo: true,
      text: t.rich("toast.deleted_n", { n: ids.length, b: (c) => <b>{c}</b> }),
      action: {
        label: t("toast.undo"),
        onAction: () => {
          settle();
          void refreshAllRef.current();
        },
      },
      onDismiss: () => { void commit(); },
    });
  };

  // The files a move names (off-page selections carry their names from "select all N").
  const moveTargetsFor = (ids: string[]) =>
    ids.map((id) => ({ file_id: id, filename: (files.find((x) => x.file_id === id) ?? selectedMetaRef.current.get(id))?.filename ?? id }));

  // ---- pagination ----
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const end = Math.min(total, page * PAGE_SIZE);

  const deepActive = deep && query.trim().length > 0;

  const emptyState = (() => {
    if (!filtersActive) {
      // ⑩b: people who can add files get the entry points; others are told whom to ask.
      const canAdd = kb.can.add_files;
      const fromFilesHref = `/files/?add_to_kb=${encodeURIComponent(kb.id)}`;
      return (
        <div data-testid="kb-empty-knowledge-base">
          <EmptyState
            layout="list"
            announce="off"
            title={tf("empty_title")}
            body={canAdd
              ? tf(kb.home === "personal" ? "empty_editor_body_personal" : "empty_editor_body")
              : tf("empty_viewer_body", knowledgeBaseContact(kb))}
            primaryAction={canAdd ? { label: tf("add_files"), onClick: () => setUploadOpen(true) } : undefined}
            secondaryActions={canAdd ? [{ label: tf("pick_from_files"), href: fromFilesHref }] : undefined}
          />
        </div>
      );
    }
    // No match inside the list frame: the search or filters left nothing, so each offers the way back.
    if (deepActive) {
      return (
        <div data-testid="kb-empty-deep">
          <EmptyState
            kind="no-match"
            layout="list"
            title={t("files_view.deep_empty_title", { scope: listName })}
            body={t("files_view.deep_empty_sub")}
            secondaryActions={[{ label: t("files_view.deep_by_name"), onClick: searchByName }]}
          />
        </div>
      );
    }
    return (
      <EmptyState
        kind="no-match"
        layout="list"
        title={t("manager.empty.filter_title")}
        body={t("manager.empty.filter_sub")}
        secondaryActions={[{ label: t("manager.clear_filters"), onClick: clearFilters }]}
      />
    );
  })();

  // A failed load replaces the list area (no empty state, no pager): say what happened and offer a retry
  // that re-runs the current view. Filters stay usable above it.
  const showErrorCard = Boolean(error) && !loading && (errorReplacesList || files.length === 0);
  const errorCard = (
    <div data-testid="kb-error">
      <EmptyState
        kind="error"
        title={t(deep && query.trim() ? "files_view.search_failed_title" : "files_view.load_failed_title")}
        body={error}
        primaryAction={{ label: t("files_view.load_retry"), onClick: () => setSearchTrigger((n) => n + 1) }}
      />
    </div>
  );

  const skeleton = Array.from({ length: 6 }).map((_, i) => (
    <div key={i} className="kb-skel-row">
      <div className="kb-skel" style={{ width: `${30 + (i * 11) % 50}%` }} />
    </div>
  ));

  return (
    <>
      <KbFilesControls
        query={query}
        deep={deep}
        fStatus={fStatus}
        fTypes={fTypes}
        fDays={fDays}
        sortKey={sortKey}
        sortDir={sortDir}
        narrow={narrow}
        deepSummary={deepActive && !loading && !error && files.length > 0
          ? t("files_view.deep_count", { scope: listName, n: files.length })
          : null}
        onQuery={onQuery}
        onClearQuery={clearQuery}
        onToggleDeep={toggleDeep}
        onSubmitDeep={submitDeep}
        onToggleStatus={toggleStatus}
        onToggleType={toggleType}
        onSetDays={setDays}
        onSetSort={setSort}
        onClear={clearFilters}
        resultCount={loading || error ? null : total}
        onClearStatus={clearStatus}
        onClearType={clearType}
        onClearSheet={clearSheetFilters}
      />

      {me && <KbRebuildBatch key={`${me.team_id}:${me.user_id}:${me.workspace_id}`} scopeKey={`${me.team_id}:${me.user_id}:${me.workspace_id}`} selected={[...selected]} canManage={[...selected].every(id => files.find(f => f.file_id === id)?.can_delete === true)} onChanged={refreshAll} />}
      {/* Bulk bar (no multi-select / bulk actions on narrow screens). */}
      {!narrow && selected.size > 0 && (
        <div className="kb-bulkbar" data-testid="kb-bulk-bar">
          <span className="lead">{t.rich("manager.bulk.selected", { n: selected.size, b: (c) => <b>{c}</b> })}</span>
          {selected.size < total && (
            <button type="button" className="selall" onClick={selectAllMatching}>{t("manager.bulk.select_all", { n: total })}</button>
          )}
          <div style={{ flex: 1 }} />
          {/* kb-matrix M2 (PRD §7 flow 1): multi-select → prefill file_ids in new-matrix flow, skipping file selection. */}
          <button
            type="button"
            className="kb-btn kb-btn-primary kb-btn-sm"
            data-testid="kb-open-as-matrix"
            onClick={() => {
              // Personal files (My knowledge) only go into only-me matrices: the flow defaults to "仅自己" for them.
              writeNewMatrixHandoff([...selected], kb.home === "personal");
              router.push("/knowledge/matrix/new/");
            }}
          >
            <IconGridSmall /> {t("manager.bulk.open_as_matrix")}
          </button>
          {/* People who can only use the knowledge base keep "Open as matrix"; the writes need edit (PRD §3). */}
          {kb.can.add_files ? (
            <>
              <button type="button" className="kb-btn kb-btn-secondary kb-btn-sm" onClick={() => setDocTypeIds([...selected])}><IconTag /> {t("manager.bulk.bind_doctype")}</button>
              <button type="button" className="kb-btn kb-btn-secondary kb-btn-sm" data-testid="kb-bulk-move" onClick={() => setMoveFiles(moveTargetsFor([...selected]))}><IconFolder /> {tf("move")}</button>
              <button type="button" className="kb-btn kb-btn-danger kb-btn-sm" onClick={() => setDeleteIds([...selected])}><IconTrash /> {t("manager.bulk.delete")}</button>
            </>
          ) : null}
          <span className="vsep" />
          <button type="button" className="kb-btn kb-btn-ghost kb-btn-sm" onClick={() => setSelected(new Set())}>{t("manager.bulk.clear")}</button>
        </div>
      )}

      {deepActive && !loading && !error && (searchIncomplete || searchWarning) && (
        <Banner tone="warning" layout="inline">
          {t(searchIncomplete ? "health.search_partial" : "health.use_warning")}
        </Banner>
      )}
      {deepLinkFailed && (
        <div data-testid="kb-deeplink-failed">
          <Banner tone="error" onDismiss={() => setDeepLinkFailed(false)} dismissLabel={t("files_view.deep_link_dismiss")}>
            {t("files_view.deep_link_failed")}
          </Banner>
        </div>
      )}

      {error && !loading && !showErrorCard && (
        // The list from the last load stays; a failed refresh is a condition of the list, read politely while polling.
        <Banner tone="error" layout="inline" announce="polite" data-testid="kb-refresh-error">
          {t("files_view.refresh_failed", { error })}
        </Banner>
      )}
      {showErrorCard ? errorCard : narrow ? (
        // Narrow two-row list: filename + size · time, shortest status label at right (design 06).
        <div className="mlist" data-testid="kb-files-list">
          {loading ? skeleton : files.length === 0 ? emptyState : files.map((f) => {
            const tm = typeMeta(f.filename);
            const hit = deep ? hits[f.file_id] : undefined;
            // No snippet fits the two-line row, so the hit is named in text: “Page 3 · Search hit” (same as the drawer pin).
            const hitText = hit ? [kbChunkLocation(t, hit), t("drawer.search_hit")].filter(Boolean).join(" · ") : null;
            return (
              <button
                key={f.file_id}
                type="button"
                className={`mrow${hit ? " hit" : ""}`}
                data-testid="kb-files-row"
                data-file-id={f.file_id}
                // detail > 0: a mouse click or tap (keyboard activation reports 0).
                onClick={(e) => openFile(f, e.detail > 0)}
              >
                <span className="kb-ftype" aria-hidden style={{ background: tm.color }}>{tm.tag}</span>
                <span className="mbody">
                  <span className="nm">{f.filename}</span>
                  <span className="mt">
                    {hitText && <span className="loc" data-testid="kb-hit-loc">{hitText}</span>}
                    {addedByCell(f)} · {formatBytes(f.size_bytes)} · {fmtAgo(f.uploaded_at, t)}
                  </span>
                </span>
                <span className="st">
                  <KbStatusPill
                    sourceHealth={f.source_health}
                    state={pillStateFor(f, jobs[f.file_id]?.status)}
                    pct={kbFileState(f) === "processing" ? f.parse_progress_pct : null}
                    short
                  />
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="kb-tablewrap" data-testid="kb-files-table">
          <div className="kb-grid kb-th-row" style={{ gridTemplateColumns: cols }}>
            <div className="kb-th">
              <span className={`kb-cb ${headState}`} onClick={toggleSelAll} role="checkbox" aria-label={t("files_view.select_page")} tabIndex={0} onKeyDown={(e) => { if (e.key === " ") { e.preventDefault(); toggleSelAll(); } }} aria-checked={headState === "mixed" ? "mixed" : headState === "on"}>
                {headState === "mixed" ? <span className="kb-cb-mixed" /> : <IconCheck />}
              </span>
            </div>
            <div className="kb-th" />
            <SortableTh label={t("col_filename")} k="name" sortKey={sortKey} sortDir={sortDir} onSort={headerSort} />
            {!hideTypeCol && <div className="kb-th" data-testid="kb-col-type">{t("manager.col_type")}</div>}
            <SortableTh label={t("col_size")} k="sizeMB" sortKey={sortKey} sortDir={sortDir} onSort={headerSort} />
            <div className="kb-th" data-testid="kb-col-added-by">{tf("col_added_by")}</div>
            <SortableTh label={t("col_uploaded_at")} k="uploadedAt" sortKey={sortKey} sortDir={sortDir} onSort={headerSort} />
            <div className="kb-th kb-th-end">{t("col_status")}</div>
          </div>

          {loading ? skeleton : files.length === 0 ? emptyState : (
            files.map((f) => (
              <Row
                key={f.file_id}
                t={t}
                f={f}
                cols={cols}
                showType={!hideTypeCol}
                addedBy={addedByCell(f)}
                kbMenu={{
                  moveLabel: tf("move"),
                  moveReason: tf("move_reason"),
                  deleteReason: tf("delete_reason"),
                  onMove: () => { setMenuFor(null); setMoveFiles(moveTargetsFor([f.file_id])); },
                }}
                selected={selected.has(f.file_id)}
                opened={drawerLive?.file_id === f.file_id}
                hit={deep ? hits[f.file_id] : undefined}
                query={deep ? query.trim() : ""}
                job={jobs[f.file_id]}
                menuOpen={menuFor === f.file_id}
                onToggleSel={() => toggleSel(f.file_id)}
                onOpen={(viaPointer) => openFile(f, viaPointer)}
                onMenuOpenChange={(open) => setMenuFor((m) => (open ? f.file_id : m === f.file_id ? null : m))}
                onReparse={() => doReparse(f)}
                onExtractRetry={() => doExtractRetry(f)}
                onBindDocType={() => { setMenuFor(null); setDocTypeIds([f.file_id]); }}
                onDelete={() => { setMenuFor(null); setDeleteIds([f.file_id]); }}
              />
            ))
          )}
        </div>
      )}

      {/* pagination: only when there is more than one page (Pagination hides itself for one); never on error or
          empty states. The range is hidden while loading: total starts at 0, so a skeleton with "of 0" would imply
          no files (FR4.2). */}
      {!deep && !showErrorCard && (loading || files.length > 0) && (
        <Pagination
          page={page}
          pageCount={pages}
          range={{ start, end, total }}
          loading={loading}
          onPageChange={(next) => { commitView({ page: next }); setPage(next); }}
        />
      )}

      {/* modals + drawer + toasts */}
      {docTypeIds && me && (
        <KbDocTypeModal
          fileIds={docTypeIds}
          workspaceId={me.workspace_id}
          onClose={() => setDocTypeIds(null)}
          onApplied={() => { setDocTypeIds(null); void refreshAll(); }}
          toast={toast}
        />
      )}
      {deleteIds && (
        <DialogShell
          onClose={() => setDeleteIds(null)}
          label={t("manager.delete_modal.title", { n: deleteIds.length })}
          backdropClassName="kb-overlay"
          panelClassName="kb-modal"
        >
          <div className="kb-modal-head">
            <h3>{t("manager.delete_modal.title", { n: deleteIds.length })}</h3>
            <div className="sub">{t("manager.delete_modal.sub")}</div>
          </div>
          <div className="kb-modal-body">
            <Notice tone="warning" announce="off">{t("manager.delete_modal.notice")}</Notice>
          </div>
          <div className="kb-modal-foot">
            <button type="button" className="kb-btn kb-btn-ghost" onClick={() => setDeleteIds(null)}>{t("manager.cancel")}</button>
            <button type="button" className="kb-btn kb-btn-danger-solid" onClick={() => { const ids = deleteIds; setDeleteIds(null); doDeferredDelete(ids); }}><IconTrash /> {t("manager.delete_modal.confirm", { n: deleteIds.length })}</button>
          </div>
        </DialogShell>
      )}
      {moveFiles && (
        <KbMoveDialog
          files={moveFiles}
          currentKnowledgeBaseId={kb.id}
          onClose={() => setMoveFiles(null)}
          onMoved={({ failedIds }) => {
            // Chat source-card original-text cache is per file; refetch with the new knowledge base's access.
            moveFiles.forEach((x) => evictKbChunks(x.file_id));
            setMoveFiles(null);
            setSelected(new Set(failedIds));
            void refreshAll();
            knowledgeBaseChanged();
          }}
        />
      )}
      {uploadOpen && (
        <KbUploadModal
          defaultKnowledgeBaseId={kb.id}
          onClose={() => setUploadOpen(false)}
          onUploaded={(dto) => { setUploadOpen(false); handleUploaded(dto); }}
        />
      )}
      {drawerLive && (
        <KbFileDrawer
          file={drawerLive}
          openedWithPointer={drawerOpenedWithPointer}
          scopeLabel={drawerScopeLabel(drawerLive)}
          hitChunk={drawerHit?.chunk ?? null}
          hitQuery={drawerHit?.query ?? ""}
          hitSource={drawerHit?.source ?? "search"}
          onClose={closeDrawer}
          onRetry={drawerLive.can_delete && kbFailRetryable(kbFailReason(drawerLive)) ? () => void doReparse(drawerLive) : undefined}
          onUseInChat={canUseInChat(drawerLive) ? () => sendToChat(drawerLive) : undefined}
          // Move / template-binding dialogs share drawer layer; close drawer before opening to avoid dialogs beneath it.
          // "Move to another knowledge base…" (the drawer disables it with the reason while the file may not be moved).
          onMove={() => { const f = drawerLive; closeDrawer(); setMoveFiles([{ file_id: f.file_id, filename: f.filename }]); }}
          onBindTemplate={me ? () => { const f = drawerLive; closeDrawer(); setDocTypeIds([f.file_id]); } : undefined}
          onDeleted={() => {
            const gone = drawerLive;
            evictKbChunks(gone.file_id);
            closeDrawer();
            setFiles((fs) => fs.filter((f) => f.file_id !== gone.file_id));
            toast("success", t("toast.deleted_one", { name: gone.filename }));
            void refreshAll();
            knowledgeBaseChanged();
          }}
        />
      )}
    </>
  );
}

function SortableTh({ label, k, sortKey, sortDir, onSort }: {
  label: string; k: SortKey; sortKey: SortKey; sortDir: SortDir; onSort: (k: SortKey) => void;
}) {
  const sorted = sortKey === k;
  return (
    <div className={`kb-th sortable ${sorted ? "sorted" : ""}`} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSort(k); } }} onClick={() => onSort(k)}>
      {label} <span className="sortarrow">{sortDir === "asc" ? <IconArrowUp /> : <IconArrowDn />}</span>
    </div>
  );
}

function pillStateFor(f: KbFileDTO, jobStatus?: string): ExtractionState {
  // Parsing uses unified user-facing states (PRD §4); enter structured-extraction state machine only after availability.
  const fileState = kbFileState(f);
  if (fileState === "failed") return "parse_failed";
  if (fileState === "uploading") return "uploading";
  if (fileState === "queued") return "queued";
  if (fileState === "processing") return "parsing";
  return getExtractionState({
    file: f, hasRecord: false, recordVerifyStatus: null,
    extractedRowsStatus: jobStatus ?? f.extracted_rows_status,
  });
}

function Row(props: {
  t: Translator;
  f: KbFileDTO;
  cols: string;
  showType: boolean;
  /** "Added by" column cell. */
  addedBy: string;
  /** Row menu: "Move to another knowledge base…" and level-based reasons. */
  kbMenu: KbRowMenuKnowledgeBase;
  selected: boolean;
  /** The file open in the reader beside the list. */
  opened?: boolean;
  hit?: KbSearchResultChunk;
  query: string;
  job?: PerRowJobStatus;
  menuOpen: boolean;
  onToggleSel: () => void;
  onOpen: (viaPointer?: boolean) => void;
  onMenuOpenChange: (open: boolean) => void;
  onReparse: () => void;
  onExtractRetry: () => void;
  onBindDocType: () => void;
  onDelete: () => void;
}) {
  const { t, f, selected, hit, query, job } = props;
  const locale = useLocale();
  const tm = typeMeta(f.filename);
  const state = pillStateFor(f, job?.status);
  const docHref = f.doc_type_id
    ? appPath(`/knowledge/extraction-tables/records/?view=tpl_${encodeURIComponent(f.doc_type_id)}`)
    : f.auto_classified_doc_type_id
      ? appPath(`/knowledge/extraction-tables/records/?view=tpl_${encodeURIComponent(f.auto_classified_doc_type_id)}`)
      : undefined;

  const failReason = kbFailReason(f);
  const pill = state === "parse_failed"
      ? <KbStatusPill state="parse_failed" onRetry={f.can_delete && kbFailRetryable(failReason) ? props.onReparse : undefined} retryName={f.filename} title={failReason ? t(`fail_reason.${failReason}`) : undefined} />
      : state === "extracting_failed"
        ? <KbStatusPill state="extracting_failed" onRetry={props.onExtractRetry} retryName={f.filename} />
        : <KbStatusPill
            sourceHealth={f.source_health}
            state={state}
            href={docHref}
            pct={state === "parsing" ? f.parse_progress_pct : null}
            jobProgress={job ? { completed_batches: job.completed_batches, total_batches: job.total_batches, rows_extracted: job.rows_extracted } : null}
          />;
  const loc = hit ? kbChunkLocation(t, hit) : null;

  return (
    <div
      className={`kb-grid kb-row ${selected ? "sel" : ""} ${hit ? "hit" : ""} ${props.opened ? "is-open" : ""}`}
      aria-current={props.opened ? "true" : undefined}
      style={{ gridTemplateColumns: props.cols }}
      data-testid="kb-files-row"
      data-file-id={f.file_id}
      onClick={(e) => { e.currentTarget.querySelector<HTMLButtonElement>(".kb-file-open")?.focus(); props.onOpen(e.detail > 0); }}
    >
      <div className="kb-cell">
        <span className={`kb-cb ${selected ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); props.onToggleSel(); }} role="checkbox" aria-label={t("files_view.select_file", { name: f.filename })} tabIndex={0} onKeyDown={(e) => { if (e.key === " ") { e.preventDefault(); e.stopPropagation(); props.onToggleSel(); } }} aria-checked={selected}>
          <IconCheck />
        </span>
      </div>
      <div className="kb-cell"><span className="kb-ftype" aria-hidden style={{ background: tm.color }}>{tm.tag}</span></div>
      <div className="kb-cell">
        <div className="kb-fname"><button type="button" className="ftext kb-file-open" title={f.filename} onClick={(e) => { e.stopPropagation(); e.currentTarget.focus(); props.onOpen(e.detail > 0); }}>{kbHighlight(f.filename, query)}</button></div>
        {f.newer_version ? (
          <div className="kb-snippet" data-testid="kb-row-newer-version">{t("files_view.newer_version", { version: f.newer_version.version_no })}</div>
        ) : null}
        {hit && (
          <div className="kb-snippet">
            {loc && <span className="loc" data-testid="kb-hit-loc">{loc}</span>}
            …{snippetText(hit.content, query)}…
          </div>
        )}
      </div>
      {props.showType && <div className="kb-cell kb-num">{tm.label}</div>}
      <div className="kb-cell kb-num">{formatBytes(f.size_bytes)}</div>
      <div className="kb-cell kb-added-by-cell" title={props.addedBy} data-testid="kb-added-by">{props.addedBy}</div>
      <div className="kb-cell kb-num kb-date-cell" title={formatShortDateTime(f.uploaded_at, locale)}>{fmtAgo(f.uploaded_at, t)}</div>
      <div className="kb-cell kb-status-cell">
        <span className="kb-status-slot" onClick={(e) => e.stopPropagation()}>{pill}</span>
        <KbRowMenu
          t={t}
          f={f}
          open={props.menuOpen}
          onOpenChange={props.onMenuOpenChange}
          onOpen={() => props.onOpen()}
          onBindDocType={props.onBindDocType}
          onReparse={props.onReparse}
          onDelete={props.onDelete}
          kbMenu={props.kbMenu}
        />
      </div>
    </div>
  );
}

interface KbRowMenuKnowledgeBase {
  moveLabel: string;
  moveReason: string;
  deleteReason: string;
  onMove: () => void;
}

/**
 * File-row ⋯ menu. Mount to body (useMenu / MenuFloating, design-document section 图层): previous inline
 * absolute overlays in final rows were clipped by `.kb-tablewrap { overflow: hidden }` (real browser showed only an edge),
 * inside hover-only `.kb-rowactions` (opacity 0), making open menus invisible after pointer exit / keyboard opening.
 * useMenu handles keyboard, Esc, outside clicks and focus restoration.
 */
function KbRowMenu({
  t, f, open, onOpenChange, onOpen, onBindDocType, onReparse, onDelete, kbMenu,
}: {
  t: Translator;
  f: KbFileDTO;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpen: () => void;
  onBindDocType: () => void;
  onReparse: () => void;
  onDelete: () => void;
  /** "Move to another knowledge base…" and the level-based reasons. */
  kbMenu: KbRowMenuKnowledgeBase;
}) {
  // Keep closeOnScroll off (see 6528df29f); close when the entire row scrolls outside list visibility, avoiding viewport-edge menu clamping.
  const menu = useMenu({ open, onOpenChange, placement: "bottom-end", offset: 4, closeWhenAnchorHidden: true });
  const canReparse = f.can_delete && kbFileState(f) === "failed" && kbFailRetryable(kbFailReason(f));
  return (
    <div className={`kb-rowactions${open ? " is-open" : ""}`}>
      <IconButton
        ref={menu.refs.setReference}
        label={t("manager.row_menu.more")}
        icon={<IconDots />}
        {...menu.getReferenceProps({ onClick: (e) => e.stopPropagation() })}
      />
      <MenuFloating menu={menu}>
        <div
          ref={menu.refs.setFloating}
          {...menu.getFloatingProps({
            className: "kb-pop kb-rowmenu",
            "aria-label": t("manager.row_menu.more"),
            // Portal clicks still bubble along React tree to row onClick (opens details); stop them here.
            onClick: (e) => e.stopPropagation(),
          })}
        >
          <KbRowMenuItem onSelect={onOpen} icon={<IconFolder />} label={t("manager.row_menu.details")} />
          <KbRowMenuItem onSelect={onBindDocType} icon={<IconTag />} label={t("manager.row_menu.bind_doctype")} />
          <KbRowMenuItem
            onSelect={kbMenu.onMove}
            disabled={!f.can_change_scope}
            reason={kbMenu.moveReason}
            icon={<IconFolder />}
            label={kbMenu.moveLabel}
          />
          {canReparse && (
            // Behavior batch A: reparse executes directly without deleting data; no red warning (only data-deleting items are dangerous).
            <KbRowMenuItem
              onSelect={onReparse}
              icon={<IconRetry />}
              label={t("manager.row_menu.reparse")}
            />
          )}
          <div className="kb-pop-sep" role="separator" />
          {/* I7/⑫: gate delete by can_delete — matches the drawer (which hides delete when !can_delete).
              Deletion confirms first; copy includes …. */}
          <KbRowMenuItem
            onSelect={onDelete}
            disabled={!f.can_delete}
            reason={kbMenu.deleteReason}
            danger={f.can_delete}
            icon={<IconTrash />}
            label={f.can_delete ? withConfirmEllipsis(t("manager.row_menu.delete")) : t("manager.row_menu.delete")}
          />
        </div>
      </MenuFloating>
    </div>
  );
}

function KbRowMenuItem({
  onSelect, disabled = false, reason, danger = false, icon, label,
}: {
  onSelect: () => void;
  disabled?: boolean;
  /** Disabled reason: second line visible and announced through aria-describedby (behavior batch A). */
  reason?: string;
  danger?: boolean;
  icon: React.ReactNode;
  label: string;
}) {
  const props = useMenuItem({ onSelect, disabled, label });
  const reasonId = useId();
  const shownReason = disabled && reason ? reason : null;
  return (
    <>
      <div
        className={`kb-opt${danger ? " danger" : ""}${disabled ? " disabled" : ""}`}
        aria-describedby={shownReason ? reasonId : undefined}
        {...props}
      >
        {icon}<span>{label}</span>
      </div>
      {shownReason ? <MenuItemReason id={reasonId}>{shownReason}</MenuItemReason> : null}
    </>
  );
}

/** The hit's words around the match: parser HTML (`<p>…</p>`, `&gt;`) is dropped first, as in the directory search. */
function snippetText(body: string, q: string) {
  const w = snippetWindow(readableChunkText(body), q);
  return (<>{w.before}{w.match && <mark>{w.match}</mark>}{w.after}</>);
}
