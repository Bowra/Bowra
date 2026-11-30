"use client";

import { useEffect, useId, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { FILE_CATEGORIES, fileCategoryLabel } from "@/lib/api";
import { MIME_FAMILIES } from "@/lib/files-taxonomy";
import { libraryRead, type LibraryView } from "@/lib/file-library";
import { useSpaceSelection } from "@/lib/use-space";

export const defaultFilters = {
  workspace_id: "",
  session_id: "",
  since: "",
  until: "",
  mime_family: "",
  category: "",
  in_kb: "",
  sort: "date",
};
export type LibraryFilters = typeof defaultFilters;
type FilterKey = keyof LibraryFilters;
export const filterKeys = Object.keys(defaultFilters) as FilterKey[];

export function useLibraryFilterLabels() {
  const t = useTranslations("file_library");
  const f = useTranslations("files_page");
  const { items: spaces } = useSpaceSelection();
  const labels = {
    workspace_id: t("space"),
    session_id: f("source_session"),
    since: t("since"),
    until: t("until"),
    mime_family: f("filter.type"),
    category: f("filter.biz"),
    in_kb: f("table.kb"),
    sort: f("filter.sort"),
  };
  const all = { value: "", label: f("filter.all") };
  const choices = {
    workspace_id: [all, ...spaces.map((s) => ({ value: s.id, label: s.name }))],
    mime_family: [
      all,
      ...MIME_FAMILIES.filter((x) => x !== "all").map((value) => ({
        value,
        label: f("family." + value),
      })),
    ],
    category: [
      all,
      ...FILE_CATEGORIES.map((value) => ({
        value,
        label: fileCategoryLabel(value),
      })),
    ],
    in_kb: [all, { value: "true", label: t("included") }, { value: "false", label: t("excluded") }],
    sort: [
      { value: "date", label: f("sort.created_desc") },
      { value: "size", label: f("sort.size_desc") },
    ],
  };
  function describe(key: FilterKey, value: string, sourceTitle: string) {
    const choice = key in choices ? choices[key as keyof typeof choices].find((x) => x.value === value)?.label : null;
    return t("filter_value", {
      label: labels[key],
      value: choice ?? (key === "session_id" && sourceTitle ? sourceTitle : value),
    });
  }
  return { labels, choices, describe };
}

type Source = { id: string; title: string };

export function LibraryFilterDialog({
  trigger,
  filters,
  sourceTitle,
  view,
  showSort,
  onClose,
  onApply,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  filters: LibraryFilters;
  sourceTitle: string;
  view: LibraryView;
  showSort: boolean;
  onClose: () => void;
  onApply: (filters: LibraryFilters, sourceTitle: string) => void;
}) {
  const t = useTranslations("file_library");
  const f = useTranslations("files_page");
  const common = useTranslations("common");
  const { labels, choices } = useLibraryFilterLabels();
  const prefix = useId();
  const [draft, setDraft] = useState(filters);
  const [sourceLabel, setSourceLabel] = useState(sourceTitle);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [loadSources, setLoadSources] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!loadSources) return;
    const ctrl = new AbortController();
    setFailed(false);
    libraryRead<Source[]>("/sources?view=" + view, ctrl.signal)
      .then((rows) => {
        if (!ctrl.signal.aborted) setSources(rows);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [view, attempt, loadSources]);
  const titles = new Map<string, number>();
  for (const source of sources ?? []) titles.set(source.title, (titles.get(source.title) ?? 0) + 1);
  const options = [
    { value: "", label: f("filter.all") },
    ...(sources ?? []).map((source) => ({
      value: source.id,
      label: titles.get(source.title) === 1 ? source.title : source.title + " (" + source.id + ")",
    })),
  ];
  const sourceValue = draft.session_id && !sourceLabel ? "query:" + draft.session_id : draft.session_id;
  if (sourceValue && !options.some((option) => option.value === sourceValue)) {
    options.push({ value: sourceValue, label: sourceLabel || draft.session_id });
  }
  const invalidRange = Boolean(draft.since && draft.until && draft.until < draft.since);
  function menu(key: keyof typeof choices) {
    return (
      <FilterMenuButton
        key={key}
        value={draft[key]}
        options={choices[key]}
        menuLabel={labels[key]}
        format={(value) => t("filter_value", { label: labels[key], value })}
        active={draft[key] !== defaultFilters[key]}
        onChange={(value) => setDraft((old) => ({ ...old, [key]: value }))}
      />
    );
  }
  return (
    <Dialog
      returnFocusRef={trigger}
      title={t("filters")}
      onClose={onClose}
      presentation="sheet"
      footer={
        <>
          <Button onClick={onClose}>{common("cancel")}</Button>
          <Button variant="primary" disabled={invalidRange} onClick={() => onApply(draft, sourceLabel)}>
            {t("apply_filters")}
          </Button>
        </>
      }
    >
      <div className="library-filter-fields">
        {menu("workspace_id")}
        <FilterMenuButton
          value={sourceValue}
          options={options}
          menuLabel={labels.session_id}
          format={(value) => t("filter_value", { label: labels.session_id, value })}
          search={{
            label: t("search_sources"),
            moreLabel: t("more_sources"),
            onOpen: () => setLoadSources(true),
            status: failed ? t("sources_error") : sources === null ? common("loading") : undefined,
            textOption: (query) => ({ value: "query:" + query, label: t("matching_sources", { query }) }),
          }}
          active={Boolean(sourceValue)}
          onChange={(value) => {
            const typed = value.startsWith("query:");
            setSourceLabel(value && !typed ? (options.find((option) => option.value === value)?.label ?? "") : "");
            setDraft((old) => ({ ...old, session_id: typed ? value.slice(6) : value }));
          }}
        />
        {failed && (
          <div role="status">
            {t("sources_error")}{" "}
            <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
              {f("state.retry")}
            </Button>
          </div>
        )}
        {(["since", "until"] as const).map((key) => (
          <Field
            key={key}
            id={prefix + key}
            label={labels[key]}
            error={key === "until" && invalidRange ? t("date_range_error") : undefined}
          >
            <input
              id={prefix + key}
              className="settings-input"
              type="date"
              value={draft[key]}
              aria-invalid={(key === "until" && invalidRange) || undefined}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </Field>
        ))}
        {menu("mime_family")}
        {menu("category")}
        {menu("in_kb")}
        {showSort && menu("sort")}
        <Button
          variant="ghost"
          onClick={() => {
            setDraft(defaultFilters);
            setSourceLabel("");
          }}
        >
          {t("clear")}
        </Button>
      </div>
    </Dialog>
  );
}
