"use client";

/**
 * Knowledge base file reader (docs/sprints/kb-reader-matrix-panel-tables-2026-11-29, design A).
 *
 * Opening a file shows its content first. Tabs: Content (the file as it looks: PDF pages, Word, Markdown or text),
 * Paragraphs (its indexed text; a cited, searched or matrix paragraph is pinned, highlighted and scrolled into view) and
 * Details (knowledge base and access, uploader, size, categories and description, health). The header keeps the status,
 * the cite count, Use in chat, Download and a ⋯ menu (Move, Change visible scope, Extract to table, Delete…).
 *
 * Wide screens: a non-modal panel at the page edge, so the list beside it stays usable and a click on another row
 * switches the file. Phones: a full-screen dialog. `embedded` renders the same body inside another panel (the document
 * matrix side panel's View source), with a Back line instead of the close button.
 */

import { pageMarkerOnly, readableChunkText } from "@/lib/kb-snippet";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { KbSourceNavigation } from "./kb-source-navigation";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { DialogShell } from "@/components/ui/dialog";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { kbFileError } from "@/lib/kb-file-error";
import { kbFailReason, kbFileState, type KbFileState } from "@/lib/kb-file-status";
import {
  type KbChunkSummary,
  type KbFileDTO,
  type KbSearchResultChunk,
  deleteKbFile,
  downloadKbFileBlob,
  fetchKbFileChunks,
  formatBytes,
} from "@/lib/kb-api";
import { useMediaQuery } from "@/lib/use-media-query";
import { appPath } from "@/lib/base-path";
import { formatShortDateTime } from "@/lib/locale";
import { audienceLabelKey, knowledgeBaseHref } from "@/lib/knowledge-base-display";
import {
  getKnowledgeBase,
  getKnowledgeBaseMembers,
  knowledgeBaseOfFile,
  type KnowledgeBaseDTO,
} from "@/lib/knowledge-bases-api";

import { IconChat, IconChevL, IconDownload, IconX } from "./kb-icons";
import { KbPreviewContent, kbPreviewSupported } from "./kb-preview";
import { sidePanelEscape } from "./side-panel-escape";
import { KbFileHealth } from "./kb-file-health";
import { KbStatusPill, type ExtractionState } from "./kb-status-pill";
import { useKnowledgeBaseDirectory, useKnowledgeBaseNamer, useKnowledgeBasesEnabled } from "./bases/use-knowledge-bases";

type Translator = (key: string, values?: Record<string, string | number>) => string;

/** Hit-chunk location labels: “第 N 页” → chapter “…” → “第 N 段”; omit if none (design 02·D). */
export function kbChunkLocation(
  t: Translator,
  c: { page?: number | null; section_title?: string | null; chunk_index?: number | null },
): string | null {
  if (c.page != null) return t("files_view.loc_page", { n: c.page });
  if (c.section_title) return t("files_view.loc_section", { title: c.section_title });
  if (c.chunk_index != null) return t("files_view.loc_para", { n: c.chunk_index });
  return null;
}

/** Keyword highlighting (case-insensitive, every occurrence). */
export function kbHighlight(text: string, q: string): ReactNode {
  const needle = q.trim().toLowerCase();
  if (!needle) return text;
  const out: ReactNode[] = [];
  const lower = text.toLowerCase();
  let from = 0;
  for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, from)) {
    out.push(<Fragment key={`t${i}`}>{text.slice(from, i)}</Fragment>);
    out.push(<mark key={`m${i}`}>{text.slice(i, i + needle.length)}</mark>);
    from = i + needle.length;
  }
  out.push(<Fragment key="tail">{text.slice(from)}</Fragment>);
  return out;
}

type ShownChunk = Pick<KbChunkSummary, "chunk_id" | "content" | "page" | "section_title"> & {
  chunk_index: number | null;
};

/**
 * The chunk list without chunks that hold only a parser page marker (`## Page N`): their page labels the next chunk
 * instead, when that chunk has no page of its own. `keepId` (the pinned hit) always stays.
 */
