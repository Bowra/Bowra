"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";

import { DialogShell } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";

import { updateTeamCreditQuota } from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";

interface Props {
  currentQuota: number;
  onClose: () => void;
  onSuccess: () => void;
}

export function TeamQuotaModal({ currentQuota, onClose, onSuccess }: Props) {
  const t = useTranslations("admin.credits");
  const [newQuota, setNewQuota] = useState(currentQuota);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Config-form D1: the confirm button is not disabled for a short reason; clicking it says what is missing.
  const [reasonError, setReasonError] = useState<string | null>(null);
  const idBase = useId();
  const { requestClose, guardDialog } = useDirtyCloseGuard(!submitting && (newQuota !== currentQuota || Boolean(reason.trim())), onClose);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (reason.trim().length < 10) {
      setReasonError(t("team_quota_reason_too_short", { n: 10 - reason.trim().length }));
      focusFirstInvalid();
      return;
    }
    setReasonError(null);
    setSubmitting(true);
    setError(null);
    try {
      await updateTeamCreditQuota({ new_quota: newQuota, reason: reason.trim() });
      onSuccess();
    } catch (cause) {
      setError(t(adminCreditsErrorKey(cause)));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell
      onClose={requestClose}
      busy={submitting}
      labelledBy="team-quota-modal-title"
      backdropClassName="legacy-credits-quota-backdrop"
      panelClassName="legacy-credits-quota-modal"
    >
      <form noValidate onSubmit={submit}>
        <h2 id="team-quota-modal-title" className="legacy-credits-quota-title">
          {t("team_quota_title")}
        </h2>
        {/* Read-only value: text, not a disabled input (config-form §4). */}
        <Field id={`${idBase}-current`} label={t("team_quota_current")} readOnly={{}} className="legacy-credits-quota-field">
          {currentQuota.toLocaleString()}
        </Field>
        <Field id={`${idBase}-new`} label={t("team_quota_new")} className="legacy-credits-quota-field">
          <input
            id={`${idBase}-new`}
            type="number"
            min="0"
            step="1000"
            value={newQuota}
            onChange={(event) => setNewQuota(Math.max(0, Number.parseInt(event.target.value, 10) || 0))}
            className="ui-input legacy-input-team-quota"
          />
        </Field>
        <Field id={`${idBase}-reason`} label={t("team_quota_reason")} error={reasonError} className="legacy-credits-quota-field">
          <textarea
            id={`${idBase}-reason`}
            rows={3}
            maxLength={500}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? `${idBase}-reason-error` : `${idBase}-reason-count`}
            value={reason}
            onChange={(event) => { setReason(event.target.value); setReasonError(null); }}
            placeholder={t("team_quota_reason_placeholder")}
            className="ui-input legacy-input-team-quota legacy-credits-quota-textarea"
          />
          {/* The error already says how many characters are missing; the counter comes back on the next edit. */}
          {reasonError ? null : (
            <span id={`${idBase}-reason-count`} className="legacy-credits-quota-count">
              {reason.trim().length < 10 ? t("team_quota_reason_remaining", { n: 10 - reason.trim().length }) : `${reason.length} / 500`}
            </span>
          )}
        </Field>
        {error ? <p role="alert" className="legacy-credits-quota-error">{error}</p> : null}
        <div className="credits-modal-foot legacy-credits-modal-foot">
          <button type="button" onClick={requestClose} className="legacy-credits-quota-btn">{t("cancel_button")}</button>
          <button type="submit" disabled={submitting} className="legacy-credits-quota-btn legacy-credits-quota-btn--primary">
            {submitting ? t("team_quota_submitting") : t("team_quota_confirm", { from: currentQuota.toLocaleString(), to: newQuota.toLocaleString() })}
          </button>
        </div>
      </form>
      {guardDialog}
    </DialogShell>
  );
}

