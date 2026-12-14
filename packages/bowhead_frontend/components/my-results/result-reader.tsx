"use client";

import { useEffect, useState, useRef } from "react";
import { useTranslations } from "next-intl";
import { LibraryReaderHeader } from "@/components/files/library-reader-header";
import { ArtifactPreview } from "@/components/canvas/artifact-preview";
import { ReportView, type ReportViewHandle } from "@/components/canvas/report-view";
import { useMediaQuery } from "@/lib/use-media-query";
import { ReportStatusBadge } from "@/components/canvas/report-status";
import { IconButton } from "@/components/ui/icon-button";
import { useMenu } from "@/components/ui/menu";
import { ExportMenu, ExportHistoryParam, ExportsDrawer } from "@/components/canvas/export-ui";
import { ShareDialog } from "@/components/share/share-dialog";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ListRows, ListRow } from "@/components/ui/list-rows";
import { ListTime, useListDate } from "@/components/ui/list-time";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { EmptyState } from "@/components/ui/state-block";
import { ChevronLeft, FileDown, X } from "@/components/icons";
import { appPath } from "@/lib/base-path";
import { deleteCanvas, fetchCanvasBySession, setCanvasStatus, type CanvasDTO } from "@/lib/api";
import { ApiError } from "@/lib/api-client";
import { libraryRead, type LibraryFile } from "@/lib/file-library";
import { useFilePreview } from "@/components/files/file-drawer";
import { fmtSize } from "@/lib/files-taxonomy";
import { reportExportHrefForSession, reportHrefForSession, copyPermissionedReportLink } from "@/lib/report-share";
import { reportStatusTransitions } from "@/lib/report-status-transitions";
import { useEntitlement } from "@/lib/entitlement-store";
import { useResultPinActions } from "@/lib/use-result-pin-actions";
import { toast } from "@/lib/use-toast";
import { sessionHref } from "@/lib/session-path";
import { resultTitle, workbenchHref, type FileResult, type ReportResult, type Target } from "@/lib/results-library";

type ReaderProps = { close: () => void; retry: () => void; space?: string };

function VersionTime({ created, delivered }: { created: string; delivered?: string | null }) {
  const t = useTranslations("my_results");
  const format = useListDate();
  const time = format(delivered || created);
  if (!time) return null;
  return (
    <time dateTime={time.dateTime} title={time.title}>
      {t(delivered ? "delivered_at" : "created_at", { date: time.label })}
    </time>
  );
}

function ReaderLoading({ close }: Pick<ReaderProps, "close">) {
  const t = useTranslations("my_results");
  return (
    <div className="library-preview">
      <header className="library-reader-head">
        <Button variant="plain" onClick={close}>
          <ChevronLeft size={16} aria-hidden />
          {t("back")}
        </Button>
      </header>
      <LoadingSkeleton rows={5} label={t("loading")} />
    </div>
  );
}

function ReaderError({ retry, close }: ReaderProps) {
  const t = useTranslations("my_results");
  return (
    <EmptyState
      kind="error"
      title={t("preview_error")}
      primaryAction={{ label: t("retry"), onClick: retry }}
      secondaryActions={[{ label: t("back"), onClick: close }]}
    />
  );
}

