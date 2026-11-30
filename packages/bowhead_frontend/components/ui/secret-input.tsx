"use client";

/**
 * One secret field for every configuration form (config-form design §5.2, controls audit §6a). Three states:
 * - Empty (`saved` is null): a password input with a show/hide toggle.
 * - Saved: 「已保存」 plus whatever identifying hint the backend already returns (last 4, fingerprint), and 更换
 *   (and 清除 where the backend can clear). A stored secret is never put back into an input.
 * - Replacing: the input again, plus 取消更换, which returns to Saved and drops the typed value.
 *
 * It only presents: the form reads `replacing` and `value` and decides what its own endpoint needs (omit, null or
 * an empty string mean different things per backend).
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Lock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { joinIds, useFieldControl } from "@/components/ui/field-context";
import { controlClassName } from "@/components/ui/input";

export function SecretInput({
  value,
  onValueChange,
  saved = null,
  replacing,
  onReplacingChange,
  onClear,
  placeholder,
  name,
  id,
  invalid,
  disabled = false,
  mono = true,
  revealable = true,
  autoComplete = "new-password",
}: {
  /** The new secret being typed; never a stored one. */
  value: string;
  onValueChange: (value: string) => void;
  /** null → Empty state. An object → Saved state; `hint` is shown as the backend returns it. */
  saved?: { hint?: ReactNode } | null;
  replacing: boolean;
  onReplacingChange: (replacing: boolean) => void;
  /** Only where the backend can clear the secret without deleting the object. */
  onClear?: () => void;
  placeholder?: string;
  name?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  mono?: boolean;
  revealable?: boolean;
  /** Never `current-password` in configuration forms. */
  autoComplete?: string;
}) {
  const t = useTranslations("common");
  const field = useFieldControl();
  const [revealed, setRevealed] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const pendingFocus = useRef<"input" | "replace" | null>(null);
  const controlId = id ?? field?.id;
  const isInvalid = invalid ?? field?.invalid ?? false;
  const showSaved = Boolean(saved) && !replacing;

  // 更换 moves focus into the new input; 取消更换 moves it back to 更换.
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (!target || !rootRef.current) return;
    const node = rootRef.current.querySelector<HTMLElement>(target === "input" ? "input" : "[data-secret-replace]");
    node?.focus();
  }, [showSaved]);

  if (showSaved && saved) {
    const statusId = controlId ? `${controlId}-saved` : undefined;
    const replaceTextId = controlId ? `${controlId}-replace` : undefined;
    return (
      <span className="ui-secret ui-secret--saved" ref={rootRef}>
        <span className="ui-secret__status" id={statusId}>
          <Lock size={14} aria-hidden="true" />
          <span>{t("secret_saved")}</span>
          {saved.hint ? <span className="ui-secret__hint">{saved.hint}</span> : null}
        </span>
        {/* No element takes the Field id here: a label click must not start a replace. 更换 names itself with the
            field label instead ("更换 访问密钥"). */}
        <Button
          size="sm"
          data-secret-replace=""
          disabled={disabled}
          aria-labelledby={replaceTextId && field ? `${replaceTextId} ${field.labelId}` : undefined}
          aria-describedby={joinIds(statusId, field?.describedBy)}
          onClick={() => {
            onValueChange("");
            pendingFocus.current = "input";
            onReplacingChange(true);
          }}
        >
          <span id={replaceTextId}>{t("secret_replace")}</span>
        </Button>
        {onClear ? (
          <Button size="sm" variant="danger" disabled={disabled} onClick={onClear}>
            {t("secret_clear")}
          </Button>
        ) : null}
      </span>
    );
  }

  return (
    <span className="ui-secret" ref={rootRef}>
      <input
        id={controlId}
        name={name}
        className={controlClassName({ width: "full", mono }, "ui-secret__input")}
        type={revealed ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        disabled={disabled}
        aria-invalid={isInvalid ? true : undefined}
        aria-required={field?.required ? true : undefined}
        aria-describedby={field?.describedBy}
        onChange={(event) => onValueChange(event.target.value)}
      />
      {revealable ? (
        // One state signal: the label says what pressing does (显示 / 隐藏), so no aria-pressed as well.
        <Button size="sm" aria-controls={controlId} disabled={disabled} onClick={() => setRevealed((current) => !current)}>
          {revealed ? t("secret_hide") : t("secret_show")}
        </Button>
      ) : null}
      {saved ? (
        <Button
          size="sm"
          variant="plain"
          disabled={disabled}
          onClick={() => {
            onValueChange("");
            setRevealed(false);
            pendingFocus.current = "replace";
            onReplacingChange(false);
          }}
        >
          {t("secret_cancel_replace")}
        </Button>
      ) : null}
    </span>
  );
}
