"use client";

/**
 * Text controls for configuration forms: Input, Select and Textarea (controls audit, actions-forms §4).
 *
 * - Inside a `Field` they take the Field's id, hint/error ids and invalid state, so callers stop wiring
 *   `fieldDescribedBy` by hand. An explicit prop wins over the Field value.
 * - `autoComplete` defaults to "off": browsers otherwise fill login emails into address fields.
 * - Read-only values are not an input state: use `Field readOnly` (label, value as text, reason).
 * - Passwords and tokens use `SecretInput`, numbers with a unit `NumberInput`, search boxes `SearchField`.
 */

import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

import { joinIds, useFieldControl } from "@/components/ui/field-context";

export type ControlWidth = "full" | "auto" | "compact";
export type ControlSize = "md" | "sm";

interface ControlLook {
  /** Marks the control invalid (`aria-invalid`); defaults to the Field's error state. */
  invalid?: boolean;
  /** `full` fills the column (default), `auto` keeps the browser width, `compact` is 96px for short values. */
  width?: ControlWidth;
  /** `sm` for dense rows. */
  size?: ControlSize;
}

/** Shared class list: the refresh `ui-input` family plus modifiers; never `settings-input` (legacy 40px height). */
export function controlClassName(
  { width = "full", size = "md", mono = false }: { width?: ControlWidth; size?: ControlSize; mono?: boolean },
  ...extra: Array<string | false | null | undefined>
): string {
  return [
    "ui-input",
    width === "auto" ? null : `ui-input--${width}`,
    size === "sm" ? "ui-input--sm" : null,
    mono ? "ui-input--mono" : null,
    ...extra,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * id, aria-describedby, aria-invalid and aria-required from the Field, with explicit props taking precedence.
 * `aria-required` is only added when the Field is required, so a caller's own `aria-required` is never cleared.
 */
export function useFieldWiring(props: { id?: string; invalid?: boolean; describedBy?: string }) {
  const field = useFieldControl();
  const invalid = props.invalid ?? field?.invalid ?? false;
  return {
    id: props.id ?? field?.id,
    "aria-describedby": joinIds(field?.describedBy, props.describedBy),
    "aria-invalid": invalid ? (true as const) : undefined,
    ...(field?.required ? { "aria-required": true as const } : {}),
  };
}

export interface InputProps
  extends ControlLook,
    Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size" | "width" | "value" | "readOnly" | "children"> {
  /** Search → SearchField; password → SecretInput; number → NumberInput. */
  type?: "text" | "url" | "email" | "tel";
  value: string;
  onValueChange?: (value: string) => void;
  /** Monospace for IDs, URLs, keys and templates; also turns spell check and auto-capitalisation off. */
  mono?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    type = "text",
    value,
    onValueChange,
    onChange,
    invalid,
    width,
    size,
    mono = false,
    autoComplete = "off",
    spellCheck,
    autoCapitalize,
    className,
    id,
    "aria-describedby": describedBy,
    ...rest
  },
  ref,
) {
  const wiring = useFieldWiring({ id, invalid, describedBy });
  return (
    <input
      {...rest}
      {...wiring}
      ref={ref}
      type={type}
      value={value}
      className={controlClassName({ width, size, mono }, className)}
      autoComplete={autoComplete}
      spellCheck={spellCheck ?? (mono ? false : undefined)}
      autoCapitalize={autoCapitalize ?? (mono ? "off" : undefined)}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        onChange?.(event);
        onValueChange?.(event.target.value);
      }}
    />
  );
});

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps
  extends ControlLook,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, "size" | "width" | "value" | "multiple"> {
  value: string;
  onValueChange?: (value: string) => void;
  /** Options as data; `children` (option elements) are rendered after them. */
  options?: SelectOption[];
  /** A disabled empty first option, shown while nothing is chosen. */
  placeholder?: string;
}

/**
 * Native select for many options or options that come from the server. 2–4 short options use SegmentedControl,
 * options that need explaining use RadioGroup cards, yes/no inside a form uses Checkbox.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    value,
    onValueChange,
    onChange,
    options,
    placeholder,
    invalid,
    width,
    size,
    autoComplete = "off",
    className,
    id,
    children,
    "aria-describedby": describedBy,
    ...rest
  },
  ref,
) {
  const wiring = useFieldWiring({ id, invalid, describedBy });
  return (
    <select
      {...rest}
      {...wiring}
      ref={ref}
      value={value}
      autoComplete={autoComplete}
      className={controlClassName({ width, size }, className)}
      onChange={(event: ChangeEvent<HTMLSelectElement>) => {
        onChange?.(event);
        onValueChange?.(event.target.value);
      }}
    >
      {placeholder !== undefined ? (
        <option value="" disabled>
          {placeholder}
        </option>
      ) : null}
      {options?.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
      {children}
    </select>
  );
});

export interface TextareaProps
  extends Omit<ControlLook, "size">,
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "readOnly" | "children" | "width"> {
  value: string;
  onValueChange?: (value: string) => void;
  mono?: boolean;
  /** `vertical` (default) lets people drag the height; `none` fixes it. */
  resize?: "vertical" | "none";
  /** Grow with the content up to `maxRows`, then scroll. */
  autoResize?: boolean;
  maxRows?: number;
}

/** Multi-line text. Key/value and JSON editing use the key/value table, not a Textarea. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  {
    value,
    onValueChange,
    onChange,
    invalid,
    width,
    mono = false,
    resize = "vertical",
    autoResize = false,
    maxRows = 12,
    rows = 3,
    autoComplete = "off",
    spellCheck,
    className,
    id,
    "aria-describedby": describedBy,
    ...rest
  },
  forwardedRef,
) {
  const wiring = useFieldWiring({ id, invalid, describedBy });
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const setRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );

  useLayoutEffect(() => {
    const node = innerRef.current;
    if (!autoResize || !node) return;
    const style = window.getComputedStyle(node);
    const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5 || 20;
    const chrome = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
    node.style.height = "auto";
    const limit = lineHeight * maxRows + chrome;
    node.style.height = `${Math.min(node.scrollHeight, limit)}px`;
    node.style.overflowY = node.scrollHeight > limit ? "auto" : "hidden";
  }, [autoResize, maxRows, value]);

  return (
    <textarea
      {...rest}
      {...wiring}
      ref={setRef}
      rows={rows}
      value={value}
      autoComplete={autoComplete}
      spellCheck={spellCheck ?? (mono ? false : undefined)}
      className={controlClassName({ width, mono }, "ui-textarea", resize === "none" || autoResize ? "ui-input--fixed" : null, className)}
      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
        onChange?.(event);
        onValueChange?.(event.target.value);
      }}
    />
  );
});
