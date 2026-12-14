/**
 * Seeded Knowledge templates and extraction tables in the interface language.
 *
 * Every Space is seeded with built-in matrix templates and accounting extraction tables whose stored text is the
 * seed's own (Chinese) text. The server marks which elements of a seeded row still hold that text (`seed_copy`, see
 * bowhead_core/kb/seed_copy.py); those are worded from the `kb_seed` messages. Anything a user changed, and every
 * other row, shows its stored text. A field's stored name stays its record key: only the displayed label changes.
 */

import { useMemo } from "react";
import { useTranslations } from "next-intl";

import type { DocTypeSeedCopy, ExtractField, KbDocTypeDTO } from "@/lib/kb-knowledge-tables-api";

type SeededRow = Pick<KbDocTypeDTO, "name" | "description"> & { seed_copy?: DocTypeSeedCopy | null };
type SeededFieldRef = Pick<ExtractField, "name">;

/** The `kb_seed` translator (next-intl `useTranslations("kb_seed")` or a test stand-in). */
export interface SeedMessages {
  (key: string): string;
  has(key: string): boolean;
}

export interface SeedText {
  name(dt: SeededRow): string;
  description(dt: SeededRow): string;
  fieldLabel(dt: SeededRow, field: SeededFieldRef): string;
  fieldDescription(dt: SeededRow, field: SeededFieldRef & Pick<ExtractField, "description">): string;
  /**
   * The fields as shown, for applying a template: label as `name`, description and hint worded. The matrix created
   * from them is user data from then on, so it keeps this wording.
   */
  shownFields(dt: SeededRow & Pick<KbDocTypeDTO, "fields">): ExtractField[];
}

export function seedText(t: SeedMessages): SeedText {
  const worded = (path: string, stored: string) => (t.has(path) ? t(path) : stored);
  const base = (copy: DocTypeSeedCopy) => `${copy.group}.${copy.key}`;
  const seededField = (dt: SeededRow, field: SeededFieldRef) => {
    const copy = dt.seed_copy;
    const entry = copy?.fields?.[field.name];
    return copy && entry ? { path: `${base(copy)}.fields.${entry.key}`, entry } : null;
  };
  const text: SeedText = {
    name: (dt) => (dt.seed_copy ? worded(`${base(dt.seed_copy)}.name`, dt.name) : dt.name),
    description: (dt) =>
      dt.seed_copy?.description
        ? worded(`${base(dt.seed_copy)}.description`, dt.description ?? "")
        : (dt.description ?? ""),
    fieldLabel: (dt, field) => {
      const seeded = seededField(dt, field);
      return seeded ? worded(`${seeded.path}.label`, field.name) : field.name;
    },
    fieldDescription: (dt, field) => {
      const seeded = seededField(dt, field);
      return seeded?.entry.description
        ? worded(`${seeded.path}.description`, field.description ?? "")
        : (field.description ?? "");
    },
    shownFields: (dt) =>
      dt.fields.map((f) => {
        const seeded = seededField(dt, f);
        if (!seeded) return f;
        return {
          ...f,
          name: text.fieldLabel(dt, f),
          description: text.fieldDescription(dt, f),
          // A seeded template column's hint is its question, worded by the same message as its description.
          extraction_hint: seeded.entry.extraction_hint ? worded(`${seeded.path}.description`, f.extraction_hint) : f.extraction_hint,
        };
      }),
  };
  return text;
}

export function useSeedText(): SeedText {
  const t = useTranslations("kb_seed");
  return useMemo(() => seedText(t), [t]);
}
