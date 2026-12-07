"use client";

import { appFetch as fetch, appPath } from "@/lib/base-path";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { useTranslations } from "next-intl";
import { formatDateTime, getCurrentLocale } from "@/lib/locale";
import { useFocusedItemScroll } from "@/lib/use-focused-item-scroll";
import {
  deriveArtifactViewerProfile,
  normalizeViewerMode,
  viewerModesForProfile,
} from "@/lib/artifact-viewer-profile";
import type { ResultsViewerMode } from "@/lib/results-workspace-route";
import {
  artifactResultRole,
  deriveArtifactCapabilities,
  type ArtifactResultRole,
  type ResultCapability,
} from "@/lib/results-workspace-model";
import { trackResultsWorkspace } from "@/lib/results-workspace-metrics";
import { toast } from "@/lib/use-toast";
import {
  classifyResultsError,
  classifyResultsResponse,
  ResultsWorkspaceError,
  type ResultsWorkspaceErrorClass,
} from "@/lib/results-workspace-errors";
import { X } from "@/components/icons";
import { CopyButton } from "@/components/ui/copy-button";
import { EmptyState } from "@/components/ui/state-block";
import { fileExtension } from "@/lib/file-type-icon";
import { Tab, TabList, Tabs } from "@/components/ui/tabs";
import { ArtifactPreview, type PresentationEditHost } from "./artifact-preview";
import { isPresentationEditing } from "./presentation-edit/handoff";
import { ResultObjectActions, type CompactResultToolbar } from "./result-object-actions";
import type { CanvasExportFmt } from "@/lib/api";
import { useArtifactRepresentation } from "@/lib/use-artifact-representation";

/**
 * Data tab files v1 (#100): list current-session artifacts + open previews.
 *
 * Dependencies:
 * - GET /api/v1/sessions/:sid/artifacts → SessionArtifactListDTO
 * - GET /api/v1/files/:id/representations/:mode → independent Preview/Raw/Details
 * - GET /api/v1/files/:id (download link)
 *
 * Without a valid backend session_id, empty state guides users to send a message first to produce files.
 */

export type ArtifactItem = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  source: string;
  created_at: string;
  preview_available: boolean;
  // Sprint pptx-from-template M1: asset-model fields. `kind` drives the badge
  // (DECK/WEB/UP/DATA/SBX/EXP); `trust` drives the unverified marker.
  kind?: string;
  origin?: string;
  trust?: string;
  created_by_turn?: string | null;
  producer_kind?: string | null;
  derived_from?: string | null;
  manifest_artifact_id?: string | null;
};
export type ArtifactScope = "session" | "report";
/**
 * Why the focused file cannot be shown, once the workbench has checked (owner Results): `latestVersion` when only
 * this version was removed (pruned or deleted) and the file has a newer one, `null` when nothing of the file
 * remains. Leave the prop out while the cause is unknown; the viewer then shows the generic message with Retry.
 */
export type FocusedMissing = {
  latestVersion: { number: number; onOpen: () => void } | null;
  /**
   * Cleanup removed it as a process file (its owner only): `message` names the file, and `resultFile` is the Turn's
   * final file while it still exists.
   */
  cleaned?: { message: string; resultFile: { filename: string; onOpen: () => void } | null } | null;
};
export type ArtifactRefreshReason =
  | "retry"
  | "turn-terminal"
  | "export-completed"
  | "document-published"
  | "window-focus"
  | "permissions-changed"
  | "presentation-edited";
type ExportFmt = CanvasExportFmt;