export function foldPageMarkerChunks<T extends { chunk_id: string; content: string; page?: number | null }>(
  chunks: readonly T[],
  keepId?: string | null,
): T[] {
  const out: T[] = [];
  let carried: number | null = null;
  for (const c of chunks) {
    const marker = c.chunk_id === keepId ? null : pageMarkerOnly(c.content);
    if (marker !== null) {
      carried = marker;
      continue;
    }
    out.push(carried !== null && c.page == null ? { ...c, page: carried } : c);
    carried = null;
  }
  return out;
}

const PILL_STATE: Record<KbFileState, ExtractionState> = {
  uploading: "uploading",
  queued: "queued",
  processing: "parsing",
  ready: "chunks_only",
  failed: "parse_failed",
};

type ReaderTab = "content" | "paragraphs" | "details";

interface Props {
  file: KbFileDTO;
  onClose: () => void;
  /** Postdelete callback; omitted removes delete (read-only, e.g. matrix “查看原文”). */
  onDeleted?: () => void;
  /** Retry failed/stuck file (same list action). */
  onRetry?: () => void;
  /** “可见范围” text (space scope uses space name); defaults to scope name. */
  scopeLabel?: string;
  /** Content-deep-search matching chunk: pin/highlight/scroll into view (opens on Paragraphs). */
  hitChunk?: KbSearchResultChunk | null;
  /** Matching keyword for chunk highlighting. */
  hitQuery?: string;
  /** Pinned-chunk origin: content-deep-search (default) or chat-answer KB citation. */
  hitSource?: "search" | "citation" | "matrix";
  /** “在对话中使用”, same action as “资料库 › 文件”; omitted hides entry. */
  onUseInChat?: () => void;
  /** Opened with a pointer: focus the panel instead of the close button, so no focus ring shows until the keyboard is used. */
  openedWithPointer?: boolean;
  /** Change visible scope; omitted (no permission) hides entry. Replaced by `onMove` while knowledge bases are on. */
  onChangeScope?: () => void;
  /**
   * Knowledge bases (FEATURE_KNOWLEDGE_BASES): "Move to another knowledge base…" (the caller opens `KbMoveDialog`);
   * omitted hides the entry. Disabled with the reason while the file may not be moved (`can_change_scope`).
   */
  onMove?: () => void;
  /** Bind template; omitted hides entry. */
  onBindTemplate?: () => void;
  /** Rendered inside another panel (matrix View source): no container of its own, a Back line replaces the close button. */
  embedded?: { backLabel: string };
}

/** The tab a file opens on: a pinned paragraph opens Paragraphs; a file still processing or failed opens Details. */
function openingTab(file: KbFileDTO, hasHit: boolean): ReaderTab {
  if (hasHit) return "paragraphs";
  if (kbFileState(file) !== "ready") return "details";
  return kbPreviewSupported(file.mime_type) ? "content" : "paragraphs";
}

/** Compatibility name: every caller opens the reader through it. */
export function KbFileDrawer(props: Props) {
  return <KbFileReader {...props} />;
}

