"use client";

/**
 * SkillUploadModal—drag/select .zip or .md to upload one skill (IA redesign visuals, 2026-07-10).
 *
 * Upload states:
 * dropzone → filecard (selected) → uploading (progress bar) → failed (inline error + retry).
 * Upload/overwrite unchanged: uploadSkill(file, {overwrite}); backend E_SKILL_NAME_EXISTS
 * triggers overwrite confirmation (error-code contract: gateway error_handler.py + config/i18n/errors/).
 * The shared Dialog; styles in skill-upload-modal.module.css (Skills page S4).
 */

import { useCallback, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { uploadSkill, type SkillDetailDTO } from "@/lib/api";
import { SkillImportFindings, skillImportSummary } from "@/components/skill-import-findings";
import { ApiError } from "@/lib/api-client";
import type { ErrorPresentation } from "@/lib/error-presentation";
import { BYTES_PER_MB, formatMegabytes } from "@/lib/format";
import { skillWorkflowErrorPresentation } from "@/lib/skill-workflow-error";
import { ErrorNotice } from "@/components/error-notice";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ProgressBar } from "@/components/ui/progress";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Package, X } from "@/components/icons";

import styles from "./skill-upload-modal.module.css";

interface Props {
  open: boolean;
  onClose: () => void;
  onUploaded: (skill: SkillDetailDTO) => void;
  /** skill-import batch 3: receipt-state Edit opens this skill's drawer via parent (without callback, only Done appears). */
  onEdit?: (skill: SkillDetailDTO) => void;
}

const ACCEPTED = ".zip,.md,.markdown";
const MAX_UPLOAD_MB = 40;
const MAX_UNPACKED_MB = 32;
const MAX_SIZE = MAX_UPLOAD_MB * BYTES_PER_MB;