export function FileReader({ row, select, ...props }: ReaderProps & { row: FileResult; select: (target: Target) => void }) {
  const [file, setFile] = useState<LibraryFile>();
  const [failed, setFailed] = useState(false);
  const t = useTranslations("my_results");
  useEffect(() => {
    const controller = new AbortController();
    libraryRead<LibraryFile>("/items/" + encodeURIComponent(row.file_id), controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          if (data.deleted_at || data.file_id !== row.file_id) setFailed(true);
          else setFile(data);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [row.file_id]);
  if (failed) return <ReaderError {...props} />;
  return file ? <FileContent file={file} row={row} select={select} {...props} /> : <ReaderLoading close={props.close} />;
}

function FileContent({
  file,
  row,
  space,
  close,
  retry,
  select,
}: ReaderProps & { file: LibraryFile; row: FileResult; select: (target: Target) => void }) {
  const t = useTranslations("my_results");
  const common = useTranslations("common");
  const pins = useResultPinActions("files");
  const { preview, rendererLoadsContent } = useFilePreview(file, true);
  const [history, setHistory] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [versions, setVersions] = useState<LibraryFile[]>();
  const [historyError, setHistoryError] = useState("");
  const historyClose = useRef<HTMLButtonElement>(null);
  const retryingHistory = useRef(false);
  useEffect(() => {
    if (!versions || !retryingHistory.current) return;
    retryingHistory.current = false;
    const closeButton = historyClose.current;
    if (document.activeElement !== document.body && document.activeElement !== closeButton) return;
    const currentRow = closeButton?.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('[aria-current="true"] button');
    (currentRow ?? closeButton)?.focus();
  }, [versions]);
  const formatDate = useListDate();
  const id = encodeURIComponent(row.file_id);
  const path = "/api/v1/files/" + id;
  const open = workbenchHref(row);
  useEffect(() => {
    if (!history) return;
    const controller = new AbortController();
    setHistoryError("");
    setVersions(undefined);
    libraryRead<LibraryFile[]>("/items/" + id + "/versions", controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setVersions(items);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          retry();
          return;
        }
        const message = t("versions_error");
        setHistoryError(
          error instanceof ApiError && error.requestId ? t("error_reference", { message, reference: error.requestId }) : message,
        );
      });
    return () => controller.abort();
  }, [history, id, attempt, retry, t]);
  const actions: RowAction[] = [];
  if (open) actions.push({ id: "open", label: t("open"), href: open });
  if (row.source?.session_id && row.source.session_id !== row.open_session_id)
    actions.push({ id: "source", label: t("source"), href: sessionHref(row.source.session_id) });
  if (row.related_canvas_id && open)
    actions.push({
      id: "related",
      label: t("related"),
      href: appPath(
        "/results/?view=reports&canvas_id=" +
          encodeURIComponent(row.related_canvas_id) +
          "&workspace_id=" +
          encodeURIComponent(row.workspace_id),
      ),
    });
  if ((file.version_count ?? 1) > 1) actions.push({ id: "versions", label: t("versions"), onSelect: () => setHistory(true) });
  if (actions.length) actions[0].separateBefore = true;
  actions.push(
    {
      id: "pin",
      separateBefore: true,
      label: pins.label("file", file.file_id),
      disabled: pins.isBusy("file", file.file_id),
      onSelect: () => void pins.toggle("file", file.file_id),
    },
    { id: "manage", label: t("manage"), href: appPath("/files/?focus=" + id) },
  );
  return (
    <div className="library-preview">
      <ArtifactPreview
        fileReader={{
          primaryDownload: true,
          backLabel: t("back"),
          actions,
          primary: (
            <ButtonLink navigation="document" size="sm" href={path} download={file.filename}>
              <FileDown aria-hidden />
              {t("download")}
            </ButtonLink>
          ),
          source: (
            <span className="library-reader-source">
              {row.format || t("file")} · {fmtSize(file.size)} · {t("version", { number: row.version_no })} ·{" "}
              <VersionTime created={file.created_at} delivered={row.version_delivered_at} />
              {row.source?.title && <> · {row.source.title}</>}
              {space && <> · {space}</>}
            </span>
          ),
        }}
        fileId={file.file_id}
        filename={file.filename}
        mime={file.mime}
        sizeLabel={fmtSize(file.size)}
        sizeBytes={file.size}
        contentHref={appPath(path + "?transport=proxy")}
        trust={file.trust}
        onClose={close}
        onRetry={retry}
        preview={rendererLoadsContent ? null : preview}
        loading={!rendererLoadsContent && preview === null}
        error={rendererLoadsContent ? null : (preview?.error ?? null)}
      />
      {history && (
        <Dialog
          title={t("versions")}
          onClose={() => setHistory(false)}
          footer={
            <Button ref={historyClose} onClick={() => setHistory(false)}>
              {common("close")}
            </Button>
          }
        >
          {historyError ? (
            <EmptyState
              kind="error"
              title={historyError}
              primaryAction={{
                label: t("retry"),
                onClick: () => {
                  retryingHistory.current = true;
                  historyClose.current?.focus();
                  setAttempt((value) => value + 1);
                },
              }}
            />
          ) : !versions ? (
            <LoadingSkeleton rows={3} label={t("loading")} />
          ) : (
            <ListRows label={t("versions")}>
              {versions
                .filter((v) => !v.deleted_at)
                .map((v) => (
                  <ListRow
                    key={v.file_id}
                    title={v.filename}
                    selected={v.file_id === file.file_id}
                    openLabel={[
                      v.filename,
                      t("version", { number: v.version_no ?? 1 }),
                      t(v.version_delivered_at ? "delivered_at" : "created_at", {
                        date: formatDate(v.version_delivered_at ?? v.created_at)?.title ?? "",
                      }),
                    ].join(" · ")}
                    subtitle={
                      <>
                        {t("version", { number: v.version_no ?? 1 })} ·{" "}
                        <VersionTime created={v.created_at} delivered={v.version_delivered_at} />
                      </>
                    }
                    onOpen={() => {
                      setHistory(false);
                      select({ kind: "artifact", id: v.file_id });
                    }}
                  />
                ))}
            </ListRows>
          )}
        </Dialog>
      )}
    </div>
  );
}