export function fmtArtifactSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Sprint pptx-from-template M1: badge keyed on the asset `kind` (NOT the
// overloaded `source` — fixes the pre-existing stale "sandbox" case that never
// matched the real "python_sandbox"/"sandbox_output" source values).
function kindLabel(
  kind: string | undefined, source: string,
): { text: string; color: string } {
  switch (kind) {
    case "deliverable":    return { text: "OUT", color: "var(--c-accent)" };
    case "web_clip":       return { text: "WEB", color: "#6366f1" };
    case "user_upload":    return { text: "UP", color: "#10b981" };
    case "tool_data":      return { text: "DATA", color: "var(--c-accent-2, #3F7A65)" };
    case "sandbox_output": return { text: "SBX", color: "#8b5cf6" };
    case "canvas_export":  return { text: "EXP", color: "#f59e0b" };
    default:
      // Legacy rows with no kind → derive from source for back-compat.
      if (source === "bi_fetch_rows") return { text: "DATA", color: "var(--c-accent)" };
      if (source === "python_sandbox" || source === "sandbox_output")
        return { text: "SBX", color: "#8b5cf6" };
      if (source === "upload") return { text: "UP", color: "#10b981" };
      if (source === "canvas_export") return { text: "EXP", color: "#f59e0b" };
      return { text: (kind || source || "?").slice(0, 4).toUpperCase(), color: "var(--c-ink-3)" };
  }
}

function artifactListPath(sid: string, scope: ArtifactScope): string {
  return scope === "report"
    ? `/api/v1/canvas/by-session/${encodeURIComponent(sid)}/artifacts`
    : `/api/v1/sessions/${encodeURIComponent(sid)}/artifacts`;
}

function artifactDownloadPath(sid: string, id: string, scope: ArtifactScope): string {
  return appPath(scope === "report"
    ? `/api/v1/canvas/by-session/${encodeURIComponent(sid)}/artifacts/${encodeURIComponent(id)}`
    : `/api/v1/files/${encodeURIComponent(id)}`);
}

function artifactContentPath(sid: string, id: string, scope: ArtifactScope): string {
  return appPath(scope === "report"
    ? `/api/v1/canvas/by-session/${encodeURIComponent(sid)}/artifacts/${encodeURIComponent(id)}`
    : `/api/v1/sessions/${encodeURIComponent(sid)}/artifacts/${encodeURIComponent(id)}/content`);
}

function exportFormat(filename: string): ExportFmt | null {
  const suffix = filename.toLowerCase().split(".").pop();
  return suffix === "pdf" || suffix === "pptx" || suffix === "xlsx" || suffix === "docx"
    ? suffix
    : null;
}

async function fetchArtifacts(sid: string, scope: ArtifactScope, q?: string): Promise<ArtifactItem[]> {
  const path = artifactListPath(sid, scope);
  const r = await fetch(q ? `${path}?${new URLSearchParams({ q })}` : path);
  // ξ C3: 404 means session not yet in session_store (Data tab opened before new turn done,
  // or session truly missing). Treat 404 as empty array + empty state, not an error; actual errors (500/4xx) still throw.
  if (r.status === 404 && scope === "session") {
    return [];
  }
  if (!r.ok) throw new ResultsWorkspaceError(classifyResultsResponse(r.status));
  const data = await r.json();
  return data.items ?? [];
}

export function useArtifactItems(
  sessionId: string | null,
  scope: ArtifactScope,
  search = "",
  enabled = true,
): {
  items: ArtifactItem[] | null;
  error: ResultsWorkspaceErrorClass | null;
  retry: () => void;
  refresh: (reason: ArtifactRefreshReason) => Promise<ArtifactItem[]>;
} {
  const requestKey = `${scope}:${sessionId ?? ""}:${search}`;
  const [items, setItems] = useState<ArtifactItem[] | null>(null);
  const [error, setError] = useState<ResultsWorkspaceErrorClass | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const activeRequestKeyRef = useRef(requestKey);
  const requestGenerationRef = useRef(0);
  activeRequestKeyRef.current = requestKey;

  const refresh = useCallback(async (
    _reason: ArtifactRefreshReason,
  ): Promise<ArtifactItem[]> => {
    if (!enabled) return [];
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    const loadKey = requestKey;
    if (!sessionId) {
      if (
        activeRequestKeyRef.current === loadKey
        && requestGenerationRef.current === generation
      ) {
        setItems([]);
        setError(null);
        setLoadedFor(loadKey);
      }
      return [];
    }
    try {
      const rows = await fetchArtifacts(
        sessionId,
        scope,
        search || undefined,
      );
      if (
        activeRequestKeyRef.current === loadKey
        && requestGenerationRef.current === generation
      ) {
        setItems(rows);
        setError(null);
        setLoadedFor(loadKey);
        return rows;
      }
      return [];
    } catch (cause) {
      if (
        activeRequestKeyRef.current === loadKey
        && requestGenerationRef.current === generation
      ) {
        setItems([]);
        setError(classifyResultsError(cause));
        setLoadedFor(loadKey);
      }
      return [];
    }
  }, [enabled, requestKey, scope, search, sessionId]);
  const retry = useCallback(() => {
    void refresh("retry");
  }, [refresh]);

  useEffect(() => {
    if (enabled) return;
    requestGenerationRef.current += 1;
    setItems(null);
    setError(null);
    setLoadedFor(null);
  }, [enabled, requestKey]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => {
      void refresh("permissions-changed");
    }, search ? 200 : 0);
    return () => {
      clearTimeout(timer);
    };
  }, [enabled, refresh, search]);

  if (!enabled) return { items: null, error: null, retry, refresh };
  return loadedFor === requestKey
    ? { items, error, retry, refresh }
    : { items: null, error: null, retry, refresh };
}

