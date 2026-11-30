"use client";

/**
 * List editor (config-form tech design §5.3): rows that are edited in place, on the shared table look.
 *
 * - R1: column headers once, in the table head.
 * - R2: each row shows only what it has; callers pass cells, not empty placeholders.
 * - R3: rows with a `group` are listed under a group title with their count.
 * - R4: a row's settings open in an expand row under it, one row at a time (`openId`); the row's 编辑 button carries
 *   `aria-expanded` / `aria-controls`.
 * - R5: every row names itself (`name`), which also names its 编辑 button.
 *
 * Below 640px the head is kept for screen readers only and each row stacks.
 */

import clsx from "clsx";
import { Fragment, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";

export interface ListEditorColumn {
  key: string;
  header: ReactNode;
  /** Optional help next to the header (for example a `?` popover). */
  help?: ReactNode;
}

export interface ListEditorRow {
  id: string;
  /** What the row is called, for its 编辑 button (R5). */
  name: string;
  cells: Record<string, ReactNode>;
  /** A full-width line under the row that stays visible while the row is closed (for example a failure reason). */
  note?: ReactNode;
  /** Rows with a group are listed under that group's title (R3). */
  group?: string;
}

export function ListEditor({
  label,
  columns,
  rows,
  openId,
  onOpenChange,
  renderDetail,
  editLabel,
  closeLabel,
  groupTitle,
  toolbar,
  empty,
  className,
  idPrefix,
}: {
  /** Accessible name of the table. */
  label: string;
  columns: ListEditorColumn[];
  rows: ListEditorRow[];
  /** The open row, or null. */
  openId: string | null;
  onOpenChange: (id: string | null) => void;
  renderDetail: (id: string) => ReactNode;
  editLabel: string;
  closeLabel: string;
  /** Title of a group (R3); the count is appended. */
  groupTitle?: (group: string, count: number) => ReactNode;
  /** Count and actions above the rows (read the catalog, add a row). */
  toolbar?: ReactNode;
  /** Shown instead of the table when there are no rows. */
  empty?: ReactNode;
  className?: string;
  /** Prefix for the expand-row ids (`aria-controls`); defaults to the label. */
  idPrefix?: string;
}) {
  const prefix = (idPrefix ?? label).replace(/[^A-Za-z0-9_-]+/g, "-");
  const span = columns.length + 1;
  const groups: Array<{ group: string | undefined; rows: ListEditorRow[] }> = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.group === row.group) last.rows.push(row);
    else groups.push({ group: row.group, rows: [row] });
  }
  return (
    <div className={clsx("ui-list-editor", className)}>
      {toolbar ? <div className="ui-list-editor__toolbar">{toolbar}</div> : null}
      {rows.length === 0 ? (
        empty ? <div className="ui-list-editor__empty">{empty}</div> : null
      ) : (
        <Table label={label} frame={false}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col">
                  <span className="ui-list-editor__head">
                    {column.header}
                    {column.help}
                  </span>
                </th>
              ))}
              <th scope="col" className="ui-table-actions">
                <span className="sr-only">{editLabel}</span>
              </th>
            </tr>
          </thead>
          {groups.map(({ group, rows: groupRows }, groupIndex) => (
            <tbody key={`${group ?? ""}:${groupIndex}`}>
              {group !== undefined && groupTitle ? (
                <tr className="ui-list-editor__group">
                  <th scope="colgroup" colSpan={span}>
                    {groupTitle(group, groupRows.length)}
                  </th>
                </tr>
              ) : null}
              {groupRows.map((row) => {
                const open = openId === row.id;
                const detailId = `${prefix}-detail-${row.id}`;
                return (
                  <Fragment key={row.id}>
                    <TableRow className={clsx("ui-list-editor__row", open && "is-open")}>
                      {columns.map((column) => (
                        <td key={column.key} className={`ui-list-editor__cell ui-list-editor__cell--${column.key}`}>
                          {row.cells[column.key]}
                        </td>
                      ))}
                      <TableActionsCell>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-expanded={open}
                          aria-controls={open ? detailId : undefined}
                          aria-label={`${open ? closeLabel : editLabel} ${row.name}`}
                          onClick={() => onOpenChange(open ? null : row.id)}
                        >
                          {open ? closeLabel : editLabel}
                        </Button>
                      </TableActionsCell>
                    </TableRow>
                    {row.note ? (
                      <tr className="ui-list-editor__note">
                        <td colSpan={span}>{row.note}</td>
                      </tr>
                    ) : null}
                    {open ? (
                      <tr className="ui-list-editor__detail" id={detailId}>
                        <td colSpan={span}>{renderDetail(row.id)}</td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          ))}
        </Table>
      )}
    </div>
  );
}
