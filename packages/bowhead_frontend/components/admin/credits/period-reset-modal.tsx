"use client";

/**
 * PeriodResetModal — period reset: preview + 24h cooldown + audit snapshot.
 *
 * Flow:
 *   1. On opening, immediately call periodResetPreview(mode); show affected-user count + custom-override list
 *   2. User clicks Execute Reset → call periodResetConfirm(mode)
 *   3. 429 → show cooldown countdown, disable button
 *   4. Success → close modal + onSuccess
 */

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";

import { ErrorNotice, shownError, type ShownError } from "@/components/error-notice";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";

import {
  AdminCreditsError,
  periodResetConfirm,
  periodResetPreview,
  type PeriodResetPreview,
} from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";
import { CharIcon } from "@/components/char-icon";
import { errorDiagnosticsFrom } from "@/lib/error-presentation";

type Mode = "balance_only" | "balance_and_quota";

interface Props {
  mode: Mode;
  onClose: () => void;
  onSuccess: () => void;
  onSwitchMode: (mode: Mode) => void;
}

export function PeriodResetModal({ mode, onClose, onSuccess, onSwitchMode }: Props) {
  const t = useTranslations("admin.credits");
  const common = useTranslations("common");
  const statusId = useId();
  const [preview, setPreview] = useState<{ mode: Mode; data: PeriodResetPreview } | null>(null);
  const currentPreview = preview?.mode === mode ? preview.data : null;
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ShownError | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // load preview on mount + mode change
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPreview(null);
    setError(null);
    setCooldownSec(null);
    periodResetPreview(mode)
      .then((data) => {
        if (!cancelled) setPreview({ mode, data: data.preview });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof AdminCreditsError && e.status === 429) {
          setCooldownSec(e.retryAfter ?? 0);
          if (!e.retryAfter) setError(shownError(t(adminCreditsErrorKey(e)), e));
        } else {
          setError(shownError(t(adminCreditsErrorKey(e)), e));
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mode, previewAttempt, t]);

  // cooldown countdown
  useEffect(() => {
    if (cooldownSec == null || cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec((s) => (s == null || s <= 0 ? s : s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await periodResetConfirm(mode);
      onSuccess();
    } catch (e: unknown) {
      if (e instanceof AdminCreditsError && e.status === 429) {
        setPreview(null);
        setCooldownSec(e.retryAfter ?? 0);
        if (!e.retryAfter) setError(shownError(t(adminCreditsErrorKey(e)), e));
      } else {
        setError(shownError(t(adminCreditsErrorKey(e)), e));
      }
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "balance_only"
    ? t("reset_modal_title_balance")
    : t("reset_modal_title_full");
  const coolingDown = cooldownSec != null && cooldownSec > 0;
  const canConfirm = !loading && !coolingDown && Boolean(currentPreview);

  const formatWait = (sec: number): string => {
    if (sec <= 0) return "0s";
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  return (
    <DialogShell
      onClose={onClose}
      busy={busy}
      label={t("period_reset_aria")}
      backdropClassName="legacy-credits-modal-backdrop"
      panelClassName="legacy-credits-modal legacy-credits-modal--reset"
    >
      <h3 className="legacy-credits-modal-title legacy-credits-modal-title--reset">{title}</h3>

      {/* Mode switcher: switching reloads the preview for that mode. */}
      <SegmentedControl<Mode>
        value={mode}
        onValueChange={(next) => {
          if (next !== mode) onSwitchMode(next);
        }}
        busy={busy}
        aria-label={t("period_reset_aria")}
        className="legacy-credits-mode-tabs"
      >
        <Segment value="balance_only">{t("period_reset_balance_only")}</Segment>
        <Segment value="balance_and_quota">{t("period_reset_full")}</Segment>
      </SegmentedControl>

      {loading ? (
        <div className="legacy-credits-reset-skeleton" />
      ) : coolingDown ? (
        <div id={statusId} className="legacy-credits-reset-cooldown">
          ⏱ {t("reset_cooldown_active", { wait: formatWait(cooldownSec) })}
        </div>
      ) : currentPreview ? (
        <PreviewBody preview={currentPreview} />
      ) : null}

      {error ? (
        <div id={coolingDown ? undefined : statusId}>
          <ErrorNotice message={error.message} diagnostics={errorDiagnosticsFrom(error.error)} surface="settings" />
        </div>
      ) : null}

      <p className="legacy-credits-modal-hint legacy-credits-modal-hint--reset">
        {t("reset_balance_policy")}
      </p>

      {/* credits-modal-foot is only a footer marker, without styles: only danger buttons inside dialog footers are solid red */}
      <div className="credits-modal-foot legacy-credits-modal-foot">
        <Button onClick={onClose} disabled={busy}>
          {t("cancel_button")}
        </Button>
        {!canConfirm && !loading && !coolingDown ? (
          <Button onClick={() => setPreviewAttempt((attempt) => attempt + 1)}>
            {common("retry")}
          </Button>
        ) : null}
        <Button
          variant="danger"
          loading={busy}
          aria-disabled={!canConfirm || undefined}
          aria-describedby={!canConfirm && (coolingDown || error) ? statusId : undefined}
          onClick={() => {
            if (canConfirm && !busy) void submit();
          }}
        >
          {t("reset_confirm")}
        </Button>
      </div>
    </DialogShell>
  );
}

function PreviewBody({ preview }: { preview: PeriodResetPreview }) {
  const t = useTranslations("admin.credits");
  const customCount = preview.custom_quota_overrides.length;
  return (
    <div className="legacy-credits-reset-preview">
      <div className="legacy-credits-reset-affected">
        {t("reset_affected", { count: preview.users.length })}
      </div>
      {customCount > 0 ? (
        <div className="legacy-credits-reset-overrides">
          <CharIcon ch="⚠" /> {t("reset_custom_overrides", { n: customCount })}
          <ul className="legacy-credits-reset-overrides-list">
            {preview.custom_quota_overrides.slice(0, 5).map((o) => (
              <li key={o.user_id}>
                {o.email}: {o.current_quota.toLocaleString()} → {o.new_quota.toLocaleString()}
              </li>
            ))}
            {preview.custom_quota_overrides.length > 5 ? (
              <li className="legacy-credits-reset-overrides-more">{t("and_n_more", { n: preview.custom_quota_overrides.length })}</li>
            ) : null}
          </ul>
        </div>
      ) : null}
      <div className="legacy-credits-reset-balance">
        team_balance: {preview.team_balance_before.toLocaleString()} → {preview.team_balance_after.toLocaleString()}
      </div>
    </div>
  );
}