export function DataTabFiles({
  sessionId,
  scope = "session",
  focusArtifactId = null,
  onFocusedArtifactChange,
  onRegenerateExport,
  viewerMode,
  onViewerModeChange,
  viewerOnly = false,
  compactToolbar,
  headerHost,
  artifactItems,
  artifactItemsError = null,
  onArtifactItemsRetry,
  onReferenceArtifact,
  onDownloadArtifact,
  resultCapabilities,
  resultRole,
  downloadLabel,
  onOpenArtifactHistory,
  onOpenFailed,
  presentationEdit,
  focusedMissing = null,
  missingBackAction = null,
}: {
  sessionId: string | null;
  scope?: ArtifactScope;
  focusArtifactId?: string | null;
  onFocusedArtifactChange?: (artifactId: string | null) => void;
  onRegenerateExport?: (fmt: ExportFmt) => void;
  viewerMode?: ResultsViewerMode;
  onViewerModeChange?: (
    mode: ResultsViewerMode,
    history?: "push" | "replace",
  ) => void;
  viewerOnly?: boolean;
  compactToolbar?: CompactResultToolbar;
  /** Results pane redesign §6: the file's title and actions render here, in the Results header row. */
  headerHost?: HTMLElement | null;
  artifactItems?: ArtifactItem[] | null;
  artifactItemsError?: ResultsWorkspaceErrorClass | null;
  onArtifactItemsRetry?: () => void;
  onReferenceArtifact?: (item: ArtifactItem) => void;
  onDownloadArtifact?: (item: ArtifactItem) => void;
  resultCapabilities?: ReadonlySet<ResultCapability>;
  resultRole?: ArtifactResultRole;
  downloadLabel?: string;
  onOpenArtifactHistory?: (trigger?: HTMLElement) => void;
  onOpenFailed?: (errorClass: ResultsWorkspaceErrorClass) => void;
  /** Owner Results only: lets a deck be edited in place (pptx-inline-edit design §7). */
  presentationEdit?: Omit<PresentationEditHost, "sessionId">;
  focusedMissing?: FocusedMissing | null;
  /** Where the reader goes back to from a file that cannot be shown (the chat, report or Results list). */
  missingBackAction?: { label: string; onSelect: () => void } | null;
}) {
  const t = useTranslations("data_files");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ArtifactItem | null>(null);
  const getArtifactId = useCallback((item: ArtifactItem) => item.id, []);
  const useProvidedItems = viewerOnly && artifactItems !== undefined;
  const fetched = useArtifactItems(
    sessionId,
    scope,
    search,
    !useProvidedItems,
  );
  const items = useProvidedItems ? artifactItems : fetched.items;
  const err = useProvidedItems ? artifactItemsError : fetched.error;
  const retryItems = useProvidedItems ? onArtifactItemsRetry : fetched.retry;
  // The viewer shows the file its route names. An earlier selection must not
  // stand in for a file that is missing from the list, or Download would
  // fetch a different file than the one the user opened.
  const listedSelected = viewerOnly && focusArtifactId
    ? items?.find((item) => item.id === focusArtifactId) ?? null
    : selected && items?.some((item) => item.id === selected.id) ? selected : null;
  // A deck open in the editor keeps its viewer while the list drops that version for a moment (a newer
  // version arrived and the list is located again); remounting would discard the unsaved edits.
  const lastViewerItemRef = useRef<ArtifactItem | null>(null);
  const retainedForEditing = viewerOnly && focusArtifactId && !listedSelected
    && lastViewerItemRef.current?.id === focusArtifactId && isPresentationEditing(focusArtifactId)
    ? lastViewerItemRef.current
    : null;
  const visibleSelected = listedSelected ?? retainedForEditing;
  if (viewerOnly && listedSelected) lastViewerItemRef.current = listedSelected;
  const reportedOpenFailureRef = useRef<string | null>(null);

  useEffect(() => {
    let failure: ResultsWorkspaceErrorClass | null = null;
    if (retainedForEditing) return;
    if (viewerOnly && err) failure = err;
    else if (viewerOnly && items && focusArtifactId && !items.some((item) => item.id === focusArtifactId)) {
      failure = "unavailable";
    }
    const key = failure ? `${focusArtifactId ?? "list"}:${failure}` : null;
    if (!key) {
      reportedOpenFailureRef.current = null;
      return;
    }
    if (reportedOpenFailureRef.current === key) return;
    reportedOpenFailureRef.current = key;
    onOpenFailed?.(failure as ResultsWorkspaceErrorClass);
  }, [err, focusArtifactId, items, onOpenFailed, retainedForEditing, viewerOnly]);

  useFocusedItemScroll({
    focusId: focusArtifactId,
    items,
    dataAttribute: "data-artifact-id",
    searchValue: search,
    getItemId: getArtifactId,
    setSearchValue: setSearch,
    setSelectedItem: setSelected,
  });

  // The viewer body's own states: the pane is the frame, so they have no card (layout="plain").
  if (!sessionId) {
    return <EmptyState layout="plain" announce="off" title={t("empty_no_session")} />;
  }

  if (viewerOnly) {
    const retry = retryItems ? { label: t("retry"), onClick: retryItems } : undefined;
    if (err && !retainedForEditing) {
      return <EmptyState kind="error" layout="plain" title={t(`error_${err}`)} primaryAction={retry} />;
    }
    if (!items && !retainedForEditing) {
      return <EmptyState kind="loading" layout="plain" title={t("loading")} />;
    }
    if (focusArtifactId && !visibleSelected) {
      if (!items) return <EmptyState kind="loading" layout="plain" title={t("loading")} />;
      const back = missingBackAction ? { label: missingBackAction.label, onClick: missingBackAction.onSelect } : undefined;
      const latest = focusedMissing?.latestVersion;
      if (latest) {
        // Only this version is gone. The newer one opens on request, never by itself: it may differ from what the
        // chat card delivered.
        return (
          <EmptyState
            layout="plain"
            title={t("version_unavailable_title")}
            body={t("version_unavailable_body", { number: latest.number })}
            primaryAction={{ label: t("open_latest_version", { number: latest.number }), onClick: latest.onOpen }}
            secondaryActions={back ? [back] : undefined}
            data-testid="focused-version-unavailable"
          />
        );
      }
      const cleaned = focusedMissing?.cleaned;
      if (cleaned) {
        const openResult = cleaned.resultFile
          ? { label: t("open_result_file", { filename: cleaned.resultFile.filename }), onClick: cleaned.resultFile.onOpen }
          : undefined;
        return (
          <EmptyState
            layout="plain"
            title={t("focused_gone_title")}
            body={cleaned.message}
            primaryAction={openResult ?? back}
            secondaryActions={openResult && back ? [back] : undefined}
            data-testid="focused-file-cleaned"
          />
        );
      }
      if (focusedMissing) {
        return (
          <EmptyState
            layout="plain"
            title={t("focused_gone_title")}
            body={t("focused_gone_body")}
            primaryAction={back ?? retry}
            secondaryActions={back && retry ? [retry] : undefined}
            data-testid="focused-file-gone"
          />
        );
      }
      return (
        <EmptyState
          layout="plain"
          title={t("focused_missing")}
          primaryAction={retry}
          secondaryActions={back ? [back] : undefined}
        />
      );
    }
    if (!visibleSelected) {
      return <EmptyState layout="plain" title={t("focused_missing")} />;
    }
    return (
      <FilePreviewer
        key={visibleSelected.id}
        item={visibleSelected}
        sessionId={sessionId}
        scope={scope}
        standalone
        compactToolbar={compactToolbar}
        headerHost={headerHost}
        viewerMode={viewerMode}
        onViewerModeChange={onViewerModeChange}
        onRegenerateExport={onRegenerateExport}
        onReference={onReferenceArtifact
          ? () => onReferenceArtifact(visibleSelected)
          : undefined}
        onDownload={onDownloadArtifact
          ? () => onDownloadArtifact(visibleSelected)
          : undefined}
        capabilities={resultCapabilities}
        resultRole={resultRole}
        downloadLabel={downloadLabel}
        onOpenHistory={onOpenArtifactHistory}
        onOpenFailed={onOpenFailed}
        presentationEdit={presentationEdit}
        onClose={onFocusedArtifactChange
          ? () => onFocusedArtifactChange(null)
          : undefined}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", maxWidth: 860, width: "100%", margin: "0 auto" }}>
      <div style={{
        padding: "10px 14px", borderBottom: "1px solid var(--c-line)",
        display: "flex", gap: 10, alignItems: "center",
      }}>
        <input
          type="text"
          placeholder={t("search_placeholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            flex: 1, padding: "6px 10px", fontSize: "0.75rem",
            background: "var(--c-surface-2)",
            border: "1px solid var(--c-line)", borderRadius: 4,
            color: "var(--c-ink)",
          }}
        />
        <span style={{ fontSize: "0.6875rem", color: "var(--c-ink-3)" }}>
          {items ? t("count", { count: items.length }) : t("loading")}
        </span>
      </div>

      {err ? (
        <div style={{ padding: 20, color: "var(--c-err, crimson)" }}>
          {t(`error_${err}`)}
          {retryItems ? (
            <button type="button" onClick={retryItems}>{t("retry")}</button>
          ) : null}
        </div>
      ) : null}

      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* File-card list */}
        <div style={{
          width: visibleSelected ? "40%" : "100%",
          overflowY: "auto", padding: 14,
          display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
          gap: 10, alignContent: "start",
          borderRight: visibleSelected ? "1px solid var(--c-line)" : "none",
        }}>
          {items && items.length === 0 ? (
            <div style={{ gridColumn: "1/-1", color: "var(--c-ink-3)", fontSize: "0.75rem" }}>
              {t("session_empty")}
            </div>
          ) : null}
          {items?.map((it) => {
            const src = kindLabel(it.kind, it.source);
            const unverified = it.trust === "unverified";
            const legacyExport = it.trust?.startsWith("export_copy_legacy_") ?? false;
            const isDeck = it.kind === "deliverable";
            const active = visibleSelected?.id === it.id;
            return (
              <button
                key={it.id}
                data-artifact-id={it.id}
                type="button"
                onClick={() => {
                  setSelected(it);
                  onFocusedArtifactChange?.(it.id);
                }}
                style={{
                  textAlign: "left",
                  padding: "10px 12px",
                  background: active ? "var(--c-surface-2)" : "var(--c-surface)",
                  border: `1px solid ${
                    active || focusArtifactId === it.id ? "var(--c-accent)" : "var(--c-line)"
                  }`,
                  borderRadius: 6,
                  cursor: it.preview_available ? "pointer" : "default",
                  fontFamily: "inherit",
                  color: "var(--c-ink)",
                  display: "flex", flexDirection: "column", gap: 6,
                }}
              >
                <div style={{
                  display: "flex", gap: 6, alignItems: "center",
                }}>
                  <span style={{
                    fontSize: "0.5625rem", padding: "1px 5px", borderRadius: 3,
                    color: src.color, border: `1px solid ${src.color}40`,
                    fontFamily: "var(--font-v2-mono)", fontWeight: 600,
                  }}>{src.text}</span>
                  {unverified ? (
                    <span title={t("unverified_hint")} style={{
                      fontSize: "0.5625rem", padding: "1px 5px", borderRadius: 3,
                      color: "var(--c-err-ink)", border: "1px solid var(--c-err-line)",
                      fontFamily: "var(--font-v2-mono)", fontWeight: 600,
                    }}>{t("unverified")}</span>
                  ) : null}
                  {legacyExport ? (
                    <span title={t("export_legacy_hint")} style={{
                      fontSize: "0.5625rem", padding: "1px 5px", borderRadius: 3,
                      color: "var(--c-warn-ink)", border: "1px solid var(--c-warn-line)",
                      fontFamily: "var(--font-v2-mono)", fontWeight: 600,
                    }}>{t("export_legacy")}</span>
                  ) : null}
                  <span style={{ fontSize: "0.625rem", color: "var(--c-ink-3)" }}>
                    {fmtArtifactSize(it.size)}
                  </span>
                  {isDeck ? (
                    // Deliverable deck → prominent download (does not open preview).
                    <a
                      href={artifactDownloadPath(sessionId, it.id, scope)}
                      download={it.filename}
                      onClick={(e) => e.stopPropagation()}
                      title={t("download")}
                      style={{
                        marginLeft: "auto", fontSize: "0.6875rem", fontWeight: 600,
                        color: "var(--c-accent)", textDecoration: "none",
                      }}
                    >⬇ {t("download")}</a>
                  ) : null}
                </div>
                <div style={{
                  fontSize: "0.75rem", fontWeight: 500,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                }}>
                  {it.filename}
                </div>
                <div style={{ fontSize: "0.625rem", color: "var(--c-ink-3)" }}>
                  {/* Feishu 07.06 #27: malformed created_at gives Invalid Date; formatDateTime
                      (Intl.DateTimeFormat) throws RangeError, crashing the card list. Guard invalid dates. */}
                  {(() => {
                    const d = new Date(it.created_at);
                    return Number.isNaN(d.getTime())
                      ? (it.created_at ?? "")
                      : formatDateTime(d, getCurrentLocale());
                  })()}
                </div>
              </button>
            );
          })}
        </div>

        {/* Preview panel */}
        {visibleSelected ? (
          <FilePreviewer
            key={visibleSelected.id}
            item={visibleSelected}
            sessionId={sessionId}
            scope={scope}
            onClose={() => setSelected(null)}
            onRegenerateExport={onRegenerateExport}
            onReference={onReferenceArtifact
              ? () => onReferenceArtifact(visibleSelected)
              : undefined}
            onDownload={onDownloadArtifact
              ? () => onDownloadArtifact(visibleSelected)
              : undefined}
            onOpenFailed={onOpenFailed}
          />
        ) : null}
      </div>
    </div>
  );
}

