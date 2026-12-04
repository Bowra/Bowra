"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { ListRow, ListRows } from "@/components/ui/list-rows";
import { Notice } from "@/components/ui/notice";
import { AdminMembersError, downloadTeamMemberTemplate, importTeamMembers, type TeamMemberImportResult } from "@/lib/admin-members-api";
import { withHttpFailureReason } from "@/lib/user-facing-error";

const MAX_BYTES = 2 * 1024 * 1024;

export function PeopleImportDialog({ teamId, onClose, onApplied }: {
  teamId: string;
  onClose: () => void;
  onApplied: () => void;
}) {
  const t = useTranslations("settings.people.member_import");
  const common = useTranslations("common");
  const diagnostics = useTranslations("auth.diagnostics");
  const locale = useLocale();
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<TeamMemberImportResult | null>(null);
  const [busyPhase, setBusyPhase] = useState<"preview" | "apply" | null>(null);
  const busy = busyPhase !== null;
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<"xlsx" | "csv" | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  function status(code: string) {
    const key = `status.${code === "insufficient_role" ? "not_team_admin" : code}`;
    return t.has(key) ? t(key) : null;
  }

  async function download(format: "xlsx" | "csv") {
    if (downloading) return;
    setDownloading(format);
    setTemplateError(null);
    try {
      await downloadTeamMemberTemplate(teamId, locale, format);
    } catch (reason) {
      const failure = reason instanceof AdminMembersError ? reason : null;
      const specific = failure ? status(failure.code) : null;
      const message = specific ? t("template_error", { reason: specific }) : withHttpFailureReason(t("template_failed"), reason, { read: true });
      setTemplateError(!specific && failure?.requestId ? `${message} ${diagnostics("request_id")} ${failure.requestId}` : message);
    } finally {
      setDownloading(null);
    }
  }

  async function submit(phase: "preview" | "apply", source: File) {
    setError(null);
    setBusyPhase(phase);
    if (phase === "preview") {
      setFile(source);
      setReport(null);
      setApplied(false);
    }
    try {
      const result = await (phase === "preview"
        ? importTeamMembers(teamId, phase, source)
        : importTeamMembers(teamId, phase, source, report?.space_checks));
      setReport(result);
      if (phase === "apply") {
        setApplied(true);
        onApplied();
      }
    } catch (reason) {
      const specific = reason instanceof AdminMembersError ? status(reason.code) : null;
      const message = specific ?? withHttpFailureReason(t("status.failed"), reason);
      setError(message);
    } finally {
      setBusyPhase(null);
    }
  }

  const canApply = report && report.counts.created + report.counts.joined + report.counts.existing + report.counts.invited > 0;

  return (
    <Dialog title={t("title")} variant="drawer" width={560} busy={busy} closeLabel={common("close")} onClose={onClose}
      footer={<div className="people-invite-footer__actions">
        <Button onClick={onClose} disabled={busy}>{common("close")}</Button>
        {!applied && report && file ? <Button variant="primary" disabled={busy || !canApply}
          onClick={() => void submit("apply", file)}>{t("apply")}</Button> : null}
      </div>}>
      <p className="people-dialog-copy">{t("fields")}</p>
      <div className="people-import-templates">
        <Button size="sm" variant="accent" loading={downloading === "xlsx"} aria-disabled={downloading !== null}
          onClick={() => void download("xlsx")}>{t("template_excel")}</Button>
        <Button size="sm" variant="plain" loading={downloading === "csv"} aria-disabled={downloading !== null}
          onClick={() => void download("csv")}>{t("template")}</Button>
      </div>
      {templateError ? <Notice tone="error">{templateError}</Notice> : null}
      <FileDropzone accept=".csv,.xlsx" maxBytes={MAX_BYTES} busy={busy}
        title={t("pick")} hint={t("limits")} selected={file?.name} replaceLabel={t("replace")}
        inputTestId="team-member-import-file"
        onFiles={([source]) => void submit("preview", source)}
        onReject={(reason) => setError(status(reason.kind === "size" ? "file_size" : reason.kind === "type" ? "file_type" : "file_count"))} />
      {busyPhase ? <Notice tone="muted">{t(busyPhase === "preview" ? "reading" : "importing")}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {report ? <>
        <Notice tone="info">
          {t(applied ? "result" : "preview", { ...report.counts, seats: report.counts.created + report.counts.joined })}
        </Notice>
        {applied && report.counts.created > 0 ? <p className="people-dialog-copy">{t("login")}</p> : null}
        <ListRows label={t(applied ? "result_rows" : "preview_rows")}>
          {report.rows.map((row) => {
            const spaces = row.spaces ?? (row.space || row.space_status ? [{ name: row.space, status: row.space_status ?? null }] : []);
            return <ListRow key={row.line} className="people-import-row"
              title={row.email || t("missing_email")}
              subtitle={t(applied ? "result_row" : "preview_row", { line: row.line, status: status(row.member_status) ?? t("status.failed") })}
              meta={row.nickname}
              detail={spaces.length || row.invite_url ? <>
                {spaces.length > 0 ? <ul className="people-import-spaces">
                  {spaces.map((space, index) => <li key={index}>{t("space_row", {
                    name: space.name || "—", status: space.status ? status(space.status) ?? t("status.failed") : t("space_not_processed"),
                  })}</li>)}
                </ul> : null}
                {row.invite_url ? <CopyButton text={row.invite_url} size="sm" label={t("copy_invite")} fallbackPrompt={t("copy_invite")} /> : null}
              </> : undefined} />;
          })}
        </ListRows>
      </> : null}
    </Dialog>
  );
}