export function ReportReader({
  row,
  space,
  close,
  retry,
  changed,
  showExports,
}: ReaderProps & { row: ReportResult; changed: () => void; showExports: () => void }) {
  const [data, setData] = useState<CanvasDTO>();
  const [failed, setFailed] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const menu = useMenu({ open: exportOpen, onOpenChange: setExportOpen, placement: "bottom-end", offset: 4 });
  const [share, setShare] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [withSession, setWithSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = useTranslations("my_results");
  const view = useRef<ReportViewHandle>(null);
  const canvas = useTranslations("canvas");
  const reports = useTranslations("reports_page");
  const status = useTranslations("report_status");
  const readOnly = useEntitlement().readOnly;
  const compact = useMediaQuery("(max-width: 767px)");
  const pins = useResultPinActions("reports", { enabled: !row.shared });
  const title = resultTitle(row);
  const id = row.canvas_id;
  useEffect(() => {
    let live = true;
    void fetchCanvasBySession(row.session_id, { expectReport: row.sections_count > 0 })
      .then((dto) => {
        if (!live) return;
        if (dto.canvas?.id !== id) setFailed(true);
        else setData(dto);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [id, row.session_id, row.sections_count]);
  if (failed) return <ReaderError retry={retry} close={close} />;
  if (!data) return <ReaderLoading close={close} />;
  async function mutate(action: () => Promise<unknown>, message: string, success?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      if (success) toast({ kind: "success", text: success });
      window.dispatchEvent(new Event("bowhead.canvas.changed"));
      changed();
    } catch {
      toast({ kind: "error", text: message });
    } finally {
      setBusy(false);
    }
  }
  const actions: RowAction[] = [];
  const openLabel = row.shared || readOnly ? t("open") : t("edit_in_session");
  const inMenu = compact && !row.shared && row.sections_count > 0;
  if (inMenu) actions.push({ id: "open", label: openLabel, href: reportHrefForSession(row.session_id) });
  if (!row.shared) {
    if (row.source?.session_id) actions.push({ id: "source", label: t("source"), href: sessionHref(row.source.session_id) });
    actions.push({ id: "history", label: canvas("history"), onSelect: () => view.current?.openHistory() });
    if (row.sections_count > 0)
      actions.push({
        id: "pin",
        separateBefore: true,
        label: pins.label("report", id),
        disabled: pins.isBusy("report", id),
        onSelect: () => void pins.toggle("report", id),
      });
    if (!readOnly) actions.push({ id: "share", label: reports("share"), onSelect: () => setShare(true) });
    else
      actions.push({
        id: "copy",
        label: reports("copy_perm_link"),
        onSelect: () => void copyPermissionedReportLink(row.session_id),
      });

    if (!readOnly) {
      for (const transition of reportStatusTransitions(row.status)) {
        actions.push({
          id: transition.key,
          label: status("action_" + transition.key),
          separateBefore: transition.key !== "archive",
          onSelect: () =>
            void mutate(() => setCanvasStatus(id, transition.to), reports("status_update_failed"), status(transition.to)),
        });
      }
      actions.push({
        id: "delete",
        label: reports("delete"),
        danger: true,
        onSelect: () => {
          setWithSession(false);
          setDeleting(true);
        },
      });
    }
  }
  return (
    <div className="library-preview">
      <LibraryReaderHeader
        backLabel={t("back")}
        onClose={close}
        title={title}
        source={
          <span className="library-reader-source">
            {row.shared ? t("shared") : t("reports")} · <ListTime value={row.event_at} />
            {row.source?.title && <> · {row.source.title}</>}
            {space && <> · {space}</>}
            {row.effective_status && row.effective_status !== "active" && (
              <>
                {" "}
                · <ReportStatusBadge status={row.effective_status} />
              </>
            )}
          </span>
        }
      >
        {!inMenu && (
          <ButtonLink size="sm" href={reportHrefForSession(row.session_id)}>
            {openLabel}
          </ButtonLink>
        )}
        {!row.shared && row.sections_count > 0 && (
          <>
            <Button size="sm" ref={menu.refs.setReference} {...menu.getReferenceProps()}>
              <FileDown aria-hidden />
              {t("export")}
            </Button>
            <ExportMenu
              menu={menu}
              busy={false}
              onPick={(fmt) => {
                window.location.href = reportExportHrefForSession(row.session_id, fmt);
              }}
              onOpenHistory={showExports}
            />
          </>
        )}
        {!!actions.length && <RowActionsMenu actions={actions} busy={busy} />}
        <IconButton className="library-reader-close" onClick={close} label={t("back")} icon={<X />} />
      </LibraryReaderHeader>
      <ReportView
        ref={view}
        hideHistoryControl
        sections={data.sections.filter((s) => s.kind !== "code_block" && s.kind !== "data_table")}
        sessionId={row.session_id}
        canvasId={id}
        sourceRefs={data.sourceRefs}
        seqAuthoritative={data.seqAuthoritative}
        readOnly
        canEdit={false}
        showEditControls={false}
        presentation="results-reading"
        emptyState={<EmptyState kind="empty" title={t("empty_report")} />}
      />
      {share && (
        <ShareDialog kind="report" resourceId={row.session_id} label={title} onClose={() => setShare(false)} onChanged={retry} />
      )}
      {deleting && (
        <ConfirmDialog
          title={reports("delete_confirm_title", { title })}
          description={reports("delete_confirm_description", { count: row.sections_count })}
          busy={busy}
          confirmLabel={reports("delete_confirm")}
          cancelLabel={reports("cancel")}
          tone="danger"
          onCancel={() => setDeleting(false)}
          onConfirm={() => void mutate(() => deleteCanvas(id, { deleteSession: withSession }), reports("delete_failed"))}
        >
          <Checkbox
            checked={withSession}
            onCheckedChange={setWithSession}
            label={reports("delete_with_session_label")}
            description={reports("delete_with_session_hint")}
          />
        </ConfirmDialog>
      )}
    </div>
  );
}

export function ResultExports({
  row,
  canvasId,
  setCanvasId,
}: {
  row?: ReportResult;
  canvasId: string | null;
  setCanvasId: (id: string | null) => void;
}) {
  return (
    <>
      <ExportHistoryParam onOpen={setCanvasId} />
      <ExportsDrawer
        canvasId={canvasId}
        open={Boolean(canvasId)}
        onClose={() => setCanvasId(null)}
        onRegenerate={
          row && row.canvas_id === canvasId && !row.shared
            ? (fmt) => {
                window.location.href = reportExportHrefForSession(row.session_id, fmt);
              }
            : undefined
        }
      />
    </>
  );
}
