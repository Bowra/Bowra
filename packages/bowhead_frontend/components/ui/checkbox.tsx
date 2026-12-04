"use client";

/**
 * Checkbox (controls audit, actions-forms §5): a native checkbox whose whole row is the label.
 *
 * - A yes/no answer inside a configuration form with a save is a Checkbox and follows that save; an object's own
 *   enable state is a Switch and applies at once (config-form D4).
 * - `description` and `disabledReason` are lines under the label, both referenced by `aria-describedby`; the name
 *   comes from the label text alone (`aria-labelledby`), so the row stays one click target without a long name.
 * - Without `label` (table selection cells) pass `aria-label`; a `description` or `disabledReason` is then kept for
 *   screen readers only (visually hidden), so the box is still described by it.
 * - Disabled with a `disabledReason`, it stays focusable (`aria-disabled`, changes ignored) so keyboard users can reach
 *   the reason; without a reason it is natively disabled. When one reason covers many rows (a list limit stated once),
 *   pass its element id as `disabledReasonId` instead of repeating it under every row.
 * - Its name is its own label only. Put a single yes/no Checkbox directly in the form, not inside a Field; a Field
 *   around several Checkboxes names the group, and each Checkbox names its option.
 */

import { forwardRef, useCallback, useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from "react";

import { joinIds, useFieldControl } from "@/components/ui/field-context";

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked" | "defaultChecked" | "onChange" | "size"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Native mixed state (select-all headers). */
  indeterminate?: boolean;
  label?: ReactNode;
  description?: ReactNode;
  /** Always visible while disabled: why it cannot be changed and what to do instead. */
  disabledReason?: ReactNode;
  /** While disabled: the id of a reason already shown elsewhere (once for the list); the box stays focusable and is described by it. */
  disabledReasonId?: string;
  invalid?: boolean;
  /** Saving: ignores changes, marks `aria-busy`, stays focusable. */
  busy?: boolean;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  {
    checked,
    onCheckedChange,
    indeterminate = false,
    label,
    description,
    disabledReason,
    disabledReasonId,
    invalid,
    busy = false,
    disabled = false,
    className,
    id,
    "aria-describedby": describedBy,
    ...rest
  },
  forwardedRef,
) {
  const field = useFieldControl();
  const fallbackId = useId();
  const inputId = id ?? field?.id ?? fallbackId;
  // Not `-label`: inside a Field that id already names the Field label, and the box is named by its own text.
  const labelId = label !== undefined ? `${inputId}-text` : undefined;
  const descId = description ? `${inputId}-desc` : undefined;
  const reasonId = disabled && disabledReason ? `${inputId}-reason` : undefined;
  const sharedReasonId = disabled && !reasonId ? disabledReasonId : undefined;
  // Reachable while disabled when there is a reason to hear; otherwise native disabled.
  const softDisabled = Boolean(reasonId || sharedReasonId);
  const isInvalid = invalid ?? field?.invalid ?? false;
  const innerRef = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );

  useEffect(() => {
    if (innerRef.current) innerRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  const input = (
    <input
      {...rest}
      ref={setRef}
      id={inputId}
      type="checkbox"
      className={label === undefined ? ["ui-check__box", className].filter(Boolean).join(" ") : "ui-check__box"}
      checked={checked}
      disabled={disabled && !softDisabled}
      aria-disabled={softDisabled || undefined}
      // Named by the label text only: the description and reason are descriptions, not part of the name.
      aria-labelledby={labelId ?? rest["aria-labelledby"]}
      aria-busy={busy || undefined}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={joinIds(descId, reasonId, sharedReasonId, field?.describedBy, describedBy)}
      onChange={(event) => {
        if (busy || disabled) return;
        onCheckedChange(event.target.checked);
      }}
    />
  );

  if (label === undefined) {
    if (!descId && !reasonId) return input;
    // No visible row to hold them: keep the description and reason for screen readers so aria-describedby resolves.
    return (
      <>
        {input}
        {descId ? (
          <span id={descId} className="sr-only">
            {description}
          </span>
        ) : null}
        {reasonId ? (
          <span id={reasonId} className="sr-only">
            {disabledReason}
          </span>
        ) : null}
      </>
    );
  }

  return (
    <label className={["ui-check", disabled ? "is-disabled" : null, className].filter(Boolean).join(" ")} htmlFor={inputId}>
      {input}
      <span className="ui-check__text">
        <span id={labelId} className="ui-check__label">
          {label}
        </span>
        {description ? (
          <span id={descId} className="ui-check__desc">
            {description}
          </span>
        ) : null}
        {reasonId ? (
          <span id={reasonId} className="ui-check__reason">
            {disabledReason}
          </span>
        ) : null}
      </span>
    </label>
  );
});
