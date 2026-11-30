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

/** The Reports toolbar search field, including its focus ring and product icon. */
export const SearchField = forwardRef<
  HTMLInputElement,
  SearchProps & CompositionProps & { className?: string; type?: "search" | "text" }
>(
  function SearchField({ label, value, onChange, onCompositionStart, onCompositionEnd, className, type = "search" }, ref) {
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
          placeholder={label}
          aria-label={label}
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
