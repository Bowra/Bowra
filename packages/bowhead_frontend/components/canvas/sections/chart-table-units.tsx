import { useLocale, useTranslations } from "next-intl";
import type { TableColumnDisplay } from "@/lib/chart/table-display";

/** The sentence a column's unit note says, without its measure: columns with the same key say the same thing. */
function noteKey(column: TableColumnDisplay): string {
  return column.note === "conversion"
    ? `conversion\u0000${column.sourceUnit}\u0000${column.displayUnit}`
    : `source\u0000${column.sourceUnit}`;
}

/** Existing Table unit-note treatment, shared with inspection and static export.
 *
 *  Columns that say the same sentence share one note: a monthly table whose twelve months all convert 亿元 to 元
 *  used to repeat that sentence twelve times above the rows. When every numeric column shares it, the note drops
 *  the measure names; otherwise it names the measures of each group once. */
export function ChartTableUnits({ columns }: { columns: readonly TableColumnDisplay[] }) {
  const t = useTranslations("chart_table");
  const locale = useLocale();
  const noted = columns.filter((column) => column.note === "conversion" || column.note === "source");
  if (!noted.length) return null;
  const groups = new Map<string, TableColumnDisplay[]>();
  for (const column of noted) {
    const key = noteKey(column);
    groups.set(key, [...(groups.get(key) ?? []), column]);
  }
  const everyColumn = groups.size === 1 && noted.length > 1 && noted.length === columns.length;
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const notes = [...groups.values()].map((group) => {
    const first = group[0]!;
    const conversion = first.note === "conversion";
    if (everyColumn) {
      return conversion
        ? t("source_scale_all", { source: first.sourceUnit!, displayed: first.displayUnit! })
        : t("source_unit_all", { source: first.sourceUnit! });
    }
    const measure = list.format(group.map((column) => column.measure));
    return conversion
      ? t("source_scale", { measure, source: first.sourceUnit!, displayed: first.displayUnit! })
      : t("source_unit", { measure, source: first.sourceUnit! });
  });
  return <p className="v2-chart-table-unit-note text-xs text-muted-foreground" data-chart-unit-note>{notes.join(" · ")}</p>;
}
