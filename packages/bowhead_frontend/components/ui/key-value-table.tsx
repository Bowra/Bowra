"use client";

/**
 * Key/value table (config-form tech design §5.3): name/value pairs such as custom HTTP headers and query, or a model's
 * advanced request fields.
 *
 * - Columns 名称 / 值 once (R1), one row per pair with its own 删除, and 添加一行 under the rows.
 * - An optional switch to edit the same pairs as JSON (the caller keeps both views in step).
 * - Values are text; what a value means (a plain string, or a JSON literal) and which rows are valid stay with the
 *   caller, which passes the row it found wrong (`invalidRows`) and the message (`error`).
 * - Inside a `Field`, the JSON textarea takes the Field label; row inputs carry their own ids and names.
 */

import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { Table } from "@/components/ui/table";

export interface KeyValueRow {
  key: string;
  value: string;
}

export interface KeyValueLabels {
  /** Column headers. */
  name: string;
  value: string;
  /** Accessible names of a row's inputs and its remove button (index from 1). */
  nameRow: (index: number) => string;
  valueRow: (index: number) => string;
  removeRow: (index: number) => string;
  remove: string;
  add: string;
  /** The view switch and its two options; only needed with `onViewChange`. */
  view?: string;
  fields?: string;
  json?: string;
  /** Accessible name of the JSON textarea when it is not inside a Field. */
  jsonInput?: string;
}

export type KeyValueView = "fields" | "json";

export function KeyValueTable({
  idPrefix,
  label,
  labels,
  rows,
  onRowsChange,
  view = "fields",
  onViewChange,
  json = "",
  onJsonChange,
  fieldsUnavailable = false,
  invalidRows = [],
  error,
  namePlaceholder,
  valuePlaceholder,
  disabled = false,
  jsonRows = 5,
}: {
  /** Prefix for the row input ids. */
  idPrefix: string;
  /** Accessible name of the table. */
  label: string;
  labels: KeyValueLabels;
  rows: KeyValueRow[];
  onRowsChange: (rows: KeyValueRow[]) => void;
  view?: KeyValueView;
  /** Shows the 逐行填写 / JSON switch. */
  onViewChange?: (view: KeyValueView) => void;
  json?: string;
  onJsonChange?: (json: string) => void;
  /** The JSON cannot be shown as rows (invalid, or not name/value pairs): the rows option is off until it is fixed. */
  fieldsUnavailable?: boolean;
  /** Indexes (from 0) of rows the caller found wrong; their inputs are marked invalid. */
  invalidRows?: number[];
  error?: string | null;
  namePlaceholder?: string;
  valuePlaceholder?: string;
  disabled?: boolean;
  jsonRows?: number;
}) {
  const setRow = (index: number, patch: Partial<KeyValueRow>) =>
    onRowsChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  return (
    <div className="ui-kv">
      {onViewChange ? (
        <SegmentedControl
          className="ui-kv__view"
          aria-label={labels.view ?? label}
          value={view}
          onValueChange={(next) => onViewChange(next as KeyValueView)}
        >
          <Segment value="fields" disabled={disabled || fieldsUnavailable}>
            {labels.fields}
          </Segment>
          <Segment value="json" disabled={disabled}>
            {labels.json}
          </Segment>
        </SegmentedControl>
      ) : null}
      {view === "json" ? (
        <Textarea
          mono
          rows={jsonRows}
          aria-label={labels.jsonInput}
          value={json}
          disabled={disabled}
          invalid={Boolean(error)}
          onValueChange={(next) => onJsonChange?.(next)}
        />
      ) : (
        <>
          {rows.length ? (
            <Table label={label} frame={false} className="ui-kv__table">
              <thead>
                <tr>
                  <th scope="col">{labels.name}</th>
                  <th scope="col">{labels.value}</th>
                  <th scope="col" className="ui-table-actions">
                    <span className="sr-only">{labels.remove}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    <td>
                      <Input
                        id={`${idPrefix}-name-${index}`}
                        name={`${idPrefix}-name-${index}`}
                        mono
                        aria-label={labels.nameRow(index + 1)}
                        placeholder={namePlaceholder}
                        value={row.key}
                        disabled={disabled}
                        invalid={invalidRows.includes(index)}
                        onValueChange={(key) => setRow(index, { key })}
                      />
                    </td>
                    <td>
                      <Input
                        id={`${idPrefix}-value-${index}`}
                        name={`${idPrefix}-value-${index}`}
                        mono
                        aria-label={labels.valueRow(index + 1)}
                        placeholder={valuePlaceholder}
                        value={row.value}
                        disabled={disabled}
                        invalid={invalidRows.includes(index)}
                        onValueChange={(value) => setRow(index, { value })}
                      />
                    </td>
                    <td className="ui-table-actions">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={labels.removeRow(index + 1)}
                        disabled={disabled}
                        onClick={() => onRowsChange(rows.filter((_, rowIndex) => rowIndex !== index))}
                      >
                        {labels.remove}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="ui-kv__add"
            disabled={disabled}
            onClick={() => onRowsChange([...rows, { key: "", value: "" }])}
          >
            <Plus size={13} aria-hidden="true" /> {labels.add}
          </Button>
        </>
      )}
      {error ? (
        <p className="ui-kv__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
