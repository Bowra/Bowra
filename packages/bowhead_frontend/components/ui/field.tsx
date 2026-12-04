"use client";

import { type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { FieldContext, joinIds } from "@/components/ui/field-context";
import styles from "./section-heading.module.css";

export { useFieldControl, type FieldControlContext } from "@/components/ui/field-context";

/**
 * Form field: label + control + hint/error. Shared controls (Input, Select, Textarea, NumberInput, SecretInput,
 * Checkbox, SegmentedControl) read the Field context for their id, description and invalid state; hand-written
 * controls still use `fieldDescribedBy`. One shared control per Field: every shared control inside takes the Field id.
 */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  style,
  className,
  suggestion,
  help,
  marker = null,
  required = false,
  readOnly,
}: {
  id: string;
  label: ReactNode;
  help?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
  /** Classes appended after settings-field (legacy classes moved from inline styles, UI-refresh hooks). */
  className?: string;
  /**
   * C6 · the field has a pending AI suggestion: accent outline plus a “Suggested” badge; activating the
   * badge reveals the matching row in the AI suggestions section.
   */
  suggestion?: { label: string; onReveal: () => void };
  /** Configuration forms mark only optional fields (D1); required fields carry no marker. */
  marker?: "optional" | null;
  /**
   * Announce the field as required to assistive technology: the shared control inside writes `aria-required`. Nothing
   * visible changes, since configuration forms mark only optional fields (D1). Do not combine with `marker="optional"`.
   */
  required?: boolean;
  /**
   * Read-only value mode: children render as text, with an optional reason saying why and what to do instead.
   * `actions` (a CopyButton, a dismiss button) sit after the value on its line; `mono` sets keys, URLs and tokens in
   * the monospace face.
   */
  readOnly?: { reason?: ReactNode; actions?: ReactNode; mono?: boolean };
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const reasonId = readOnly?.reason ? `${id}-reason` : undefined;
  const labelId = `${id}-label`;
  const labelText = (
    <>
      {label}
      {marker === "optional" ? (
        <>
          {" "}
          <OptionalMarker />
        </>
      ) : null}
    </>
  );
  const labelNode = readOnly ? (
    <span className="settings-field__label" id={labelId}>{labelText}</span>
  ) : (
    <label className="settings-field__label" htmlFor={id} id={labelId}>{labelText}</label>
  );
  const describedBy = joinIds(hintId, errorId);
  return (
    <div className={["settings-field", className, suggestion ? styles.suggested : null].filter(Boolean).join(" ")} style={style}>
      {suggestion || help ? (
        <span className={`settings-field__label-row ${styles.labelRow}`}>
          {labelNode}
          {help}
          {suggestion ? <SuggestionBadge label={suggestion.label} onReveal={suggestion.onReveal} /> : null}
        </span>
      ) : (
        labelNode
      )}
      {readOnly ? (
        <div className="settings-field__value" role="group" aria-labelledby={labelId} aria-describedby={reasonId}>
          {readOnly.actions ? (
            <div className="settings-field__value-row">
              <div className={readOnly.mono ? "settings-field__value-text settings-field__value-text--mono" : "settings-field__value-text"}>{children}</div>
              <div className="settings-field__value-actions">{readOnly.actions}</div>
            </div>
          ) : (
            <div className={readOnly.mono ? "settings-field__value-text settings-field__value-text--mono" : "settings-field__value-text"}>{children}</div>
          )}
          {readOnly.reason ? <div id={reasonId} className="settings-field__reason">{readOnly.reason}</div> : null}
        </div>
      ) : (
        <FieldContext.Provider value={{ id, labelId, describedBy, invalid: Boolean(error), required: required && marker !== "optional" }}>{children}</FieldContext.Provider>
      )}
      {hint ? (
        <div id={hintId} className="settings-field__hint">
          {hint}
        </div>
      ) : null}
      {error ? (
        <div id={errorId} className="settings-field__error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A label in the person's words plus the name the external console shows for the same value, as a small monospace
 * suffix (config-form design §4: 飞书 「应用 ID」 `APP_ID`). Use it only where the person must find the value in that
 * console. The suffix is left out when the label already is that name (English labels often are).
 */
export function ConsoleKeyLabel({ label, consoleKey }: { label: string; consoleKey: string }) {
  if (label.trim().toLowerCase() === consoleKey.trim().toLowerCase()) return <>{label}</>;
  return (
    <>
      {label} <code className="settings-field__key">{consoleKey}</code>
    </>
  );
}

/** Only mounted when a field is optional, so Field itself does not need the intl provider. */
function OptionalMarker() {
  const t = useTranslations("common");
  return <span className="settings-field__marker">{t("optional")}</span>;
}

export function fieldDescribedBy(id: string, opts: { hint?: boolean; error?: boolean }) {
  return [
    opts.hint ? `${id}-hint` : null,
    opts.error ? `${id}-error` : null,
  ].filter(Boolean).join(" ") || undefined;
}

/** C6 · “Suggested” badge: reveals the matching row in the AI suggestions section. */
export function SuggestionBadge({ label, onReveal }: { label: string; onReveal: () => void }) {
  return (
    <button type="button" className={styles.suggestionBadge} onClick={onReveal}>
      <Badge tone="accent" size="sm">{label}</Badge>
    </button>
  );
}
