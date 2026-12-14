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
 * - `TableGroupRow` heads a group of rows inside the group's own `tbody`: title, kind, count, note, actions, and
 *   optionally opens and closes.
 *
 * Phones (< 640) keep `ListRows`; callers switch with `useListRowsLayout()`.
 */

import clsx from "clsx";
import type { HTMLAttributes, MouseEvent, ReactNode, TableHTMLAttributes, TdHTMLAttributes } from "react";

import { DisclosureChevron } from "@/components/ui/disclosure";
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

/**
 * The head row of a group of rows: put it first in the group's own `tbody` (name the `tbody` with the title). One
 * header cell spans the table; it holds the title, then the kind, count and note in small text, then `actions` at
 * the end (全选, a group switch). With `onOpenChange` the title becomes a button with `aria-expanded`; the caller
 * leaves the group's rows out while it is closed. Clicks on `actions` never open or close the group. `cells` follow
 * the header cell for a group value that belongs in a column (a group switch under the switch column).
 */
export function TableGroupRow({
  colSpan,
  title,
  kind,
  count,
  note,
  actions,
  cells,
  open,
  onOpenChange,
  className,
}: {
  /** The number of columns the header cell spans: all of them, or those before `cells`. */
  colSpan: number;
  title: ReactNode;
  /** What kind of group this is, after the title ("团队连接"). */
  kind?: ReactNode;
  /** "已选 2/6". */
  count?: ReactNode;
  /** A short note after the count ("团队已关闭 4 个，不能新选"). */
  note?: ReactNode;
  actions?: ReactNode;
  /** `<td>` cells after the header cell, on the same band, for group values that line up with a column. */
  cells?: ReactNode;
  /** Whether the group is open; used with `onOpenChange`. */
  open?: boolean;
  /** Makes the group collapsible from its title. */
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  const details = [kind, count, note].filter((part) => part !== undefined && part !== null && part !== false && part !== "");
  return (
    <tr className={clsx("ui-table-group-row", className)}>
      <th scope="rowgroup" colSpan={colSpan}>
        <div className="ui-table-group-row__line">
          {onOpenChange ? (
            <button type="button" className="ui-table-group-row__toggle" aria-expanded={Boolean(open)} onClick={() => onOpenChange(!open)}>
              <DisclosureChevron open={Boolean(open)} />
              <span className="ui-table-group-row__title">{title}</span>
            </button>
          ) : (
            <span className="ui-table-group-row__title">{title}</span>
          )}
          {details.length ? (
            <span className="ui-table-group-row__meta">
              {details.map((part, index) => (
                <span key={index}>{part}</span>
              ))}
            </span>
          ) : null}
          {actions ? (
            <span className="ui-table-group-row__actions" onClick={(event) => event.stopPropagation()}>
              {actions}
            </span>
          ) : null}
        </div>
      </th>
      {cells}
    </tr>
  );
}
