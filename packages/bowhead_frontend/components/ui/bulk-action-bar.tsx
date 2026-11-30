"use client";

/**
 * Bulk action bar (controls audit, lists and cards §6): what the viewer can do with the selected rows.
 *
 * - The caller keeps it mounted; it renders nothing while `count` is 0. It appears after the first selection without
 *   taking focus, and the count is announced politely.
 * - The caller writes the whole count label and the select-all label, naming the object and its measure word
 *   ("已选 2 个智能体", "选择筛选出的全部 102 个智能体"), never a bare 条 / 项.
 * - Tab order: select-all → actions (primary first, danger last) → Clear. Escape inside the bar clears.
 * - When the bar disappears with focus inside (Clear, Escape, the last selected row removed), focus goes to
 *   `returnFocus()`.
 * - A disabled action with `disabledReason` stays focusable (`aria-disabled`) and is described by its reason.
 * - `placement="inline"`: a band above the table; `"floating"`: a bar stuck to the bottom of the list. Below 640 px,
 *   `narrow="hide"` hides it (lists without selection on phones) and `"dock"` docks it to the viewport bottom.
 */

import { useId, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

export interface BulkAction {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect(): void;
  /** Red text, after the other actions (decision 23); the caller confirms first. */
  danger?: boolean;
  disabled?: boolean;
  /** Why the action is unavailable; shown under the bar and read with the button. */
  disabledReason?: string;
  busy?: boolean;
  testId?: string;
}

export interface BulkSelectAll {
  /** "选择筛选出的全部 102 个智能体". */
  label: string;
  onSelect(): void | Promise<void>;
  state?: "idle" | "loading" | "error";
  /** Shown with Retry when `state` is "error". */
  errorLabel?: string;
}

export interface BulkActionBarProps {
  count: number;
  /** "已选 3 个智能体" / "report.pdf selected". */
  countLabel: string;
  /** Accessible name of the group ("批量操作所选智能体"). */
  label: string;
  selectAll?: BulkSelectAll;
  /** At most one primary action. */
  primary?: BulkAction;
  actions?: BulkAction[];
  onClear: () => void;
  placement?: "inline" | "floating";
  narrow?: "dock" | "hide";
  busy?: boolean;
  returnFocus?: () => HTMLElement | null;
  escapeClears?: boolean;
  className?: string;
}

// Layout effects do nothing during the static prerender; the bar renders nothing there anyway.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? () => undefined : useLayoutEffect;

export function BulkActionBar({
  count,
  countLabel,
  label,
  selectAll,
  primary,
  actions = [],
  onClear,
  placement = "inline",
  narrow = "dock",
  busy = false,
  returnFocus,
  escapeClears = true,
  className,
}: BulkActionBarProps) {
  const t = useTranslations("common");
  const hintBase = useId();
  const focusInside = useRef(false);
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  const visible = count > 0;

  useIsomorphicLayoutEffect(() => {
    if (visible || !focusInside.current) return;
    focusInside.current = false;
    // Only when focus was lost with the bar; never take it from where the viewer moved it.
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    returnFocusRef.current?.()?.focus();
  }, [visible]);

  if (!visible) return null;

  const regular = actions.filter((action) => !action.danger);
  const danger = actions.filter((action) => action.danger);
  const ordered = [...(primary ? [{ action: primary, variant: "primary" as const }] : []),
    ...regular.map((action) => ({ action, variant: "secondary" as const })),
    ...danger.map((action) => ({ action, variant: "danger" as const }))];
  const pendingReason = busy ? t("busy_reason") : undefined;
  const reasons = ordered
    .map(({ action }) => ({ id: `${hintBase}-${action.id}`, text: action.disabled ? action.disabledReason : undefined }))
    .filter((entry): entry is { id: string; text: string } => Boolean(entry.text));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !escapeClears) return;
    event.stopPropagation();
    onClear();
  };
  const onFocus = () => { focusInside.current = true; };
  // A blur without a new target (the focused button was removed with the bar) keeps the flag for the return above.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && !event.currentTarget.contains(next)) focusInside.current = false;
  };

  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={busy || undefined}
      data-narrow={narrow}
      className={["ui-bulkbar", `ui-bulkbar--${placement}`, className].filter(Boolean).join(" ")}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <span className="ui-bulkbar__count" role="status" aria-live="polite">{countLabel}</span>
      {selectAll ? (
        selectAll.state === "error" ? (
          <span className="ui-bulkbar__error" role="alert">
            {selectAll.errorLabel}
            <Button variant="plain" size="sm" onClick={() => void selectAll.onSelect()}>{t("retry")}</Button>
          </span>
        ) : (
          <Button
            variant="plain"
            size="sm"
            className="ui-bulkbar__select-all"
            loading={selectAll.state === "loading"}
            aria-disabled={selectAll.state === "loading" || undefined}
            onClick={() => {
              if (selectAll.state !== "loading") void selectAll.onSelect();
            }}
          >
            {selectAll.label}
          </Button>
        )
      ) : null}
      <span className="ui-bulkbar__space" />
      <span className="ui-bulkbar__actions">
        {ordered.map(({ action, variant }) => {
          const reasonId = action.disabled && action.disabledReason ? `${hintBase}-${action.id}` : undefined;
          const unavailable = Boolean(action.disabled || busy);
          return (
            <Button
              key={action.id}
              variant={variant}
              size="sm"
              data-testid={action.testId}
              loading={action.busy}
              // A reason keeps the button reachable; without one a plain disabled button is enough.
              disabled={action.disabled && !reasonId && !busy ? true : undefined}
              aria-disabled={(unavailable && (reasonId || busy)) ? true : undefined}
              aria-describedby={reasonId}
              title={!reasonId ? pendingReason : undefined}
              onClick={() => {
                if (!unavailable) action.onSelect();
              }}
            >
              {action.icon}
              {action.label}
            </Button>
          );
        })}
      </span>
      <span className="ui-bulkbar__sep" aria-hidden="true" />
      <Button variant="plain" size="sm" className="ui-bulkbar__clear" onClick={onClear}>
        {t("clear_selection")}
      </Button>
      {reasons.length ? (
        <span className="ui-bulkbar__hints">
          {reasons.map((reason) => <span key={reason.id} id={reason.id} className="ui-bulkbar__hint">{reason.text}</span>)}
        </span>
      ) : null}
    </div>
  );
}
