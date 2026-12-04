"use client";

/**
 * kb-management M1 · control bar — dual-mode search, status/type/date filters
 * (menu multi-select), sort, clear. Drives server-side query params in the manager.
 *
 * Knowledge base polish (1.5.0): every filter button says what it selects ("Status: Failed, Done") and carries a
 * chevron. All four are the shared FilterMenuButton: status and type pick several values (with descriptions and a
 * clear action), date picks one, and sort has a field group and an order group; the sort button is neutral with a
 * sort icon and "Upload date · newest first". With two or more selected values (keyword, each status, each type,
 * date) a selected-filters row appears below the toolbar, each value removable on its own, "Clear all" last.
 */
import { useId, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ActiveFilterChips, type ActiveFilter } from "@/components/ui/active-filter-chips";
import { Dialog } from "@/components/ui/dialog";
import { FilterChip } from "@/components/ui/filter-chip";
import { FilterMenuButton, type FilterMenuOption } from "@/components/ui/filter-menu-button";
import { IconCheck, IconMag, IconSliders, IconSort } from "./kb-icons";

export type SortKey = "uploadedAt" | "name" | "sizeMB";
export type SortDir = "asc" | "desc";
export type StatusBucket = "processing" | "done" | "failed";

export const STATUS_BUCKETS: readonly StatusBucket[] = ["processing", "done", "failed"];
export const TYPE_GROUPS: readonly string[] = ["pdf", "doc", "sheet", "slide", "image"];
export const DATE_DAYS: readonly (number | null)[] = [null, 7, 30, 90];
type DateKey = "all" | "d7" | "d30" | "d90";
const dateKey = (days: number | null): DateKey => (days ? (`d${days}` as DateKey) : "all");
const SORT_KEYS: readonly SortKey[] = ["uploadedAt", "name", "sizeMB"];
/** Menu items with a second line (what the bucket contains); the others are single-line. */
const STATUS_DESC = new Set<StatusBucket>(["processing"]);
const TYPE_DESC = new Set(["doc", "sheet", "slide"]);

export interface KbFilesControlsProps {
  query: string;
  deep: boolean;
  fStatus: Set<StatusBucket>;
  fTypes: Set<string>;
  fDays: number | null;
  sortKey: SortKey;
  sortDir: SortDir;
  /** Narrow (≤ 640px): collapse filters into one Filter button (design 06). */
  narrow?: boolean;
  /** Deep-search summary to search-box right: N files found in the knowledge base. */
  deepSummary?: ReactNode;
  onQuery: (q: string) => void;
  /** Clear the keyword at once (selected-filters row); typing still debounces through onQuery. */
  onClearQuery?: () => void;
  onToggleDeep: () => void;
  onSubmitDeep: () => void;
  onToggleStatus: (v: StatusBucket) => void;
  onToggleType: (v: string) => void;
  onSetDays: (v: number | null) => void;
  /** Clear one group at once (menu "Clear status" / "Clear type"). */
  onClearStatus?: () => void;
  onClearType?: () => void;
  onSetSort: (key: SortKey, dir: SortDir) => void;
  onClear: () => void;
  /** Phone sheet "Clear all": clears only what the sheet shows (status, type, date); falls back to onClear. */
  onClearSheet?: () => void;
  /** Phone filter sheet footer: "Show N files" (null while unknown). */
  resultCount?: number | null;
}

type Translator = ReturnType<typeof useTranslations<"knowledge_base">>;

/** "Failed, Done" for up to two values, "Failed + 2 more" beyond (values in menu order). */
export function filterValueText(t: Translator, values: string[]): string {
  if (values.length <= 2) return values.join(t("filter.value_sep"));
  return t("filter.chip_many", { first: values[0], more: values.length - 1, n: values.length });
}

/** Focus a filter button; on phones those live in the sheet, so fall back to the "Filters" sheet trigger. */
function focusFilter(key: string) {
  (document.querySelector<HTMLElement>(`[data-testid="kb-filter-${key}"]`) ?? document.querySelector<HTMLElement>(".kb-filter-toggle"))?.focus();
}

/** The one value that differs between the selected set and the menu's new value (a menu toggles one at a time). */
function toggled<T extends string>(all: readonly T[], selected: Set<T>, next: readonly T[]): T | undefined {
  return all.find((v) => next.includes(v) !== selected.has(v));
}

/** Row in the phone filter sheet: a checkbox (multi) or radio (single) with an optional second line. */
function SheetRow({ label, desc, checked, multi, onToggle, testId }: { label: string; desc?: string; checked: boolean; multi: boolean; onToggle: () => void; testId?: string }) {
  const descId = useId();
  return (
    <button type="button" role={multi ? "checkbox" : "radio"} aria-checked={checked} aria-label={label} aria-describedby={desc ? descId : undefined} className="kb-sheet-row" data-testid={testId} onClick={onToggle}>
      <span className="ck" aria-hidden>{checked ? <IconCheck /> : null}</span>
      <span className="txt"><span className="nm">{label}</span>{desc && <span className="desc" id={descId}>{desc}</span>}</span>
    </button>
  );
}

