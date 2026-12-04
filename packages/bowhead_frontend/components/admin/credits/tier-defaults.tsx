"use client";

/**
 * TierDefaults — admin credit-tier default configuration.
 *
 * Show: default quota for PRO / ULTRA.
 * Edit: small modal (number input) → POST /api/v1/admin/team/tier-credits.
 * Copy: changes here do **not** automatically apply to existing users.
 */

import { useCallback, useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";

import { ErrorNotice, shownError, type ShownError } from "@/components/error-notice";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, fieldDescribedBy } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/state-block";

import { fetchTeamCredits, updateTierCredits } from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";
import { CharIcon } from "@/components/char-icon";
import { errorDiagnosticsFrom } from "@/lib/error-presentation";

interface TierCredits {
  pro: number;
  ultra: number;
}

interface Props {
  teamId: string | null;
  onChange: () => void;
  refreshTick: number;
}

export function TierDefaults({ teamId, onChange, refreshTick }: Props) {
  const t = useTranslations("admin.credits");
  const userFacingError = useCallback(
    (cause: unknown) => t(adminCreditsErrorKey(cause)),
    [t],
  );
  const [tierCredits, setTierCredits] = useState<TierCredits | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<"pro" | "ultra" | null>(null);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchTeamCredits()
      .then((data) => {
        if (!cancelled) {
          const tc = data.tier_credits || {};
          setTierCredits({
            pro: Number(tc.pro ?? 5000),
            ultra: Number(tc.ultra ?? 30000),
          });
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(userFacingError(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [refreshTick, teamId, userFacingError]);

  if (loading) {
    return (
      <section className="legacy-credits-card">
        <SectionHeader>{t("tier_defaults")}</SectionHeader>
        <div className="legacy-credits-tier-skeleton legacy-credits-tier-skeleton--first" />
        <div className="legacy-credits-tier-skeleton" />
      </section>
    );
  }

  if (error || !tierCredits) {
    return (
      <section className="legacy-credits-card">
        <SectionHeader>{t("tier_defaults")}</SectionHeader>
        <EmptyState kind="error" layout="inline" title={error || t("err_generic")} />
      </section>
    );
  }

  return (
    <section className="legacy-credits-card credits-tiers">
      <SectionHeader>{t("tier_defaults")}</SectionHeader>
      <TierRow
        label={t("tier_pro")}
        value={tierCredits.pro}
        onEdit={() => setEditing("pro")}
        editLabel={t("edit_button")}
      />
      <TierRow
        label={t("tier_ultra")}
        value={tierCredits.ultra}
        onEdit={() => setEditing("ultra")}
        editLabel={t("edit_button")}
      />
      <p className="legacy-credits-tier-hint">
        <CharIcon ch="ⓘ" /> {t("tier_defaults_hint")}
      </p>
      {editing && teamId && (
        <EditTierModal
          tier={editing}
          currentValue={editing === "pro" ? tierCredits.pro : tierCredits.ultra}
          allValues={tierCredits}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); onChange(); }}
          userFacingError={userFacingError}
        />
      )}
    </section>
  );
}

// Original inline styles moved into legacy-appearance classes (styles/ui-controls-legacy.css, Page-by-page Acceptance B)
function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="legacy-credits-section-title">{children}</h2>
  );
}

function TierRow({ label, value, onEdit, editLabel }: {
  label: string; value: number; onEdit: () => void; editLabel: string;
}) {
  const t = useTranslations("admin.credits");
  return (
    <div className="legacy-credits-tier-row">
      <div className="legacy-credits-tier-main">
        <span className="legacy-credits-tier-label">{label}</span>
        <span className="legacy-credits-tier-value">
          {t("credit_amount", { amount: value.toLocaleString(), count: value })}
        </span>
      </div>
      <Button variant="ghost" size="sm" onClick={onEdit}>{editLabel}</Button>
    </div>
  );
}

function EditTierModal({ tier, currentValue, allValues, onClose, onSaved, userFacingError }: {
  tier: "pro" | "ultra";
  currentValue: number;
  allValues: TierCredits;
  onClose: () => void;
  onSaved: () => void;
  userFacingError: (cause: unknown) => string;
}) {
  const t = useTranslations("admin.credits");
  const idBase = useId();
  const inputId = `${idBase}-quota`;
  const [value, setValue] = useState(String(currentValue));
  const [saving, setSaving] = useState(false);
  // A value out of range is a field error under the input; a failed save is an ErrorNotice.
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const [err, setErr] = useState<ShownError | null>(null);

  const save = async () => {
    const n = parseInt(value, 10);
    if (isNaN(n) || n < 1 || n > 999_999_999) {
      setFieldErr(t("invalid_number"));
      document.getElementById(inputId)?.focus();
      return;
    }
    setFieldErr(null);
    setSaving(true);
    setErr(null);
    try {
      const updated = { ...allValues, [tier]: n };
      await updateTierCredits(updated);
      onSaved();
    } catch (e: unknown) {
      setErr(shownError(userFacingError(e), e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      onClose={onClose}
      busy={saving}
      label={t("edit_default_aria", { tier })}
      backdropClassName="legacy-credits-modal-backdrop"
      panelClassName="legacy-credits-modal legacy-credits-modal--tier"
    >
      <h3 className="legacy-credits-tier-title">
        {tier.toUpperCase()} {t("edit_quota_label")}
      </h3>
      <Field id={inputId} label={t("edit_quota_label")} error={fieldErr}>
        <input
          id={inputId}
          type="number"
          min={1} max={999_999_999}
          value={value}
          onChange={(e) => { setValue(e.target.value); setFieldErr(null); }}
          disabled={saving}
          aria-invalid={fieldErr ? true : undefined}
          aria-describedby={fieldDescribedBy(inputId, { error: Boolean(fieldErr) })}
          className="ui-input legacy-input-tier-default"
        />
      </Field>
      {err ? (
        <ErrorNotice message={err.message} diagnostics={errorDiagnosticsFrom(err.error)} surface="settings" />
      ) : null}
      <div className="credits-modal-foot legacy-credits-modal-foot legacy-credits-modal-foot--spaced">
        <Button onClick={onClose} disabled={saving}>
          {t("cancel_button")}
        </Button>
        <Button
          variant="primary"
          loading={saving}
          onClick={() => {
            if (!saving) void save();
          }}
        >
          {t("save_button")}
        </Button>
      </div>
    </DialogShell>
  );
}

