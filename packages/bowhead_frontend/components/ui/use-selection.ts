"use client";

/**
 * Row selection for bulk actions (controls audit, lists and cards §6): one model for tables and lists that offer a
 * `BulkActionBar`.
 *
 * - `pageIds` are the rows the viewer sees now (the current page, or every filtered row of a client-side list), in
 *   display order; the header checkbox state (`pageState`) and `togglePage` work on them.
 * - `scope: "page"` clears the selection whenever `pageIds` change (people pages); `"persistent"` keeps it across
 *   pages and filters (KB files, My Agents), so a filter that narrows to the failed rows keeps them selected.
 * - `resetOn` clears it when any listed value changes (a query, a scope); values compare with `Object.is`.
 * - `selectAllMatching` adds every id the caller fetches; a failure is kept in `selectAllState` for the bar to show.
 * - Rows `isSelectable` rejects are never added.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type SelectionPageState = "none" | "some" | "all";
export type SelectAllState = "idle" | "loading" | "error";

export interface UseSelectionOptions<K extends string> {
  /** Ids on the current page / view, in display order. */
  pageIds: readonly K[];
  /** Rows that cannot be selected (owner, self, removed). */
  isSelectable?: (id: K) => boolean;
  /** "page": clear when pageIds' page changes (people); "persistent": keep across pages (KB, files). */
  scope?: "page" | "persistent";
  /** Clear when any value changes (filters, scope, search). */
  resetOn?: readonly unknown[];
}

export interface Selection<K extends string> {
  selected: ReadonlySet<K>;
  count: number;
  isSelected(id: K): boolean;
  toggle(id: K): void;
  setMany(ids: readonly K[], on: boolean): void;
  replace(ids: readonly K[]): void;
  clear(): void;
  /** Header checkbox state for the current page. */
  pageState: SelectionPageState;
  togglePage(): void;
  /** Cross-page "Select all N": caller supplies the id fetch; failures are kept for the bar to show. */
  selectAllMatching(fetchIds: () => Promise<readonly K[]>): Promise<void>;
  selectAllState: SelectAllState;
  /** Drop ids that no longer exist after a refresh or a bulk removal. */
  prune(existing: Iterable<K>): void;
}

const EMPTY: ReadonlySet<never> = new Set<never>();

function sameValues(left: readonly unknown[] | undefined, right: readonly unknown[] | undefined): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => Object.is(value, right[index]));
}

export function useSelection<K extends string>({
  pageIds,
  isSelectable,
  scope = "persistent",
  resetOn,
}: UseSelectionOptions<K>): Selection<K> {
  const [selected, setSelected] = useState<ReadonlySet<K>>(EMPTY as ReadonlySet<K>);
  const [selectAllState, setSelectAllState] = useState<SelectAllState>("idle");
  // The latest predicate without re-creating every callback when the caller passes an inline function.
  const selectableRef = useRef(isSelectable);
  selectableRef.current = isSelectable;
  const allowed = useCallback((id: K) => selectableRef.current?.(id) ?? true, []);
  // Ignore a select-all answer that arrives after the selection was cleared or reset.
  const generationRef = useRef(0);

  const clear = useCallback(() => {
    generationRef.current += 1;
    setSelected((current) => (current.size ? (EMPTY as ReadonlySet<K>) : current));
    setSelectAllState("idle");
  }, []);

  const pageKey = pageIds.join("\u0000");
  const previousPageKey = useRef(pageKey);
  useEffect(() => {
    if (previousPageKey.current === pageKey) return;
    previousPageKey.current = pageKey;
    if (scope === "page") clear();
  }, [pageKey, scope, clear]);

  const previousReset = useRef(resetOn);
  useEffect(() => {
    if (sameValues(previousReset.current, resetOn)) return;
    previousReset.current = resetOn;
    clear();
  });

  const toggle = useCallback((id: K) => {
    setSelected((current) => {
      if (current.has(id)) {
        const next = new Set(current);
        next.delete(id);
        return next;
      }
      if (!allowed(id)) return current;
      return new Set(current).add(id);
    });
  }, [allowed]);

  const setMany = useCallback((ids: readonly K[], on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on && allowed(id)) next.add(id);
        else if (!on) next.delete(id);
      }
      return next.size === current.size && [...next].every((id) => current.has(id)) ? current : next;
    });
  }, [allowed]);

  const replace = useCallback((ids: readonly K[]) => {
    setSelected(new Set(ids.filter(allowed)));
  }, [allowed]);

  const selectablePage = useMemo(() => pageIds.filter((id) => allowed(id)), [pageIds, allowed]);
  const selectedOnPage = selectablePage.filter((id) => selected.has(id)).length;
  const pageState: SelectionPageState = selectedOnPage === 0
    ? "none"
    : selectedOnPage === selectablePage.length ? "all" : "some";

  const togglePage = useCallback(() => {
    setMany(selectablePage, pageState !== "all");
  }, [setMany, selectablePage, pageState]);

  const selectAllMatching = useCallback(async (fetchIds: () => Promise<readonly K[]>) => {
    const generation = generationRef.current;
    setSelectAllState("loading");
    try {
      const ids = await fetchIds();
      if (generationRef.current !== generation) return;
      setSelected((current) => {
        const next = new Set(current);
        for (const id of ids) if (allowed(id)) next.add(id);
        return next;
      });
      setSelectAllState("idle");
    } catch {
      if (generationRef.current === generation) setSelectAllState("error");
    }
  }, [allowed]);

  const prune = useCallback((existing: Iterable<K>) => {
    const keep = new Set(existing);
    setSelected((current) => {
      if ([...current].every((id) => keep.has(id))) return current;
      return new Set([...current].filter((id) => keep.has(id)));
    });
  }, []);

  const isSelected = useCallback((id: K) => selected.has(id), [selected]);

  return {
    selected,
    count: selected.size,
    isSelected,
    toggle,
    setMany,
    replace,
    clear,
    pageState,
    togglePage,
    selectAllMatching,
    selectAllState,
    prune,
  };
}