function SheetGroup({ label, single, children }: { label: string; single?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className="kb-sheet-group" aria-labelledby={id}>
      <h3 className="kb-sheet-label" id={id}>{label}</h3>
      <div className="kb-sheet-list" role={single ? "radiogroup" : "group"} aria-labelledby={id}>{children}</div>
    </section>
  );
}

export function KbFilesControls(p: KbFilesControlsProps) {
  const t = useTranslations("knowledge_base");
  const tc = useTranslations("common");
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetTrigger = useRef<HTMLButtonElement | null>(null);
  // Counts what the phone sheet shows and clears (status, type, date); the keyword stays in the search field.
  const count = p.fStatus.size + p.fTypes.size + (p.fDays === null ? 0 : 1);
  const statusValues = STATUS_BUCKETS.filter((v) => p.fStatus.has(v));
  const typeValues = TYPE_GROUPS.filter((v) => p.fTypes.has(v));
  const statusOptions: FilterMenuOption<StatusBucket>[] = STATUS_BUCKETS.map((v) => ({
    value: v,
    label: t(`filter.status.${v}`),
    description: STATUS_DESC.has(v) ? t(`filter.status_desc.${v as "processing"}`) : undefined,
  }));
  const typeOptions: FilterMenuOption[] = TYPE_GROUPS.map((v) => ({
    value: v,
    label: t(`filter.type.${v}`),
    description: TYPE_DESC.has(v) ? t(`filter.type_desc.${v as "doc"}`) : undefined,
  }));
  const sortValue = t("filter.sort_chip", { field: t(`filter.sort.${p.sortKey}`), order: t(`filter.sort_short.${p.sortKey}.${p.sortDir}`) });

  const sortButton = (
    <FilterMenuButton
      groups={[
        {
          label: t("filter.sort_field"),
          value: p.sortKey,
          options: SORT_KEYS.map((v) => ({ value: v, label: t(`filter.sort.${v}`) })),
          onChange: (key) => p.onSetSort(key as SortKey, p.sortDir),
        },
        {
          label: t("filter.sort_order_label"),
          value: p.sortDir,
          options: (["desc", "asc"] as SortDir[]).map((v) => ({ value: v, label: t(`filter.sort_order.${p.sortKey}.${v}`) })),
          onChange: (dir) => p.onSetSort(p.sortKey, dir as SortDir),
        },
      ]}
      valueText={sortValue}
      format={(value) => t("filter.sort_button", { value })}
      menuLabel={t("filter.sort_field")}
      icon={<IconSort />}
      active={false}
      testId="kb-filter-sort"
    />
  );

  // Selected-filters row: every selected value is one token.
  const keyword = p.query.trim();
  const selected: ActiveFilter[] = [
    ...(keyword ? [{
      key: "keyword",
      label: t("filter.chip", { label: t("filter.keyword"), value: keyword }),
      onRemove: () => (p.onClearQuery ?? (() => p.onQuery("")))(),
      restoreFocus: () => document.querySelector<HTMLInputElement>(".kb-controls .kb-search input")?.focus(),
    }] : []),
    ...statusValues.map((v) => ({
      key: `status:${v}`,
      label: t("filter.chip", { label: t("filter.status_label"), value: t(`filter.status.${v}`) }),
      onRemove: () => p.onToggleStatus(v),
      restoreFocus: () => focusFilter("status"),
    })),
    ...typeValues.map((v) => ({
      key: `type:${v}`,
      label: t("filter.chip", { label: t("filter.type_label"), value: t(`filter.type.${v}`) }),
      onRemove: () => p.onToggleType(v),
      restoreFocus: () => focusFilter("type"),
    })),
    ...(p.fDays ? [{
      key: "date",
      label: t("filter.chip", { label: t("filter.date_label"), value: t("filter.last_days", { n: p.fDays }) }),
      onRemove: () => p.onSetDays(null),
      restoreFocus: () => focusFilter("date"),
    }] : []),
  ];

  return <div className="kb-controls-wrap">
    <div className="kb-controls" data-kb-refined>
      <div className="kb-controls-main">
        <div className={`kb-search ${p.deep ? "deep" : ""}`}>
          <span className="mag" aria-hidden><IconMag /></span>
          <input type="search" aria-label={t("files_view.search_label")} placeholder={p.deep ? t("filter.deep_placeholder") : t("search_placeholder")}
            value={p.query} onChange={(e) => p.onQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") p.onSubmitDeep(); }} />
        </div>
        <FilterChip className="kb-deep-toggle" icon={<IconSliders />} pressed={p.deep} onPressedChange={p.onToggleDeep}>
          {t("filter.deep_search")}
        </FilterChip>
        {p.deepSummary && <span className="kb-deep-count" data-testid="kb-deep-count">{p.deepSummary}</span>}
        {p.narrow && (
          <button type="button" ref={sheetTrigger} className={`kb-filterchip kb-filter-toggle${count > 0 ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
            {t("files_view.filters")}{count > 0 ? ` · ${count}` : ""}
          </button>
        )}
        {!p.narrow && <>
          <FilterMenuButton<StatusBucket>
            multiple
            value={statusValues}
            options={statusOptions}
            onChange={(next) => {
              const v = toggled(STATUS_BUCKETS, p.fStatus, next);
              if (v) p.onToggleStatus(v);
            }}
            valueText={filterValueText(t, statusValues.map((v) => t(`filter.status.${v}`)))}
            format={(value) => t("filter.chip", { label: t("filter.status_label"), value })}
            menuLabel={t("filter.status_label")}
            active={statusValues.length > 0}
            action={statusValues.length > 0 && p.onClearStatus ? { label: t("filter.clear_status"), onSelect: p.onClearStatus } : undefined}
            testId="kb-filter-status"
          />
          <FilterMenuButton
            multiple
            value={typeValues}
            options={typeOptions}
            onChange={(next) => {
              const v = toggled(TYPE_GROUPS, p.fTypes, next);
              if (v) p.onToggleType(v);
            }}
            valueText={filterValueText(t, typeValues.map((v) => t(`filter.type.${v}`)))}
            format={(value) => t("filter.chip", { label: t("filter.type_label"), value })}
            menuLabel={t("filter.type_label")}
            active={typeValues.length > 0}
            action={typeValues.length > 0 && p.onClearType ? { label: t("filter.clear_type"), onSelect: p.onClearType } : undefined}
            testId="kb-filter-type"
          />
          <FilterMenuButton<DateKey>
            value={dateKey(p.fDays)}
            options={DATE_DAYS.map((v) => ({ value: dateKey(v), label: t(`filter.date.${dateKey(v)}`) }))}
            onChange={(key) => p.onSetDays(DATE_DAYS.find((v) => dateKey(v) === key) ?? null)}
            format={(value) => t("filter.chip", { label: t("filter.date_label"), value })}
            menuLabel={t("filter.date_label")}
            active={p.fDays !== null}
            testId="kb-filter-date"
          />
        </>}
        {sortButton}
      </div>
    </div>
    <ActiveFilterChips filters={selected} onClearAll={p.onClear} label={t("filter.selected_label")} className="kb-selrow" />
    {p.narrow && sheetOpen && (
      // Phone: the filters open as a bottom sheet with Status / Type / Date groups; choices apply at once
      // (same as the desktop menus) and the primary button only closes the sheet with the current result count.
      <Dialog
        title={t("files_view.filters")}
        presentation="sheet"
        onClose={() => setSheetOpen(false)}
        returnFocusRef={sheetTrigger}
        footer={<div className="kb-sheet-foot">
          <button type="button" className="kb-btn kb-btn-secondary" onClick={p.onClearSheet ?? p.onClear}>{tc("clear_all_filters")}</button>
          <button type="button" className="kb-btn kb-btn-primary" data-testid="kb-filter-sheet-done" onClick={() => setSheetOpen(false)}>
            {p.resultCount == null ? t("filter.sheet_done") : t("filter.sheet_show", { n: p.resultCount })}
          </button>
        </div>}
      >
        <div className="kb-filter-sheet" data-testid="kb-filter-sheet">
          <SheetGroup label={t("filter.status_label")}>
            {STATUS_BUCKETS.map((v) => <SheetRow key={v} multi label={t(`filter.status.${v}`)} desc={STATUS_DESC.has(v) ? t(`filter.status_desc.${v as "processing"}`) : undefined} checked={p.fStatus.has(v)} onToggle={() => p.onToggleStatus(v)} />)}
          </SheetGroup>
          <SheetGroup label={t("filter.type_label")}>
            {TYPE_GROUPS.map((v) => <SheetRow key={v} multi label={t(`filter.type.${v}`)} desc={TYPE_DESC.has(v) ? t(`filter.type_desc.${v as "doc"}`) : undefined} checked={p.fTypes.has(v)} onToggle={() => p.onToggleType(v)} />)}
          </SheetGroup>
          <SheetGroup label={t("filter.date_label")} single>
            {DATE_DAYS.map((v) => <SheetRow key={String(v)} multi={false} label={t(`filter.date.${v ? `d${v}` : "all"}`)} checked={p.fDays === v} onToggle={() => p.onSetDays(v)} />)}
          </SheetGroup>
        </div>
      </Dialog>
    )}
  </div>;
}
