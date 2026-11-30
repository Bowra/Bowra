"use client";

/**
 * Shared data table: `TableFrame` + `<table class="ui-table">`, the markup the `.ui-table` rules in
 * `styles/ui-refresh.css` style (one table look; see "Table" in `docs/design/component-design-spec/shared-components.md`).
 *
 * - Every rule the table draws (frame, header rule, row rules and, with `grid`, vertical rules) is
 *   `var(--hairline) solid var(--c-separator)`.
 * - `grid` adds vertical rules, only for tables whose cells are compared one by one.
 * - `fixed` lays columns out from `columns` (a `<colgroup>`), so tables stacked on one page line up.
 * - `TableRow` with `href` or `onOpen` opens from a plain click anywhere on the row; `TableActionsCell` and
 *   the row's own controls never open it.
 *
 * Phones (< 640) keep `ListRows`; callers switch with `useListRowsLayout()`.
 */

import clsx from "clsx";
import type { HTMLAttributes, MouseEvent, ReactNode, TableHTMLAttributes, TdHTMLAttributes } from "react";

import { TableFrame } from "@/components/ui/table-frame";
import { shouldHandleAppLinkClick } from "@/lib/navigation-click";
import { useAppRouter } from "@/lib/use-app-router";

/** A column width for `columns`: any CSS length (`"12rem"`, `"20%"`), or `null` for the column that takes the rest. */
export type TableColumnWidth = string | null;

export function Table({
  label,
  className,
  grid = false,
  fixed = false,
  columns,
  frame = true,
  frameClassName,
  children,
  ...rest
}: Omit<TableHTMLAttributes<HTMLTableElement>, "className" | "aria-label" | "children"> & {
  /** Accessible name of the table (`aria-label`); required like `ListRows`, usually the same text as its phone list. */
  label: string;
  className?: string;
  /** Vertical rules between columns. */
  grid?: boolean;
  /** `table-layout: fixed` at full width; widths come from `columns`. */
  fixed?: boolean;
  /** Column widths rendered as a `<colgroup>`. */
  columns?: readonly TableColumnWidth[];
  /**
   * Render the `TableFrame` around the table (default). Its `settings-table-frame` class gives the table a 680 px
   * minimum width (`app/globals.css`), so the frame scrolls instead of squeezing columns. Pass `false` when the
   * caller's own frame also holds the phone `ListRows`, so the frame stays in place when the layout switches.
   */
  frame?: boolean;
  frameClassName?: string;
  children: ReactNode;
}) {
  const table = (
    <table
      {...rest}
      className={clsx("ui-table", grid && "ui-table--grid", fixed && "ui-table--fixed", className)}
      aria-label={label}
    >
      {columns?.length ? (
        <colgroup>
          {columns.map((width, index) => (
            <col key={index} style={width ? { width } : undefined} />
          ))}
        </colgroup>
      ) : null}
      {children}
    </table>
  );
  return frame ? <TableFrame className={frameClassName}>{table}</TableFrame> : table;
}

/**
 * Controls whose own click must not also open the row: the name link (keyboard, screen reader and new-tab path),
 * checkboxes, buttons, inputs and menu items.
 */
const ROW_CONTROLS = "a[href], button, input, select, textarea, label, summary, [role='button'], [role='menuitem'], [role='checkbox'], [role='switch']";

/** Whether a click on the row should open it: plain primary click, no text selected, not on one of the row's controls. */
function opensRow(event: MouseEvent<HTMLTableRowElement>): boolean {
  if (!shouldHandleAppLinkClick(event)) return false;
  if (window.getSelection()?.toString()) return false;
  const target = event.target instanceof Element ? event.target : null;
  const control = target?.closest(ROW_CONTROLS);
  // A control around the whole table does not count; one inside the row (or portaled from it) does.
  if (control && !control.contains(event.currentTarget)) return false;
  return true;
}

type RowProps = Omit<HTMLAttributes<HTMLTableRowElement>, "onClick"> & {
  /** Highlights the row and sets `aria-selected`. */
  selected?: boolean;
  onClick?: (event: MouseEvent<HTMLTableRowElement>) => void;
  children: ReactNode;
};

function rowAttributes(selected: boolean | undefined, className: string | undefined, openable: boolean) {
  return {
    className: clsx(openable && "ui-table-row--openable", className) || undefined,
    "aria-selected": selected ? true : undefined,
  } as const;
}

/**
 * A table row. With `href` (in-app route, pushed through `useAppRouter`) or `onOpen`, a plain click anywhere on the
 * row opens it; modified and middle clicks, a drag that selected text, clicks on the row's own controls and clicks
 * inside `TableActionsCell` do not. The row click is a pointer shortcut: keep the name as a link (or a button) so
 * keyboards, screen readers and new tabs still reach the same place.
 */
export function TableRow({
  href,
  onOpen,
  ...props
}: RowProps & {
  href?: string;
  onOpen?: () => void;
}) {
  if (onOpen) return <OpenRow {...props} onOpen={onOpen} />;
  if (href) return <LinkRow {...props} href={href} />;
  const { selected, className, ...rest } = props;
  return <tr {...rest} {...rowAttributes(selected, className, false)} />;
}

function LinkRow({ href, ...props }: RowProps & { href: string }) {
  const router = useAppRouter();
  return <OpenRow {...props} onOpen={() => router.push(href)} />;
}

function OpenRow({ onOpen, selected, className, onClick, ...rest }: RowProps & { onOpen: () => void }) {
  return (
    <tr
      {...rest}
      {...rowAttributes(selected, className, true)}
      onClick={(event) => {
        onClick?.(event);
        if (opensRow(event)) onOpen();
      }}
    />
  );
}

/**
 * The row's action cell (⋯ menu, inline buttons). Its clicks stop here, so they never open the row; React events
 * bubble through portals, so this also covers the portaled menu.
 */
export function TableActionsCell({ className, onClick, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      {...rest}
      className={clsx("ui-table-actions", className)}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
    />
  );
}
