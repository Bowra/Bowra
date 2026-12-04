"use client";

import { forwardRef, type KeyboardEvent } from "react";
import { Search } from "@/components/icons";

type SearchProps = {
  label: string;
  value: string;
  onChange: (query: string) => void;
};

type CompositionProps = {
  /** An input method started composing; `onChange` still reports the uncommitted text. */
  onCompositionStart?: () => void;
  /** The input method committed `value` (searches that query a server wait for it). */
  onCompositionEnd?: (value: string) => void;
};

type FieldProps = {
  /** Placement only. */
  className?: string;
  type?: "search" | "text";
  /**
   * The visible hint while empty, when it should say more than the name ("按名称、用途或来源搜索…" for a field named
   * 搜索智能体). Defaults to `label`. The accessible name is always `label`, so a hint never replaces it.
   */
  placeholder?: string;
  /** Native: the field cannot be used now (the list it searches is read-only or not loaded). Shown dimmed. */
  disabled?: boolean;
  maxLength?: number;
  /** The form field name, for searches inside a form. */
  name?: string;
  /**
   * Off by default: a search box filters a list, so the browser's past entries would cover the results. Pass a value
   * only when remembering past searches helps.
   */
  autoComplete?: string;
  /** The input's id, for a label or a reference elsewhere. */
  id?: string;
  /** Ids of hints that describe the search (a format note, a limit). */
  "aria-describedby"?: string;
};

/** The toolbar search field: product icon, filled box and focus ring. The accessible name is `label`. */
export const SearchField = forwardRef<HTMLInputElement, SearchProps & CompositionProps & FieldProps>(
  function SearchField(
    { label, value, onChange, onCompositionStart, onCompositionEnd, className, type = "search", placeholder, disabled, maxLength, name, autoComplete = "off", id, "aria-describedby": describedBy },
    ref,
  ) {
    return (
      <label className={["reports-search", className].filter(Boolean).join(" ")}>
        <Search aria-hidden="true" />
        <input
          type={type}
          ref={ref}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd ? (event) => onCompositionEnd(event.currentTarget.value) : undefined}
          placeholder={placeholder ?? label}
          aria-label={label}
          disabled={disabled}
          maxLength={maxLength}
          name={name}
          autoComplete={autoComplete}
          id={id}
          aria-describedby={describedBy}
        />
      </label>
    );
  },
);

/** The Space picker search leaves arrows and dismissal keys with its surrounding menu. */
export function MenuSearchInput({ label, value, onChange }: SearchProps) {
  function keepTyping(event: KeyboardEvent<HTMLInputElement>) {
    if (!["ArrowDown", "ArrowUp", "Escape", "Tab"].includes(event.key)) event.stopPropagation();
  }
  return (
    <input
      type="search"
      className="legacy-menu-space-search"
      placeholder={label}
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={keepTyping}
    />
  );
}
