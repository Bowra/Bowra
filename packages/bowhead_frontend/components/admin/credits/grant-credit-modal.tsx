"use client";

/**
 * GrantCreditModal — admin grants user credit (transferred from the team pool).
 *
 * lib/admin-credits-api automatically generates a UUID idempotency_key. Disable the button immediately on click
 * to prevent accidental double clicks. The backend deduplicates for 24h.
 */

import { useId, useState } from "react";
import { useTranslations } from "next-intl";

import { DialogShell } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";

import {
  grantCredit,
  type CreditUserRow,
} from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";
import { CharIcon } from "@/components/char-icon";

interface Props {
  user: CreditUserRow;
  onClose: () => void;
  onSuccess: (newBalance: number) => void;
}

export function GrantCreditModal({ user, onClose, onSuccess }: Props) {
  const t = useTranslations("admin.credits");
  const [amount, setAmount] = useState("1000");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Config-form: an invalid amount is named under the amount field; the request error stays at the foot.
  const [amountError, setAmountError] = useState<string | null>(null);
  const idBase = useId();
  const { requestClose, guardDialog } = useDirtyCloseGuard(!busy && (amount !== "1000" || Boolean(reason.trim())), onClose);

  const submit = async () => {
    const n = parseInt(amount, 10);
    if (isNaN(n) || n < 1 || n > 1_000_000) {
      setAmountError(t("grant_amount_invalid"));
      focusFirstInvalid();
      return;
    }
    setAmountError(null);
    setBusy(true);
    setError(null);
    try {
      const out = await grantCredit(user.user_id, n, reason || undefined);
      onSuccess(out.new_balance);
    } catch (e: unknown) {
      setError(t(adminCreditsErrorKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell
      onClose={requestClose}
      busy={busy}
      label={t("grant_aria")}
      backdropClassName="legacy-credits-modal-backdrop"
      panelClassName="legacy-credits-modal legacy-credits-modal--grant"
    >
      <h3 className="legacy-credits-modal-title">{t("grant_modal_title")}</h3>
      <p className="legacy-credits-modal-sub">
        {user.email} {t("grant_current_balance", { balance: user.credit_balance.toLocaleString() })}
      </p>

      <Field id={`${idBase}-amount`} label={t("grant_amount_label")} error={amountError} className="legacy-credits-grant-field">
        <input
          id={`${idBase}-amount`}
          type="number"
          min={1} max={1_000_000}
          aria-invalid={amountError ? true : undefined}
          aria-describedby={amountError ? `${idBase}-amount-error` : undefined}
          value={amount}
          onChange={(e) => { setAmount(e.target.value); setAmountError(null); }}
          disabled={busy}
          className="ui-input legacy-input-credits-modal"
          autoFocus
        />
      </Field>

      <Field id={`${idBase}-reason`} label={t("grant_reason_label")} marker="optional" className="legacy-credits-grant-field">
        <input
          id={`${idBase}-reason`}
          type="text"
          maxLength={200}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy}
          placeholder={t("grant_reason_placeholder")}
          className="ui-input legacy-input-credits-modal"
        />
      </Field>

      <p className="legacy-credits-modal-hint"><CharIcon ch="ⓘ" /> {t("grant_pool_hint")}</p>

      {error ? (
        <div className="legacy-credits-modal-error legacy-credits-modal-error--grant">{error}</div>
      ) : null}

      <div className="credits-modal-foot legacy-credits-modal-foot">
        <button
          type="button" onClick={requestClose} disabled={busy}
          className="credits-btn credits-btn--secondary"
        >{t("cancel_button")}</button>
        <button
          type="button" onClick={submit} disabled={busy}
          className="credits-btn credits-btn--primary"
        >{busy ? "..." : t("grant_button")}</button>
      </div>
      {guardDialog}
    </DialogShell>
  );
}