export function KbFileReader({
  file,
  onClose,
  onDeleted,
  onRetry,
  scopeLabel,
  hitChunk,
  hitQuery = "",
  hitSource = "search",
  onUseInChat,
  onChangeScope,
  onMove,
  onBindTemplate,
  openedWithPointer = false,
  embedded,
}: Props) {
  const t = useTranslations("knowledge_base.drawer");
  const tBases = useTranslations("knowledge_bases.drawer");
  const knowledgeBases = useKnowledgeBasesEnabled();
  const [navigationBusy, setNavigationBusy] = useState(false);
  const [navigationDirty, setNavigationDirty] = useState(false);
  const [closeQueued, setCloseQueued] = useState(false);
  const confirm = useConfirmDialog();
  const discardT = useTranslations("locale");
  const locale = useLocale();
  const tKb = useTranslations("knowledge_base");
  const tErr = useTranslations("knowledge_base.errors");
  const narrow = useMediaQuery("(max-width: 640px)");
  const state = kbFileState(file);
  const failReason = kbFailReason(file);
  const ready = state === "ready";
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chunks, setChunks] = useState<KbChunkSummary[] | null>(null);
  const [chunksLoading, setChunksLoading] = useState(false);
  const [tab, setTab] = useState<ReaderTab>(() => openingTab(file, Boolean(hitChunk)));
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // Another file (a click on another row) or another pinned paragraph opens on its own tab.
  const openingKey = `${file.file_id}:${hitChunk?.chunk_id ?? ""}`;
  const shownKey = useRef(openingKey);
  useEffect(() => {
    if (shownKey.current === openingKey) return;
    shownKey.current = openingKey;
    setTab(openingTab(file, Boolean(hitChunk)));
    setError(null);
    // The tab is chosen once per opened file, not on every refresh of the same file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openingKey]);

  // A description being saved when the reader is asked to close closes it once the save ends.
  const requestClose = async () => {
    if (navigationBusy) {
      setCloseQueued(true);
      return;
    }
    if (!navigationDirty || await confirm.confirm({ title: discardT("discard_title"), description: discardT("discard_description"), confirmLabel: discardT("discard_confirm"), tone: "discard" })) onClose();
  };
  useEffect(() => {
    if (!closeQueued || navigationBusy) return;
    setCloseQueued(false);
    if (!navigationDirty) onClose();
  }, [closeQueued, navigationBusy, navigationDirty, onClose]);

  useEffect(() => {
    if (file.parse_status !== "done") return;
    let cancelled = false;
    setChunksLoading(true);
    fetchKbFileChunks(file.file_id)
      .then((res) => {
        if (!cancelled) setChunks(Array.isArray(res.chunks) ? res.chunks : []);
      })
      .catch(() => {
        if (!cancelled) setChunks([]);
      })
      .finally(() => {
        if (!cancelled) setChunksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file.file_id, file.parse_status]);

  // Pin matching chunk; absent from list (display limit, etc.), prepend search result itself.
  const shownChunks = useMemo((): { c: ShownChunk; hit: boolean }[] | null => {
    if (!chunks) return null;
    const readable = foldPageMarkerChunks(chunks, hitChunk?.chunk_id);
    const list = readable.slice(0, 50);
    if (!hitChunk) return list.map((c) => ({ c, hit: false }));
    const found = readable.find((c) => c.chunk_id === hitChunk.chunk_id);
    // Chunk id without original text (chat-citation deep link), absent from list: never pin empty chunk.
    if (!found && !hitChunk.content) return list.map((c) => ({ c, hit: false }));
    const pinned: ShownChunk = found ?? {
      chunk_id: hitChunk.chunk_id,
      content: hitChunk.content,
      page: hitChunk.page,
      section_title: hitChunk.section_title,
      chunk_index: hitChunk.chunk_index ?? null,
    };
    return [
      { c: pinned, hit: true },
      ...list.filter((c) => c.chunk_id !== hitChunk.chunk_id).map((c) => ({ c, hit: false })),
    ];
  }, [chunks, hitChunk]);

  // Scroll the hit into view inside the reader body (scrollTop, not scrollIntoView, which would also scroll the page).
  // Content above it can finish loading after the hit appears (116, 2026-11-08: 2 of 3 citation opens); keep the hit in
  // place while it settles, until the reader scrolls or types.
  const hitShown = tab === "paragraphs" && Boolean(shownChunks?.some((x) => x.hit));
  useEffect(() => {
    if (!hitShown) return;
    const body = bodyRef.current;
    if (!body) return;
    const reveal = () => {
      const el = body.querySelector<HTMLElement>('[data-hit="true"]');
      if (el) body.scrollTop = Math.max(0, el.offsetTop - 12);
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    for (const child of Array.from(body.children)) observer.observe(child);
    const stop = () => {
      observer.disconnect();
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"] as const) body.removeEventListener(type, stop);
    };
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"] as const) body.addEventListener(type, stop, { passive: true });
    return stop;
  }, [hitShown]);

  // Panel (wide screens): focus moves in on open (the panel itself after a pointer open, so no focus ring shows; the
  // close button after a keyboard open). Esc closes it unless a modal above owns the key or the key edits a field.
  const panelMode = !embedded && !narrow;
  useEffect(() => {
    if (!panelMode) return;
    (openedWithPointer ? panelRef.current : closeRef.current ?? panelRef.current)?.focus({ preventScroll: true });
    // Only on open: switching files keeps focus where the click left it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelMode]);
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useEffect(() => {
    if (!panelMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (!sidePanelEscape(event)) return;
      void requestCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panelMode]);

  const handleDownload = async () => {
    setDownloading(true);
    setError(null);
    try {
      // fetch+blob ensures space headers sent (browser <a> omits custom headers).
      await downloadKbFileBlob(file.file_id, file.filename);
    } catch (e) {
      setError(tKb(kbFileError(e, "download")));
    } finally {
      setDownloading(false);
    }
  };

  const canDelete = Boolean(file.can_delete && onDeleted);
  const handleDelete = async () => {
    const yes = await confirm.confirm({
      title: t("delete_title", { name: file.filename }),
      description: t("delete_body"),
      confirmLabel: t("confirm_delete"),
      tone: "danger",
    });
    if (!yes) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteKbFile(file.file_id);
      onDeleted?.();
    } catch (e) {
      setError(tErr("delete_failed", { error: tKb(kbFileError(e, "delete")) }));
    } finally {
      setDeleting(false);
    }
  };

  const scopeText =
    scopeLabel ??
    (file.scope === "personal"
      ? t("scope_personal_desc")
      : tKb(`scope_${(file.scope as string) === "workspace" ? "space" : file.scope}`));
  const sizeText = file.chunks_count > 0
    ? t("size_chunks", { size: formatBytes(file.size_bytes), n: file.chunks_count })
    : formatBytes(file.size_bytes);

  const menuActions: RowAction[] = [];
  if (ready && knowledgeBases && onMove) {
    menuActions.push({
      id: "move",
      label: tBases("move"),
      onSelect: () => onMove(),
      disabled: !file.can_change_scope,
      disabledReason: file.can_change_scope ? undefined : tBases("move_reason"),
    });
  }
  if (ready && !knowledgeBases && onChangeScope) menuActions.push({ id: "scope", label: t("change_scope"), onSelect: () => onChangeScope() });
  if (ready && onBindTemplate) menuActions.push({ id: "bind", label: t("bind_template"), onSelect: () => onBindTemplate() });
  if (canDelete) menuActions.push({ id: "delete", label: t("delete"), danger: true, disabled: deleting, onSelect: () => void handleDelete() });
  const showDownload = ready || (!failReason && state !== "uploading");

  const notReadyWhy = failReason
    ? (failReason === "source_missing" ? t("preview_source_missing") : t("preview_processing_failed"))
    : t("preview_disabled_until_done");

  const header = (
    <header className="kbr-head">
      {embedded ? (
        <button type="button" className="kbr-back" onClick={() => void requestClose()} data-testid="kb-reader-back">
          <IconChevL /> {embedded.backLabel}
        </button>
      ) : null}
      <div className="kbr-titlerow">
        {narrow && !embedded && (
          <button type="button" className="kb-x" onClick={() => void requestClose()} aria-label={t("back_aria")}>
            <IconChevL />
          </button>
        )}
        <h2 className="kbr-name dr-name">{file.filename}</h2>
        {!narrow && !embedded && (
          <button ref={closeRef} type="button" className="kb-x" onClick={() => void requestClose()} aria-label={t("close_aria")}>
            <IconX />
          </button>
        )}
      </div>
      <div className="kbr-state dr-state">
        <KbStatusPill
          sourceHealth={file.source_health}
          state={PILL_STATE[state]}
          pct={state === "processing" ? file.parse_progress_pct : null}
        />
        {file.cite_count >= 1 && (
          <span className="dr-cited" data-testid="kb-drawer-cited">{t("cited_n", { n: file.cite_count })}</span>
        )}
      </div>
      {(ready && onUseInChat) || showDownload || menuActions.length > 0 ? (
        <div className="kbr-acts">
          {ready && onUseInChat && (
            <button type="button" className="kb-btn kb-btn-secondary" onClick={onUseInChat} data-testid="kb-drawer-use-in-chat">
              <IconChat /> {t("use_in_chat")}
            </button>
          )}
          {showDownload && (
            <button type="button" onClick={handleDownload} disabled={downloading} className="kb-btn kb-btn-secondary" data-testid="kb-download-link">
              <IconDownload /> {downloading ? "…" : t("download")}
            </button>
          )}
          {menuActions.length > 0 && (
            <RowActionsMenu label={t("more_actions", { name: file.filename })} actions={menuActions} busy={deleting} busyLabel={t("deleting")} />
          )}
        </div>
      ) : null}
    </header>
  );

  const notices = (
    <>
      {(state === "processing" || state === "queued" || state === "uploading") && (
        <div className="prog">
          <div className="t">{t("processing_title")}</div>
          <div className="d">{t("processing_sub")}</div>
          {state === "processing" && file.parse_progress_pct != null && (
            <div className="bar"><span style={{ width: `${file.parse_progress_pct}%` }} /></div>
          )}
        </div>
      )}
      {failReason && (
        <div className="reason">
          <div className="t">{t(`fail_title.${failReason}`)}</div>
          <div className="d">{tKb(`fail_reason.${failReason}`)}</div>
          <div className="r">
            {onRetry && (
              <button type="button" onClick={onRetry} className="kb-btn kb-btn-primary kb-btn-sm" data-testid="kb-drawer-retry">
                {t("retry")}
              </button>
            )}
            {/* Previous missing-original failure first guides parsing retry; download offered after success. */}
            {failReason !== "source_missing" && (
              <button type="button" onClick={handleDownload} disabled={downloading} className="kb-btn kb-btn-ghost kb-btn-sm" data-testid="kb-download-link">
                <IconDownload /> {downloading ? "…" : t("download_original")}
              </button>
            )}
          </div>
        </div>
      )}
      {file.newer_version ? (
        <div className="prog" data-testid="kb-drawer-newer-version">
          <div className="t">{t("newer_version_title", { version: file.newer_version.version_no })}</div>
          <div className="d">{t("newer_version_body")}</div>
          <div className="r">
            <a className="kb-btn kb-btn-ghost kb-btn-sm" href={appPath("/files/")}>{t("newer_version_open_files")}</a>
          </div>
        </div>
      ) : null}
      {error && (
        <p role="alert" className="dr-error">
          {error}
        </p>
      )}
    </>
  );

  const paragraphs = !ready ? (
    <div className="why">{notReadyWhy}</div>
  ) : (
    <section className="dr-chunks" data-testid="kb-chunks-section" aria-label={t("tab_paragraphs")}>
      {chunksLoading && <div className="kb-skel" />}
      {!chunksLoading && shownChunks !== null && shownChunks.length === 0 && (
        <div className="why">{t("no_chunks_yet")}</div>
      )}
      {shownChunks && shownChunks.length > 0 && (
        <div className="chunks">
          {shownChunks.map(({ c, hit }) => {
            const loc = kbChunkLocation(tKb, c);
            const locText = hit ? [loc, t(hitSource === "citation" ? "cited_hit" : hitSource === "matrix" ? "matrix_hit" : "search_hit")].filter(Boolean).join(" · ") : loc;
            const text = readableChunkText(c.content);
            const body = text.length > 300 ? `${text.slice(0, 300)}…` : text;
            return (
              <div
                key={c.chunk_id}
                className={`chunk${hit ? " hit" : ""}`}
                data-testid="kb-chunk-card"
                data-chunk-id={c.chunk_id}
                data-hit={hit ? "true" : undefined}
              >
                {locText && <span className="loc">{locText}</span>}
                <p>{hit ? kbHighlight(body, hitQuery) : body}</p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  const content = !ready ? (
    <div className="why">{notReadyWhy}</div>
  ) : kbPreviewSupported(file.mime_type) ? (
    <KbPreviewContent key={`${file.file_id}:${file.version}`} file={file} />
  ) : (
    <div className="kbr-unsupported" data-testid="kb-reader-unsupported">
      <p>{t("content_unsupported")}</p>
      <button type="button" className="kb-btn kb-btn-secondary kb-btn-sm" onClick={() => setTab("paragraphs")}>{t("open_paragraphs")}</button>
    </div>
  );

  const details = (
    <>
      <dl className="meta">
        {knowledgeBases ? (
          <KnowledgeBaseRows file={file} fallback={scopeText} />
        ) : (
          <>
            <dt>{t("meta_scope")}</dt>
            <dd>{scopeText}</dd>
          </>
        )}
        <dt>{t("meta_uploaded_by")}</dt>
        <dd>{file.uploaded_by_name ?? "—"}</dd>
        <dt>{t("meta_uploaded_at")}</dt>
        <dd>{formatShortDateTime(file.uploaded_at, locale)}</dd>
        <dt>{t("meta_size")}</dt>
        <dd>
          {sizeText}
          {file.truncated_rows ? (
            <span className="dr-note" data-testid="kb-truncated-rows">
              {t("truncated_rows", { indexed: file.truncated_rows.indexed.toLocaleString(), total: file.truncated_rows.total.toLocaleString() })}
            </span>
          ) : null}
        </dd>
      </dl>
      {ready && <KbSourceNavigation key={`${file.file_id}:${file.version}`} file={file} readOnly={!onDeleted} onDirtyChange={setNavigationDirty} onBusyChange={setNavigationBusy} />}
      <KbFileHealth fileId={file.file_id} version={file.version} allowActions={Boolean(file.can_delete)} />
    </>
  );

  const reader = (
    <>
      {header}
      <Tabs<ReaderTab> value={tab} onValueChange={setTab} idBase={`kbr-${file.file_id}`}>
        <TabList appearance="underline" className="kbr-tabs" aria-label={t("tabs_label")}>
          <Tab value="content" data-testid="kb-reader-tab-content">{t("tab_content")}</Tab>
          <Tab value="paragraphs" data-testid="kb-reader-tab-paragraphs">
            {t("tab_paragraphs")}
            {file.chunks_count > 0 ? <span className="cnt">{file.chunks_count}</span> : null}
          </Tab>
          <Tab value="details" data-testid="kb-reader-tab-details">{t("tab_details")}</Tab>
        </TabList>
        <div className="kbr-body dr-bd" ref={bodyRef}>
          {notices}
          <TabPanel value="content" className="kbr-panel kbr-panel--content">{content}</TabPanel>
          <TabPanel value="paragraphs" className="kbr-panel">{paragraphs}</TabPanel>
          {/* Details stay mounted: an unsaved description survives a look at the content. */}
          <TabPanel value="details" className="kbr-panel" keepMounted>{details}</TabPanel>
        </div>
      </Tabs>
      {confirm.dialog}
    </>
  );

  if (embedded) {
    return <div className="kb-drawer-panel kbr kbr--embedded" data-testid="kb-file-drawer">{reader}</div>;
  }
  if (narrow) {
    return (
      // Phones: a full-screen dialog; DialogShell owns Esc, focus return and the inert background.
      <DialogShell
        presentation="center"
        onClose={() => void requestClose()}
        busy={navigationBusy || deleting}
        label={file.filename}
        backdropClassName="kb-drawer-overlay"
        panelClassName="kb-drawer-panel kbr"
        panelProps={{
          "data-testid": "kb-file-drawer",
          "data-dialog-initial-focus": openedWithPointer ? "" : undefined,
        } as React.HTMLAttributes<HTMLDivElement>}
      >
        {reader}
      </DialogShell>
    );
  }
  return createPortal(
    <aside
      ref={panelRef}
      className="kb-drawer-panel kbr kbr--panel"
      role="dialog"
      aria-modal="false"
      aria-label={file.filename}
      tabIndex={-1}
      data-testid="kb-file-drawer"
    >
      {reader}
    </aside>,
    document.body,
  );
}

/**
 * Knowledge bases (FEATURE_KNOWLEDGE_BASES, PRD §4.5): "Knowledge base" (a link to its page) and "Who has access" (its
 * audience and how many people can use and edit it, read lazily from its member summary, plus "View members").
 * A knowledge base outside this Space's directory (opened from a citation) is read by its ID; a default one there
 * falls back to today's visibility text.
 */
function KnowledgeBaseRows({ file, fallback }: { file: KbFileDTO; fallback: string }) {
  const t = useTranslations("knowledge_bases.drawer");
  const tCommon = useTranslations("knowledge_bases.common");
  const nameOf = useKnowledgeBaseNamer();
  const { directory, loading } = useKnowledgeBaseDirectory();
  const listed = knowledgeBaseOfFile(file, directory);
  const namedId = file.knowledge_base_id ?? null;
  const [fetched, setFetched] = useState<KnowledgeBaseDTO | null>(null);
  const lookUp = !loading && !listed && namedId !== null;
  useEffect(() => {
    if (!lookUp || !namedId) return;
    let cancelled = false;
    getKnowledgeBase(namedId)
      .then((kb) => { if (!cancelled) setFetched(kb); })
      .catch(() => { if (!cancelled) setFetched(null); });
    return () => { cancelled = true; };
  }, [lookUp, namedId]);
  const kb = listed ?? (fetched && fetched.id === namedId ? fetched : null);

  const kbId = kb?.id ?? null;
  const shared = Boolean(kb && kb.home !== "personal");
  const [summary, setSummary] = useState<{ id: string; people: number; editors: number } | null>(null);
  useEffect(() => {
    if (!kbId || !shared) return;
    let cancelled = false;
    getKnowledgeBaseMembers(kbId)
      .then((members) => {
        if (!cancelled) setSummary({ id: kbId, people: members.summary.people, editors: members.summary.edit + members.summary.manage });
      })
      .catch(() => { if (!cancelled) setSummary(null); });
    return () => { cancelled = true; };
  }, [kbId, shared]);

  if (!kb) {
    return (
      <>
        <dt>{t("knowledge_base")}</dt>
        <dd data-testid="kb-drawer-knowledge-base">{loading ? <span className="kb-drawer-kb-loading">{tCommon("loading")}</span> : fallback}</dd>
      </>
    );
  }
  const audience = tCommon(audienceLabelKey(kb));
  const counts = summary && summary.id === kb.id ? summary : null;
  const line = !counts
    ? audience
    : counts.editors > 0 && counts.editors < counts.people
      ? t("access_summary_editors", { audience, people: counts.people, editors: counts.editors })
      : t("access_summary", { audience, people: counts.people });
  return (
    <>
      <dt>{t("knowledge_base")}</dt>
      <dd data-testid="kb-drawer-knowledge-base">
        <a href={appPath(knowledgeBaseHref(kb.id))} className="kb-drawer-kb-link">{nameOf(kb)}</a>
      </dd>
      <dt>{t("access")}</dt>
      <dd data-testid="kb-drawer-access">
        <span>{line}</span>
        {shared ? (
          <a href={appPath(knowledgeBaseHref(kb.id, { tab: "members" }))} className="kb-drawer-members-link">
            {t("view_members")}
          </a>
        ) : null}
      </dd>
    </>
  );
}
