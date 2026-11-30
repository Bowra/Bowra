"use client";

/**
 * Selection cells for `Table` (components/ui/table.tsx) with `useSelection` and `BulkActionBar` (controls audit,
 * lists and cards §6): a native checkbox per row and a none / mixed / all header checkbox.
 *
 * The checkbox sits in a label that fills the cell, so the whole cell toggles it; the cell stops the click, so a
 * `TableRow` with `href` / `onOpen` never opens from it. The body cell is a `td`: `tbody th` draws a group rule.
 */

import { forwardRef, type MouseEvent } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import type { SelectionPageState } from "@/components/ui/use-selection";

function stop(event: MouseEvent<HTMLElement>) {
  event.stopPropagation();
}

export function TableSelectCell({
  checked,
  onChange,
  label,
  disabled = false,
  disabledReason,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** "选择 商品比价". */
  label: string;
  disabled?: boolean;
  disabledReason?: string;
}) {
  return (
    <td className="ui-table-select" data-row-select="" onClick={stop}>
      <label className="ui-table-select__hit" title={disabled ? disabledReason : undefined}>
        <Checkbox
          checked={checked}
          onCheckedChange={onChange}
          aria-label={disabled && disabledReason ? `${label} ${disabledReason}` : label}
          disabled={disabled}
        />
      </label>
    </td>
  );
}

export const TableSelectAllCell = forwardRef<HTMLInputElement, {
  state: SelectionPageState;
  onToggle: () => void;
  /** "选择筛选出的全部智能体". */
  label: string;
  disabled?: boolean;
}>(function TableSelectAllCell({ state, onToggle, label, disabled = false }, ref) {
  return (
    <th scope="col" className="ui-table-select" data-row-select="" onClick={stop}>
      <label className="ui-table-select__hit">
        <Checkbox
          ref={ref}
          checked={state === "all"}
          indeterminate={state === "some"}
          onCheckedChange={() => onToggle()}
          aria-label={label}
          disabled={disabled}
        />
      </label>
    </th>
  );
});
