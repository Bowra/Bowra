"use client";

import { createContext, useContext } from "react";

/** What a control inside a Field needs to wire itself: its id, label id, description ids and invalid state. */
export interface FieldControlContext {
  /** The id the Field label points at (`<label for>`); the control renders it. */
  id: string;
  /** For group controls (SegmentedControl, RadioGroup) and buttons that cannot take the label's name through `for`. */
  labelId: string;
  /** Hint and error ids, ready for `aria-describedby`. */
  describedBy?: string;
  /** True while the Field shows an error. */
  invalid: boolean;
  /** The Field is required: controls write `aria-required` (the visible label stays unmarked, D1). */
  required?: boolean;
}

/** Kept apart from field.tsx so that controls can read it without pulling in the Field markup or next-intl. */
export const FieldContext = createContext<FieldControlContext | null>(null);

/** Read by shared controls (Input, Select, Textarea, NumberInput, SecretInput, Checkbox, SegmentedControl). */
export function useFieldControl(): FieldControlContext | null {
  return useContext(FieldContext);
}

/** Joins description ids, dropping empty ones; `undefined` when none are left. */
export function joinIds(...ids: Array<string | false | null | undefined>): string | undefined {
  return ids.filter(Boolean).join(" ") || undefined;
}

/**
 * After Save or Test finds missing or invalid fields, move focus to the first invalid control in the same dialog (or
 * form), so keyboard and screen-reader users land on the problem instead of staying on the button. Call it right after
 * setting the errors; it waits a frame for the errors to render.
 */
export function focusFirstInvalid(): void {
  if (typeof document === "undefined") return;
  const scope: ParentNode = document.activeElement?.closest('[role="dialog"], form') ?? document;
  window.requestAnimationFrame(() => {
    scope.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled])')?.focus();
  });
}