export function FilePreviewer({
  item,
  sessionId,
  scope,
  onClose,
  standalone = false,
  compactToolbar,
  headerHost,
  viewerMode,
  onViewerModeChange,
  onRegenerateExport,
  onReference,
  onDownload,
  capabilities: capabilitiesProp,
  resultRole: resultRoleProp,
  downloadLabel,
  onOpenHistory,
  onOpenFailed,
  presentationEdit,
}: {
  item: ArtifactItem;
  sessionId: string;
  scope: ArtifactScope;
  onClose?: () => void;
  standalone?: boolean;
  compactToolbar?: CompactResultToolbar;
  headerHost?: HTMLElement | null;
  viewerMode?: ResultsViewerMode;
  onViewerModeChange?: (
    mode: ResultsViewerMode,
    history?: "push" | "replace",
  ) => void;
  onRegenerateExport?: (fmt: ExportFmt) => void;
  onReference?: () => void;
  onDownload?: () => void;
  capabilities?: ReadonlySet<ResultCapability>;
  resultRole?: ArtifactResultRole;
  downloadLabel?: string;
  onOpenHistory?: (trigger?: HTMLElement) => void;
  onOpenFailed?: (errorClass: ResultsWorkspaceErrorClass) => void;
  presentationEdit?: Omit<PresentationEditHost, "sessionId">;
}) {
  const dataT = useTranslations("data_files");
  // Feishu 07.06 #21: unified ArtifactPreview header means FilePreviewer no longer draws its own copy.
  const resultsT = useTranslations("results_workspace");
  const [localMode, setLocalMode] = useState<ResultsViewerMode>("preview");
  const [feedbackRecorded, setFeedbackRecorded] = useState(false);
  const profile = deriveArtifactViewerProfile(item.mime, item.filename);
  const viewerModes = viewerModesForProfile(profile);
  const requestedMode = viewerMode ?? localMode;
  const mode = normalizeViewerMode(requestedMode, viewerModes);
  const capabilities = capabilitiesProp ?? deriveArtifactCapabilities({
    item,
    readOnly: !onReference,
    reportOnly: scope === "report",
  });
  const resultRole = resultRoleProp ?? artifactResultRole(item);
  const representation = useArtifactRepresentation({ sessionId, artifactId: item.id, scope, mode, profile });
  const preview = representation.data;
  const err = representation.error;
  // An open editor keeps its viewer: a revalidation that finds this version gone (pruned while it was
  // open, or deleted) must not remount the viewer and drop unsaved edits; the editor's save names the
  // newer version instead. The viewer takes the new scope once the editor closes.
  const [editorOpen, setEditorOpen] = useState(false);
  const liveScope = representation.scopeUnavailable ? "unavailable" : "authorized";
  const heldScopeRef = useRef(liveScope);
  useEffect(() => { if (!editorOpen) heldScopeRef.current = liveScope; }, [editorOpen, liveScope]);
  const viewerScope = editorOpen ? heldScopeRef.current : liveScope;
  const failureRef = useRef(onOpenFailed);
  failureRef.current = onOpenFailed;
  useEffect(() => { if (err) failureRef.current?.(err); }, [err]);

  useEffect(() => {
    if (viewerMode === undefined) setLocalMode(viewerModes[0] ?? "details");
    setFeedbackRecorded(false);
    // The supported mode set is a pure function of the newly selected object.
    // Capability changes are normalized by the next effect without resetting a
    // still-valid local choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, viewerMode]);

  const changeMode = useCallback((value: ResultsViewerMode) => {
    if (viewerMode === undefined) setLocalMode(value);
    onViewerModeChange?.(value);
  }, [onViewerModeChange, viewerMode]);

  const recordUnsupportedFeedback = useCallback(() => {
    if (feedbackRecorded || !capabilities.has("feedback_unsupported")) return;
    trackResultsWorkspace({
      action: "unsupported_feedback",
      resultType: "artifact",
      entryPoint: "navigator",
      mode,
      errorClass: "unsupported",
    });
    setFeedbackRecorded(true);
    toast({ kind: "info", text: resultsT("unsupported_feedback_recorded") });
  }, [capabilities, feedbackRecorded, mode, resultsT]);

  useEffect(() => {
    if (mode !== requestedMode) {
      onViewerModeChange?.(mode, "replace");
      if (viewerMode === undefined) setLocalMode(mode);
    }
  }, [
    mode,
    onViewerModeChange,
    requestedMode,
    viewerMode,
  ]);

  return (
    <div className={clsx("result-file-viewer", {
      standalone,
      "result-file-viewer--compact": compactToolbar,
    })}>
      {item.trust?.startsWith("export_copy_legacy_") ? (
        <div role="note" style={{
          padding: "10px 12px", border: "1px solid var(--c-warn-line)", borderRadius: 6,
          color: "var(--c-warn-ink)", background: "var(--c-warn-soft)", fontSize: "0.6875rem",
          display: "flex", alignItems: "center", gap: 10,
        }}>
          <span style={{ flex: 1 }}>{dataT(item.trust)}</span>
          {item.trust === "export_copy_legacy_regenerable"
          && onRegenerateExport
          && exportFormat(item.filename) ? (
            <button
              type="button"
              className="rc-pill-btn accept"
              onClick={() => onRegenerateExport(exportFormat(item.filename) as ExportFmt)}
            >
              {dataT("export_regenerate")}
            </button>
            ) : null}
        </div>
      ) : null}
      {compactToolbar ? null : <Tabs value={mode} onValueChange={changeMode}>
        <TabList appearance="segmented" className="result-viewer-modes" aria-label={resultsT("viewer_modes")}>
          {viewerModes.map((value) => (
            <Tab key={value} value={value} className={mode === value ? "active" : undefined}>
              {resultsT(`mode_${value}`)}
            </Tab>
          ))}
        </TabList>
      </Tabs>}
      {/* Feishu 07.06 #21: remove outer custom header; one ArtifactPreview header owns close/fullscreen/download
          in one row, showing filename + type/size once (previously duplicate headers split the actions). */}
      {mode === "details" && preview?.details && !err ? (
        <ArtifactDetails
          item={{
            ...item,
            ...preview.details,
            // Older backends return storage trust here, not the evaluated catalog status.
            trust: item.trust,
          }}
          downloadHref={artifactDownloadPath(sessionId, item.id, scope)}
          onReference={onReference}
          onDownload={onDownload}
          capabilities={capabilities}
          resultRole={resultRole}
          compactToolbar={compactToolbar}
          headerHost={headerHost}
          viewerModes={viewerModes}
          mode={mode}
          downloadLabel={downloadLabel}
          feedbackRecorded={feedbackRecorded}
          onViewerModeChange={changeMode}
          onOpenHistory={onOpenHistory}
          onFeedbackUnsupported={recordUnsupportedFeedback}
          onClose={onClose}
        />
      ) : (
        <ArtifactPreview
          key={`${representation.contextKey}:${viewerScope}`}
          onEditingChange={setEditorOpen}
          fileId={item.id}
          filename={item.filename}
          resultsLayout={standalone && mode !== "details"}
          compactToolbar={compactToolbar}
          headerHost={headerHost}
          mime={item.mime}
          sizeLabel={fmtArtifactSize(item.size)}
          preview={preview}
          profile={profile}
          mode={mode}
          loading={representation.loading}
          error={err ? dataT(`error_${err}`) : null}
          onRetry={representation.retry}
          onOpenFailed={onOpenFailed}
          downloadHref={artifactDownloadPath(sessionId, item.id, scope)}
          contentHref={artifactContentPath(sessionId, item.id, scope)}
          sizeBytes={item.size}
          trust={item.trust}
          onReference={onReference}
          onDownload={onDownload}
          capabilities={representation.scopeUnavailable ? new Set<ResultCapability>() : capabilities}
          resultRole={resultRole}
          allowFileShare={scope === "session" && item.kind === "deliverable" && !representation.scopeUnavailable}
          downloadLabel={downloadLabel}
          feedbackRecorded={feedbackRecorded}
          onViewerModeChange={changeMode}
          onOpenHistory={onOpenHistory}
          onFeedbackUnsupported={recordUnsupportedFeedback}
          onClose={onClose}
          presentationEdit={presentationEdit && scope === "session" && !representation.scopeUnavailable
            ? { ...presentationEdit, sessionId }
            : undefined}
        />
      )}
    </div>
  );
}

function ArtifactDetails({
  item,
  downloadHref,
  onReference,
  onDownload,
  capabilities,
  resultRole,
  compactToolbar,
  headerHost,
  viewerModes,
  mode,
  downloadLabel,
  feedbackRecorded,
  onViewerModeChange,
  onOpenHistory,
  onFeedbackUnsupported,
  onClose,
}: {
  item: ArtifactItem;
  downloadHref: string;
  onReference?: () => void;
  onDownload?: () => void;
  capabilities: ReadonlySet<ResultCapability>;
  resultRole: ArtifactResultRole;
  compactToolbar?: CompactResultToolbar;
  headerHost?: HTMLElement | null;
  viewerModes: readonly ResultsViewerMode[];
  mode: ResultsViewerMode;
  downloadLabel?: string;
  feedbackRecorded: boolean;
  onViewerModeChange: (mode: ResultsViewerMode) => void;
  onOpenHistory?: (trigger?: HTMLElement) => void;
  onFeedbackUnsupported: () => void;
  onClose?: () => void;
}) {
  const t = useTranslations("results_workspace");
  const viewerT = useTranslations("artifact_viewer");
  const diagnosticsHintId = useId();
  const createdAt = new Date(item.created_at);
  // Values in the reader's words. The stored values (MIME, kind, origin, trust, source) and the artifact ID stay
  // available through 复制诊断信息 below, and the MIME as the type's tooltip.
  const rows: Array<[label: string, value: string, title?: string]> = [
    [t("detail_filename"), item.filename],
    [t("detail_type"), friendlyFileType(item, t), item.mime || undefined],
    [t("detail_size"), fmtArtifactSize(item.size)],
    [t("detail_source"), humanArtifactSource(item, t)],
    [t("detail_kind"), humanArtifactKind(item, t)],
    [t("detail_origin"), humanArtifactOrigin(item, t)],
    [t("detail_trust"), humanArtifactTrust(item, t)],
    [
      t("detail_created"),
      Number.isNaN(createdAt.getTime())
        ? item.created_at
        : formatDateTime(createdAt, getCurrentLocale()),
    ],
  ];
  const diagnostics = artifactDiagnostics(item);
  const head = (
      <div className={clsx("artifact-details-head", { "result-file-toolbar": compactToolbar })}>
        {compactToolbar?.title ?? <div>
          <strong title={item.filename}>{item.filename}</strong>
          <span>{t("details_exact_object")}</span>
        </div>}
        <div className="artifact-viewer-actions">
          <ResultObjectActions
            artifactId={item.id}
            capabilities={capabilities}
            role={resultRole}
            mode={mode}
            downloadHref={downloadHref}
            downloadLabel={downloadLabel}
            feedbackRecorded={feedbackRecorded}
            compact={compactToolbar ? { modes: viewerModes, returns: compactToolbar.returnActions } : undefined}
            onReference={onReference}
            onDownload={onDownload}
            onModeChange={onViewerModeChange}
            onOpenHistory={onOpenHistory}
            onFeedbackUnsupported={onFeedbackUnsupported}
          />
          {onClose ? (
            <button type="button" onClick={onClose}>
              <X size={13} aria-hidden="true" />
              {viewerT("close")}
            </button>
          ) : null}
        </div>
      </div>
  );
  return (
    <div className="artifact-details" data-artifact-details-id={item.id}>
      {headerHost && !compactToolbar ? createPortal(head, headerHost) : head}
      {compactToolbar ? <p className="result-file-details-note">{t("details_exact_object")}</p> : null}
      <dl>
        {rows.map(([label, value, title]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd title={title}>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="artifact-details-diagnostics">
        <p id={diagnosticsHintId}>{t("details_diagnostics_hint")}</p>
        <CopyButton
          appearance="text"
          text={diagnostics.join("\n")}
          promptText={diagnostics.join(" · ")}
          fallbackPrompt={t("details_diagnostics_prompt")}
          label={t("list_copy_diagnostics")}
          aria-describedby={diagnosticsHintId}
          data-testid="artifact-details-copy-diagnostics"
        />
      </div>
    </div>
  );
}

function humanArtifactSource(
  item: ArtifactItem,
  t: ReturnType<typeof useTranslations>,
): string {
  if (item.kind === "user_upload" || item.source === "upload") {
    return t("source_upload");
  }
  if (item.source === "presentation_edit" || item.source === "document_edit") {
    return t("source_edited");
  }
  if (item.kind === "canvas_export" || item.source === "canvas_export") {
    return t("source_export");
  }
  if (item.kind === "web_clip") return t("source_web");
  if (
    item.kind === "sandbox_output"
    || item.source === "python_sandbox"
    || item.source === "sandbox_output"
  ) {
    return t("source_sandbox");
  }
  if (item.kind === "tool_data" || item.source === "bi_fetch_rows") {
    return t("source_data");
  }
  // Any other producer is generated work; its stored name is in the copied diagnostics.
  return t("source_generated");
}

const ARTIFACT_KINDS = new Set(["deliverable", "canvas_export", "user_upload", "tool_data", "sandbox_output", "web_clip"]);

/** What the file is to the reader, by its stored kind (legacy rows without one are classified by source). */
function humanArtifactKind(
  item: ArtifactItem,
  t: ReturnType<typeof useTranslations>,
): string {
  const kind = item.kind
    || (item.source === "canvas_export" ? "canvas_export"
      : item.source === "upload" ? "user_upload"
        : item.source === "python_sandbox" || item.source === "sandbox_output" ? "sandbox_output"
          : "tool_data");
  return t(`kind_value.${ARTIFACT_KINDS.has(kind) ? kind : "other"}`);
}

const ARTIFACT_ORIGINS = new Set(["query", "compute", "upload", "export", "web", "deck", "other"]);

/** How the file was made, from the Gateway's origin (artifact_origin.py). */
function humanArtifactOrigin(
  item: ArtifactItem,
  t: ReturnType<typeof useTranslations>,
): string {
  if (!item.origin) return "—";
  return t(`origin_value.${ARTIFACT_ORIGINS.has(item.origin) ? item.origin : "other"}`);
}

/** The catalog trust in words; a legacy export's specific reason is the notice above the viewer. */
function humanArtifactTrust(
  item: ArtifactItem,
  t: ReturnType<typeof useTranslations>,
): string {
  const trust = item.trust;
  if (trust === "trusted") return t("trust_value.trusted");
  if (trust === "unverified") return t("trust_value.unverified");
  if (trust === "export_copy_current") return t("trust_value.export_current");
  if (trust?.startsWith("export_copy_legacy_")) return t("trust_value.legacy_export");
  return "—";
}

const FILE_FAMILIES: ReadonlyArray<readonly [family: string, extensions: readonly string[]]> = [
  ["presentation", ["ppt", "pptx", "key", "odp"]],
  ["spreadsheet", ["xls", "xlsx", "csv", "tsv", "ods"]],
  ["document", ["pdf", "doc", "docx", "rtf", "odt"]],
  ["image", ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic"]],
  ["web", ["html", "htm"]],
  ["data", ["json", "jsonl", "ndjson", "xml", "yaml", "yml", "parquet"]],
  ["text", ["txt", "md", "markdown", "log"]],
  ["code", ["py", "js", "ts", "tsx", "sql", "sh", "ipynb"]],
  ["archive", ["zip", "gz", "tar", "rar", "7z"]],
  ["video", ["mp4", "mov", "webm"]],
  ["audio", ["mp3", "wav", "m4a"]],
];

/** MIME types that name a format on their own, for a file saved without an extension. */
const MIME_FORMATS: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "application/json": "json",
  "application/zip": "zip",
  "text/csv": "csv",
  "text/html": "html",
  "text/markdown": "md",
  "text/plain": "txt",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/** A file type a person recognizes ("JSON 数据", "PPTX presentation") instead of the full MIME. */
function friendlyFileType(
  item: ArtifactItem,
  t: ReturnType<typeof useTranslations>,
): string {
  const mime = (item.mime || "").split(";", 1)[0].trim().toLowerCase();
  const format = fileExtension(item.filename) || MIME_FORMATS[mime] || "";
  if (!format) return t("type_file");
  const family = FILE_FAMILIES.find(([, extensions]) => extensions.includes(format))?.[0]
    ?? (mime.startsWith("image/") ? "image"
      : mime.startsWith("video/") ? "video"
        : mime.startsWith("audio/") ? "audio"
          : "file");
  return t("type_value", { format: format.toUpperCase(), family: t(`type_family.${family}`) });
}

/** The stored facts behind the details, for support: one `key: value` line each. */
function artifactDiagnostics(item: ArtifactItem): string[] {
  const facts: Array<[string, string | null | undefined]> = [
    ["artifact_id", item.id],
    ["filename", item.filename],
    ["mime", item.mime],
    ["size_bytes", String(item.size)],
    ["source", item.source],
    ["kind", item.kind],
    ["origin", item.origin],
    ["trust", item.trust],
    ["producer_kind", item.producer_kind],
    ["created_at", item.created_at],
  ];
  return facts.flatMap(([key, value]) => (value ? [`${key}: ${value}`] : []));
}
