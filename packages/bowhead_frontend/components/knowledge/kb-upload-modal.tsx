"use client";

import { appPath } from "@/lib/base-path";

/**
 * V7 KB · Upload Modal — "Add to" knowledge base + drag/drop or pick file + use_llm toggle.
 *
 * KB experience remediation P1 (design “04 上传弹窗”, “06 窄屏 390”, FR5.1/5.2/5.4):
 * - "Add to" picks a knowledge base (PRD §4.7); its home sets the scope. Before identity arrives, submission is
 *   disabled.
 * - Sole supported-format source: lib/kb-upload-formats.ts (accept/filter/hints/errors share it).
 * - Three failure classes: unsupported type (blocked on selection, filename shown), transfer interrupted (by transfer progress,
 *   see upload-xhr.watchUploadTransfer), ordinary network failure.
 * - ≤640px bottom sheet (styles/kb-upload-modal.css).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import "@/styles/kb-upload-modal.css";

import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { IconButton } from "@/components/ui/icon-button";
import { Notice } from "@/components/ui/notice";
import { ProgressBar } from "@/components/ui/progress";
import { KbIngestionNotice } from "@/components/knowledge/kb-ingestion-notice";

import { ApiError } from "@/lib/api-client";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { googlePickerErrorKey, pickDriveFiles, prepareGooglePicker } from "@/lib/google-picker";
import {
  type KbBundleUploadResponse,
  type KbFileDTO,
  type KbGoogleImportResult,
  type KbParseStatus,
  type KbScope,
  formatBytes,
  getKbFile,
  importKbFromGoogleDrive,
  isParseInProgress,
  reparseKbFile,
  uploadKbBundle,
  uploadKbFile,
} from "@/lib/kb-api";
import { fetchKbCapabilities, type KbCapabilityState } from "@/lib/kb-capabilities-api";
import { useKbIngestionReadiness } from "@/lib/kb-ingestion-readiness";
import {
  type KbDocTypeDTO as DocTypeDTO,
  listKnowledgeTables as listDocTypes,
} from "@/lib/kb-knowledge-tables-api";
import { useSeedText } from "@/lib/kb-seed-copy";
import { type KbFileErrorKey, kbFileError } from "@/lib/kb-file-error";
import {
  KB_ACCEPTED_EXT,
  KB_MAX_UPLOAD_BYTES,
  KB_UPLOAD_FORMATS,
  isKbAcceptedFileName,
} from "@/lib/kb-upload-formats";
import { directoryKnowledgeBases, notifyKnowledgeBasesChanged } from "@/lib/knowledge-bases-api";

import {
  KnowledgeBaseTargetPicker,
  canAddToKnowledgeBase,
  defaultKnowledgeBaseTarget,
  knowledgeBaseUploadScope,
} from "./bases/kb-target-picker";
import { useKnowledgeBaseDirectory, useKnowledgeBaseNamer } from "./bases/use-knowledge-bases";
import { typeMeta } from "./kb-file-types";
import { IconCheckBig, IconRetry, IconSpin, IconX } from "./kb-icons";
import { useKbMeState } from "./use-kb-me";
import { withHttpFailureReason } from "@/lib/user-facing-error";


interface Props {
  /**
   * The preselected "Add to" target (the knowledge base you are in). Used when you can add to it; otherwise the
   * current Space's default, else My knowledge.
   */
  defaultKnowledgeBaseId?: string | null;
  onClose: () => void;
  onUploaded: (file: KbFileDTO) => void;
}

type RejectReason = "type" | "empty" | "too_large";

const MAX_MB = (KB_MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0);


/** Files one Drive import accepts (matches the backend's per-request limit). */
const DRIVE_IMPORT_LIMIT = 20;