export function SkillUploadModal({ open, onClose, onUploaded, onEdit }: Props) {
  const t = useTranslations("skill_upload");
  const te = useTranslations("errors");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ErrorPresentation | null>(null);
  const [busy, setBusy] = useState(false);
  const [askOverwrite, setAskOverwrite] = useState(false);
  // skill-import batch 3: red inventory result ⇒ uploaded but **not effective**; retain modal receipt state rather than close—
  // otherwise users cannot see why it does not work. Retain only for red; hints alone close normally, preserving the successful path.
  const [pending, setPending] = useState<SkillDetailDTO | null>(null);
  const ti = useTranslations("skill_import");
  const locale = useLocale();
  const report = pending?.import_report;

  const oversizedMessage = (bytes: number) =>
    t("too_large", { limit: MAX_UPLOAD_MB, size: formatMegabytes(bytes, locale, 6) });

  const reset = () => {
    setFile(null);
    setError(null);
    setBusy(false);
    setAskOverwrite(false);
    setPending(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const validateFile = (f: File): string | null => {
    if (f.size === 0) return t("empty_file");
    if (f.size > MAX_SIZE) return oversizedMessage(f.size);
    const lower = f.name.toLowerCase();
    if (!lower.endsWith(".zip") && !lower.endsWith(".md") && !lower.endsWith(".markdown")) {
      return t("bad_ext");
    }
    return null;
  };

  const onPickFile = (f: File | null | undefined) => {
    if (!f) return;
    const err = validateFile(f);
    if (err) {
      setError({ message: err });
      setFile(null);
      return;
    }
    setFile(f);
    setError(null);
    setAskOverwrite(false);
  };

  const doUpload = useCallback(
    async (overwrite: boolean) => {
      if (!file) return;
      setBusy(true);
      setError(null);
      try {
        const result = await uploadSkill(file, { overwrite });
        onUploaded(result); // Refresh list first: effective or not, this skill already belongs to the user.
        if (result.import_status === "pending") {
          setBusy(false);
          setPending(result);
          return;
        }
        reset();
        onClose();
      } catch (e) {
        if (e instanceof ApiError && e.code === "E_SKILL_NAME_EXISTS") {
          setAskOverwrite(true);
        }
        setError(
          skillWorkflowErrorPresentation(e, {
            surface: "upload",
            copy: {
              generic: t("failed"),
              transport: {
                requestTimedOut: te("transport.requestTimedOut"),
                serviceUnreachable: te("transport.serviceUnreachable"),
                retry: te("transport.retry"),
              },
            },
          }),
        );
      } finally {
        setBusy(false);
      }
    },
    [file, onUploaded, onClose, t, te],
  );

  if (!open) return null;

  const fileCard = (name: string | undefined, detail: string, trailing: ReactNode) => (
    <div className={styles.file}>
      <div className={styles.fileIcon} aria-hidden>
        <Package size={16} />
      </div>
      <div className={styles.fileMain}>
        <div className={styles.fileName}>{name}</div>
        <div className={styles.fileSize}>{detail}</div>
      </div>
      {trailing}
    </div>
  );

  const footer = pending ? (
    <>
      <Button variant="ghost" size="sm" onClick={close}>
        {ti("done")}
      </Button>
      {onEdit ? (
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            const uploaded = pending;
            reset();
            onClose();
            onEdit(uploaded);
          }}
        >
          {ti("go_edit")}
        </Button>
      ) : null}
    </>
  ) : (
    <>
      <Button variant="ghost" size="sm" disabled={busy} onClick={close}>
        {t("cancel")}
      </Button>
      {askOverwrite ? (
        <Button variant="primary" size="sm" loading={busy} disabled={busy} onClick={() => void doUpload(true)}>
          {t("overwrite")}
        </Button>
      ) : (
        <Button variant="primary" size="sm" loading={busy} disabled={busy || !file} onClick={() => void doUpload(false)}>
          {error && file ? t("retry") : t("upload")}
        </Button>
      )}
    </>
  );

  return (
    <Dialog title={pending ? ti("pending_title") : t("title")} onClose={close} busy={busy} footer={footer}>
      <div className={styles.body}>
        <p className={styles.hint}>{pending ? ti("not_effective_note") : t("format_hint")}</p>

        {pending ? (
          <div className={styles.receipt}>
            {fileCard(pending.name, formatMegabytes(pending.size_bytes, locale), (
              <Badge tone="warning" size="sm">{ti("pending_badge")}</Badge>
            ))}
            {report ? (
              <>
                <p className={styles.verdict}>{skillImportSummary(report, ti)}</p>
                <SkillImportFindings report={report} locale={locale} />
              </>
            ) : null}
            {!report?.findings?.some((finding) => finding.severity === "red") ? (
              <p className={styles.note}>{ti("pending_details_unavailable")}</p>
            ) : null}
          </div>
        ) : busy ? (
          fileCard(file?.name, t("upload_busy"), (
            <div className={styles.progress}>
              <ProgressBar decorative size={4} />
            </div>
          ))
        ) : (
          <>
            <FileDropzone
              accept={ACCEPTED}
              maxBytes={MAX_SIZE}
              inputTestId="skill-upload-file-input"
              title={t("drop_hint")}
              hint={t("limit_hint", { upload: MAX_UPLOAD_MB, unpacked: MAX_UNPACKED_MB })}
              onFiles={(files) => onPickFile(files[0])}
              onReject={(reason) => {
                setFile(null);
                setError({
                  message:
                    reason.kind === "count"
                      ? t("too_many")
                      : reason.kind === "size" && reason.file
                        ? oversizedMessage(reason.file.size)
                        : t("bad_ext"),
                });
              }}
              selected={
                file
                  ? fileCard(file.name, formatMegabytes(file.size, locale), (
                      <IconButton size="sm" label={t("cancel")} icon={<X size={14} />} onClick={() => setFile(null)} />
                    ))
                  : undefined
              }
            />
            {error ? (
              <ErrorNotice message={error.message} diagnostics={error.diagnostics} surface="upload" diagnosticsEnabled />
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