export function KbUploadModal({ defaultKnowledgeBaseId = null, onClose, onUploaded }: Props) {
  const t = useTranslations("knowledge_base.upload_modal");
  const tTarget = useTranslations("knowledge_bases.upload");
  const tBasesCommon = useTranslations("knowledge_bases.common");
  const tKb = useTranslations("knowledge_base");
  const tErr = useTranslations("knowledge_base.errors");
  const seedText = useSeedText();
  const tDrive = useTranslations("google_drive");
  const googleDriveAvailable = useOptionalAuthSession()?.me?.capabilities?.google_workspace === true;
  useEffect(() => {
    // Load Google's scripts before the click so the token popup is not blocked.
    if (googleDriveAvailable) void prepareGooglePicker().catch(() => undefined);
  }, [googleDriveAvailable]);
  // Google Drive import: per-file results once the import request returns (no re-import later).
  const [driveResults, setDriveResults] = useState<KbGoogleImportResult[] | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  // More files were picked than one import accepts; only the first DRIVE_IMPORT_LIMIT are imported.
  const [driveSkipped, setDriveSkipped] = useState(0);

  const [file, setFile] = useState<File | null>(null);
  // File rejected at selection/drop: preserve filename for error (FR5.4), keep dialog open.
  const [rejected, setRejected] = useState<{ file: File; reason: RejectReason } | null>(null);
  // "Add to" picks a knowledge base; its home sets the scope (PRD §4.7).
  const {
    directory: kbDirectory,
    loading: kbDirectoryLoading,
    error: kbDirectoryError,
    refresh: refreshKbDirectory,
  } = useKnowledgeBaseDirectory();
  const knowledgeBaseName = useKnowledgeBaseNamer();
  const [targetId, setTargetId] = useState<string | null>(null);
  const target = directoryKnowledgeBases(kbDirectory).find((kb) => kb.id === targetId) ?? null;
  useEffect(() => {
    if (!kbDirectory) return;
    const chosen = directoryKnowledgeBases(kbDirectory).find((kb) => kb.id === targetId);
    if (chosen && canAddToKnowledgeBase(chosen)) return;
    setTargetId(defaultKnowledgeBaseTarget(kbDirectory, defaultKnowledgeBaseId));
  }, [kbDirectory, targetId, defaultKnowledgeBaseId]);
  const [useLlm, setUseLlm] = useState(false);
  // credential-readiness R9: upload entry warns if visual parsing ineffective (null = unknown/unavailable, no hint).
  const [kbVision, setKbVision] = useState<KbCapabilityState | null>(null);
  const readiness = useKbIngestionReadiness();
  const { me, status: identityStatus, retry: retryIdentity } = useKbMeState();
  // Upload failure after sending starts: preserve selected target/file, “重试” resends unchanged.
  const [uploadError, setUploadError] = useState<KbFileErrorKey | null>(null);
  // Presend blocking (missing identity, etc.) is not individual file failure.
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // #17 (dingsiyan 2026-07-07): single-file upload progress; null = idle, 0..100 = up.
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // V3 document-type selection (xlsx files may bind doc_type for custom splitting strategy).
  const [docTypes, setDocTypes] = useState<DocTypeDTO[]>([]);
  const [docTypeId, setDocTypeId] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    fetchKbCapabilities().then((caps) => {
      if (!cancelled && caps) setKbVision(caps.kb_vision);
    });
    return () => { cancelled = true; };
  }, []);

  // Closing/unmounting dialog aborts in-flight upload.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Fetch existing space doc_types (silent failure; unconfigured also fine).
  useEffect(() => {
    if (!me?.workspace_id) return;
    listDocTypes(me.workspace_id)
      .then(setDocTypes)
      .catch(() => setDocTypes([]));
  }, [me?.workspace_id]);

  const formatList = KB_UPLOAD_FORMATS.map((f) => t(`format.${f.id}`)).join(t("format_sep"));

  const rejectReason = (f: File): RejectReason | null => {
    if (!isKbAcceptedFileName(f.name)) return "type";
    if (f.size === 0) return "empty";
    if (f.size > KB_MAX_UPLOAD_BYTES) return "too_large";
    return null;
  };
  const isZip = (f?: File | null) =>
    !!f && (f.name.toLowerCase().endsWith(".zip"));

  const onPickFile = (f: File | null | undefined) => {
    if (!f) return;
    const reason = rejectReason(f);
    setUploadError(null);
    setError(null);
    if (reason) {
      setRejected({ file: f, reason });
      setFile(null);
      return;
    }
    setRejected(null);
    setFile(f);
  };

  const isPdf = file?.name.toLowerCase().endsWith(".pdf") ?? false;
  const isXlsx = (file?.name.toLowerCase().endsWith(".xlsx") ||
    file?.name.toLowerCase().endsWith(".xls")) ?? false;

  /** Where the upload goes: the target's home plus its ID; null while none can be used. */
  const destination = useCallback((): { scope: KbScope; scope_id: string; knowledge_base_id: string } | null => {
    if (!target || !canAddToKnowledgeBase(target)) return null;
    return { ...knowledgeBaseUploadScope(target), knowledge_base_id: target.id };
  }, [target]);

  const [bundleSummary, setBundleSummary] = useState<KbBundleUploadResponse | null>(null);
  // M3: per-file parse status for the bundle result list (polled until terminal).
  const [bundleStatus, setBundleStatus] = useState<Record<string, KbParseStatus>>({});

  // M3: poll uploaded bundle files whose parse hasn't settled (done/failed).
  useEffect(() => {
    if (!bundleSummary) return;
    const pending = bundleSummary.uploaded
      .map((f) => f.file_id)
      .filter((id) => { const s = bundleStatus[id]; return s !== "done" && s !== "failed"; });
    if (pending.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const updates = await Promise.all(
        pending.map((id) => getKbFile(id).then((d) => [id, d.parse_status] as const).catch(() => null)),
      );
      if (cancelled) return;
      setBundleStatus((prev) => {
        const next = { ...prev };
        for (const u of updates) if (u) next[u[0]] = u[1];
        return next;
      });
    }, 3000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [bundleSummary, bundleStatus]);

  const retryBundleFile = useCallback(async (fileId: string) => {
    setBundleStatus((p) => ({ ...p, [fileId]: "queued" }));
    try {
      const dto = await reparseKbFile(fileId);
      setBundleStatus((p) => ({ ...p, [fileId]: dto.parse_status }));
    } catch {
      setBundleStatus((p) => ({ ...p, [fileId]: "failed" }));
    }
  }, []);

  const doUpload = useCallback(async () => {
    if (!file || readiness.state !== "ready") return;
    if (!me) {
      setError(tErr("auth_missing"));
      return;
    }
    const dest = destination();
    if (!dest) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError(null);
    setUploadError(null);
    // Unknown until the browser can measure the upload: the bar sweeps instead of reporting 0%.
    setUploadPct(null);
    try {
      // 0.24.4: .zip → bundle endpoint (server unzip + per-file ingest)
      // 0.24.5 fix: never immediately invoke onUploaded; parent closes dialog ×N times, preventing
      // user from seeing summary. Show summary, dispatch only after Done clicked.
      if (isZip(file)) {
        const summary = await uploadKbBundle(file, {
          ...dest,
          use_llm: useLlm,
          onProgress: (pct) => setUploadPct(Math.round(pct)),
          signal: ctrl.signal,
        });
        setBundleSummary(summary);
        setBundleStatus(Object.fromEntries(summary.uploaded.map((f) => [f.file_id, f.parse_status])));
        if (summary.uploaded.length > 0) notifyKnowledgeBasesChanged();
        return;
      }
      const dto = await uploadKbFile(file, {
        ...dest,
        use_llm: useLlm,
        // Send doc_type_id only for xlsx/xls (no binding for other types).
        doc_type_id: isXlsx && docTypeId ? docTypeId : null,
        onProgress: (pct) => setUploadPct(Math.round(pct)),
        signal: ctrl.signal,
      });
      notifyKnowledgeBasesChanged();
      onUploaded(dto);
      onClose();
    } catch (e) {
      // User clicked “取消上传”: return to selection, not failure.
      if (!ctrl.signal.aborted) setUploadError(kbFileError(e, "upload"));
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setBusy(false);
      setUploadPct(null);
    }
  }, [file, me, useLlm, destination, onUploaded, onClose, tErr, isXlsx, docTypeId, readiness.state]);

  const cancelUpload = () => abortRef.current?.abort();

  const scopeBlocked =
    busy || driveBusy || me === null || readiness.state !== "ready" || !target || !canAddToKnowledgeBase(target);
  const submitBlocked = !file || scopeBlocked;

  const importFromDrive = useCallback(async () => {
    if (readiness.state !== "ready") return;
    if (!me) {
      setError(tErr("auth_missing"));
      return;
    }
    const dest = destination();
    if (!dest) return;
    setError(null);
    let picked: Awaited<ReturnType<typeof pickDriveFiles>>;
    try {
      picked = await pickDriveFiles();
    } catch (e) {
      setError(tDrive(googlePickerErrorKey(e)));
      return;
    }
    if (picked.length === 0) return;
    setDriveSkipped(Math.max(0, picked.length - DRIVE_IMPORT_LIMIT));
    setDriveBusy(true);
    try {
      const results = await importKbFromGoogleDrive(picked.slice(0, DRIVE_IMPORT_LIMIT).map((f) => f.id), dest);
      setDriveResults(results);
      if (results.some((r) => r.ok)) notifyKnowledgeBasesChanged();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      setError(code === "google_not_connected" || code === "google_reauth_required"
        ? tDrive("not_connected")
        : withHttpFailureReason(tDrive("load_failed"), e));
    } finally {
      setDriveBusy(false);
    }
  }, [me, destination, tErr, tDrive, readiness.state]);

  const finishDriveImport = useCallback(async () => {
    const imported = (driveResults ?? []).flatMap((r) => (r.ok && r.kb_file_id ? [r.kb_file_id] : []));
    const dtos = await Promise.all(imported.map((id) => getKbFile(id).catch(() => null)));
    dtos.forEach((dto) => {
      if (dto) onUploaded(dto);
    });
    onClose();
  }, [driveResults, onUploaded, onClose]);

  // Views: Drive result / zip result / uploading / upload failed / rejected type / selection.
  const view: "drive" | "bundle" | "uploading" | "failed" | "rejected" | "select" =
    driveResults ? "drive"
      : bundleSummary ? "bundle"
      : busy ? "uploading"
        : uploadError && file ? "failed"
          : rejected ? "rejected"
            : "select";
  const bundleProcessing = bundleSummary?.uploaded.some((f) => {
    const status = bundleStatus[f.file_id] ?? f.parse_status;
    return status !== "done" && status !== "failed";
  }) ?? false;


  // One file at a time. A wrong type, an empty file or one over the limit goes through onPickFile, which keeps the
  // file's name for the refusal; several files at once are refused as a batch, never cut down to the first.
  const dropZone = (selected?: ReactNode) => (
    <div className="kb-up-drop" data-testid="kb-drop-zone">
      <FileDropzone
        accept={KB_ACCEPTED_EXT}
        maxBytes={KB_MAX_UPLOAD_BYTES}
        onFiles={(files) => onPickFile(files[0])}
        onReject={(reason) => {
          if (reason.kind !== "count") {
            onPickFile(reason.file);
            return;
          }
          setRejected(null);
          setFile(null);
          setError(t("drop_multiple", { n: reason.count }));
        }}
        title={t("drop_title")}
        hint={t("drop_formats", { formats: formatList, mb: MAX_MB })}
        selected={selected}
        replaceLabel={t("drop_repick")}
        inputTestId="kb-upload-file-input"
      />
    </div>
  );

  const fileCard = (f: File, opts: { bad?: boolean; state?: string }) => {
    const meta = typeMeta(f.name);
    return (
      <div className={`filecard${opts.bad ? " bad" : ""}`} data-testid="kb-upload-filecard">
        <span className="kb-ftype" aria-hidden style={{ background: meta.color }}>{meta.tag}</span>
        <div className="kb-up-filecard-text">
          <div className="nm">{f.name}</div>
          <div className="mt">{formatBytes(f.size)}</div>
        </div>
        {opts.state && <span className="st">{opts.state}</span>}
      </div>
    );
  };

  return (
    // Esc/backdrop closes; busy upload ignores both to prevent accidental interruption of long upload (cancel via “取消上传”).
    <DialogShell
      presentation="center"
      onClose={onClose}
      busy={busy}
      labelledBy="kb-upload-title"
      backdropClassName="kb-upload-overlay"
      panelClassName="md kb-upload"
      panelProps={{ "data-testid": "kb-upload-modal" } as Record<string, string>
}
    >
      <div className="grab" aria-hidden="true" />
      <div className="md-hd">
        <div className="kb-up-head-text">
          <h3 id="kb-upload-title">{t("title")}</h3>
          {view !== "select" && view !== "bundle" && target && (
            <div className="sub" data-testid="kb-upload-subtitle">
              {tTarget("uploading_to", { name: knowledgeBaseName(target) })}
            </div>
          )}
        </div>
        <IconButton label={t("close_aria")} icon={<IconX />} onClick={onClose} disabled={busy} />
      </div>

      <div className="md-bd">
      {identityStatus === "failed" ? (
        <Banner
          tone="error"
          layout="inline"
          data-testid="kb-identity-error"
          actions={<Button size="sm" onClick={retryIdentity}>{t("identity_retry")}</Button>}
        >
          {t("identity_failed")}
        </Banner>
      ) : null}
        {view === "select" && (
          <>
            <KbIngestionNotice state={readiness.state} canConfigure={me?.is_team_admin === true} onRetry={readiness.retry} />
            <div className="scopehd" id="kb-upload-target-title">{tTarget("target_title")}</div>
            {kbDirectoryError && !kbDirectory ? (
              <Banner
                tone="error"
                layout="inline"
                data-testid="kb-upload-target-error"
                actions={<Button size="sm" onClick={refreshKbDirectory}>{tBasesCommon("retry")}</Button>}
              >
                {tTarget("directory_failed")}
              </Banner>
            ) : (
              <div className="kb-up-target">
                <KnowledgeBaseTargetPicker
                  directory={kbDirectory}
                  loading={kbDirectoryLoading}
                  value={targetId}
                  onChange={setTargetId}
                  purpose="add"
                  labelledBy="kb-upload-target-title"
                />
              </div>
            )}

            {dropZone(file ? fileCard(file, {}) : undefined)}
            {googleDriveAvailable && !file ? (
              <div className="kb-up-drive" data-testid="kb-google-drive-import">
                <span>{tDrive("kb_import_or")}</span>
                <button type="button" className="kb-btn kb-btn-secondary" onClick={() => void importFromDrive()} disabled={scopeBlocked}>
                  {driveBusy ? tDrive("importing") : tDrive("kb_import_entry")}
                </button>
              </div>
            ) : null}
            {target && canAddToKnowledgeBase(target) && !file ? (
              <p className="kb-up-from-files" data-testid="kb-upload-from-files">
                {tTarget.rich("from_files", {
                  link: (chunks) => <a href={appPath(`/files/?add_to_kb=${encodeURIComponent(target.id)}`)}>{chunks}</a>,
                })}
              </p>
            ) : null}

            {/* credential-readiness R9 (PRD §6.4, highest-priority contextual hint):
                ineffective visual parsing silently skips scans/image PDFs; disclose clearly at upload entry. */}
            {kbVision !== null && kbVision !== "enabled" && (
              <div data-testid="kb-vision-degraded-hint" className="kb-up-vision-hint">
                {kbVision === "invalid" ? t("vision_hint_invalid") : t("vision_hint_disabled")}
              </div>
            )}

            {/* Document-type selection (xlsx/xls only): V3 doc_type → chunk_strategy. */}
            {isXlsx && docTypes.length > 0 && (
              <label className="kb-up-template">
                <div className="kb-up-template-label">
                  {t("template_label")} <span className="kb-up-optional">{t("optional")}</span>
                </div>
                <select
                  value={docTypeId}
                  onChange={(e) => setDocTypeId(e.target.value)}
                  data-testid="kb-doc-type-select"
                  className="ui-input legacy-input-kb-upload-template"
                >
                  <option value="">{t("no_doctype")}</option>
                  {docTypes.map((dt) => (
                    <option key={dt.doc_type_id} value={dt.doc_type_id}>
                      {t("doctype_option", { name: seedText.name(dt), n: dt.fields.length })}
                    </option>
                  ))}
                </select>
                <small className="kb-up-template-hint">
                  {t("template_hint_prefix")}<a href={appPath("/knowledge/extraction-tables/")} className="kb-up-link">{t("manage_link")}</a>
                </small>
              </label>
            )}

            {/* use_llm toggle (PDF only) */}
            {isPdf && (
              <label className="kb-up-llm">
                <input
                  type="checkbox"
                  checked={useLlm}
                  onChange={(e) => setUseLlm(e.target.checked)}
                  data-testid="kb-use-llm"
                />
                <span>
                  {t("use_llm_label")}
                  <small className="kb-up-llm-hint">
                    {t("use_llm_hint")}
                  </small>
                </span>
              </label>
            )}

            {error && <Notice tone="error" data-testid="kb-upload-error">{error}</Notice>}
          </>
        )}

        {view === "rejected" && rejected && dropZone(
          <>
            {fileCard(rejected.file, {
              bad: true,
              state: rejected.reason === "type"
                ? t("file_unsupported")
                : rejected.reason === "empty"
                  ? tErr("empty_file")
                  : tErr("too_large", { mb: MAX_MB }),
            })}
            <Notice tone="error" data-testid="kb-upload-error">
              {rejected.reason === "type" ? (
                <><b>{t("unsupported_title", { name: rejected.file.name })}</b> {t("unsupported_body", { formats: formatList })}</>
              ) : rejected.reason === "empty" ? (
                <><b>{t("empty_title")}</b> {t("empty_body")}</>
              ) : (
                <><b>{t("too_large_title", { mb: MAX_MB })}</b> {t("too_large_body")}</>
              )}
            </Notice>
          </>,
        )}

        {view === "uploading" && file && (
          <>
            {fileCard(file, { state: uploadPct === null ? undefined : `${uploadPct}%` })}
            <ProgressBar value={uploadPct ?? undefined} label={t("progress_label", { name: file.name })} />
            <Notice tone="info" announce="off">{t("uploading_note")}</Notice>
          </>
        )}

        {view === "failed" && file && uploadError && (
          <>
            {fileCard(file, { bad: true, state: t("file_not_uploaded") })}
            <Notice tone="error" data-testid="kb-upload-error">
              {uploadError === "errors.upload_cut_off" ? (
                <><b>{t("cut_off_title")}</b> {t("cut_off_body")}</>
              ) : tKb(uploadError)}
            </Notice>
          </>
        )}

        {view === "drive" && driveResults && (
          <div data-testid="kb-google-drive-results">
            <div className="scopehd">{tDrive("import_title")}</div>
            {driveSkipped > 0 ? (
              <Notice tone="warning">{tDrive("import_limit", { limit: DRIVE_IMPORT_LIMIT, skipped: driveSkipped })}</Notice>
            ) : null}
            {driveResults.every((r) => !r.ok) ? (
              <Notice tone="error">{tDrive("import_failed_all")}</Notice>
            ) : null}
            <ul className="kb-up-drive-results">
              {driveResults.map((r) => (
                <li key={r.file_id} className={r.ok ? "ok" : "bad"}>
                  <span className="nm">{r.name ?? r.file_id}</span>
                  <span className="st">
                    {r.ok ? tDrive("import_ok") : tDrive(driveErrorKey(r.error))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {view === "bundle" && bundleSummary && (
          <BundleResult
            summary={bundleSummary}
            status={bundleStatus}
            onRetry={retryBundleFile}
          />
        )}
      </div>

      <div className="md-ft">
        {view === "drive" ? (
          <button type="button" onClick={() => void finishDriveImport()} className="kb-btn kb-btn-primary" data-testid="kb-google-drive-done">
            {tDrive("import_done")}
          </button>
        ) : view === "bundle" && bundleSummary ? (
          <>
            {bundleProcessing && <span className="kb-bundle-leave-note">{t("bundle_continue_in_list")}</span>}
            <button
              type="button"
              onClick={() => {
                bundleSummary.uploaded.forEach(onUploaded);
                onClose();
              }}
              className="kb-btn kb-btn-primary"
              data-testid="kb-bundle-done"
            >
              {bundleProcessing ? t("bundle_view_list") : t("bundle_done", { n: bundleSummary.uploaded.length })}
            </button>
          </>
        ) : view === "uploading" ? (
          <>
            <button type="button" onClick={cancelUpload} className="kb-btn kb-btn-secondary" data-testid="kb-upload-cancel">
              {t("cancel_upload")}
            </button>
            <button type="button" disabled className="kb-btn kb-btn-primary" data-testid="kb-upload-submit">
              {t("submitting")}
            </button>
          </>
        ) : view === "failed" ? (
          <>
            <button type="button" onClick={onClose} className="kb-btn kb-btn-secondary">
              {t("cancel")}
            </button>
            <button type="button" onClick={doUpload} className="kb-btn kb-btn-primary" data-testid="kb-upload-retry">
              <IconRetry /> {t("retry")}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onClose} className="kb-btn kb-btn-secondary">
              {t("cancel")}
            </button>
            <button
              type="button"
              onClick={doUpload}
              disabled={submitBlocked}
              className="kb-btn kb-btn-primary"
              data-testid="kb-upload-submit"
            >
              {t("submit")}
            </button>
          </>
        )}
      </div>
    </DialogShell>
  );
}


const DRIVE_ERROR_KEYS = new Set([
  "google_export_too_large",
  "google_file_not_granted",
  "google_file_not_found",
  "google_reauth_required",
  "google_unreachable",
  "kb_file_too_large",
  "kb_file_type_unsupported",
]);

/** Message key under `google_drive` for one file's import failure. */
function driveErrorKey(code: string | undefined): `error.${string}` {
  return code && DRIVE_ERROR_KEYS.has(code) ? `error.${code}` : "error.other";
}

/** M3 — bundle result list: per-file status (ingested/parsing/complete/failed) + skip + retry. */
function BundleResult({
  summary, status, onRetry,
}: {
  summary: KbBundleUploadResponse;
  status: Record<string, KbParseStatus>;
  onRetry: (fileId: string) => void;
}) {
  const t = useTranslations("knowledge_base.upload_modal");
  const skippedReasonKey: Readonly<Record<string, string>> = {
    kb_bundle_entry_metadata: "bundle_skip_reason.metadata",
    kb_bundle_entry_empty: "bundle_skip_reason.empty",
    kb_bundle_entry_unreadable: "bundle_skip_reason.unreadable",
    kb_bundle_entry_too_large: "bundle_skip_reason.too_large",
    kb_bundle_entry_unsafe: "bundle_skip_reason.unsafe",
    kb_bundle_entry_type_unsupported: "bundle_skip_reason.type_unsupported",
    kb_bundle_entry_ingest_failed: "bundle_skip_reason.ingest_failed",
    kb_bundle_entry_capability_component: "bundle_skip_reason.capability_component",
  };
  const isTerminal = (s: KbParseStatus) => s === "done" || s === "failed";
  const settled =
    summary.uploaded.filter((f) => isTerminal(status[f.file_id] ?? f.parse_status)).length +
    summary.skipped.length;
  const total = summary.total_entries || summary.uploaded.length + summary.skipped.length || 1;
  const pct = Math.round((settled / total) * 100);
  const doneN = summary.uploaded.filter((f) => (status[f.file_id] ?? f.parse_status) === "done").length;
  const failedN = summary.uploaded.filter((f) => (status[f.file_id] ?? f.parse_status) === "failed").length;
  const allSettled = settled >= total;
  const barColor = failedN ? "var(--c-warn)" : allSettled ? "var(--c-pos)" : "var(--c-accent)";

  return (
    <div data-testid="kb-bundle-summary" className="kb-bundle">
      <div className="kb-bundle-head">
        <span>
          {allSettled
            ? failedN || summary.skipped.length
              ? <><b className="kb-bundle-count">{t("bundle_completed", { n: doneN })}</b>{t("bundle_summary_partial", { skipped: summary.skipped.length, failed: failedN })}</>
              : <b className="kb-bundle-count is-ok">{t("bundle_all_done", { n: doneN })}</b>
            : t("bundle_processing", { settled, total })}
        </span>
        <span className="kb-bundle-spacer" />
        <span className="kb-bundle-pct">{pct}%</span>
      </div>
      <div className="kb-up-progress"><span style={{ width: `${pct}%`, background: barColor }} /></div>

      <div className="kb-bundle-list">
        {summary.uploaded.map((f) => {
          const s = status[f.file_id] ?? f.parse_status;
          const inProg = isParseInProgress(s) || s === "queued" || s === "awaiting_upload" || s === "pending";
          const meta = typeMeta(f.filename);
          return (
            <div className="kb-up-row" key={f.file_id}>
              <span className="kb-ftype kb-bundle-ftype" style={{ background: meta.color }}>{meta.tag}</span>
              <span className="nm" title={f.filename}>{f.filename}</span>
              {s === "failed" ? (
                <>
                  <span className="kb-up-state failed"><IconX /> {t("bundle_parse_failed")}</span>
                  <button type="button" className="kb-retry-inline kb-bundle-retry" onClick={() => onRetry(f.file_id)}><IconRetry /> {t("bundle_retry")}</button>
                </>
              ) : s === "done" ? (
                <span className="kb-up-state ok"><IconCheckBig /> {t("bundle_done_state")}</span>
              ) : (
                <span className="kb-up-state parsing"><IconSpin /> {inProg ? t("bundle_parsing") : t("bundle_in_progress")}</span>
              )}
            </div>
          );
        })}
        {summary.skipped.map((sk, i) => {
          const meta = typeMeta(sk.filename);
          const reasonKey =
            skippedReasonKey[sk.reason_code] ?? "bundle_skip_reason.unknown";
          return (
            <div className="kb-up-row" key={`sk-${i}`}>
              <span className="kb-ftype kb-bundle-ftype" style={{ background: meta.color }}>{meta.tag}</span>
              <span className="nm" title={sk.filename}>
                {sk.filename} <span className="reason">· {t(reasonKey)}</span>
              </span>
              <span className="kb-up-state skip">{t("bundle_skipped")}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
