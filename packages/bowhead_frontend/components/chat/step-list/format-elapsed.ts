import type { BandT } from "./RunGroups";

/**
 * "3 分 25 秒" / "18 秒": plain language, not `205.4s`.
 *
 * ⚠Use i18n, not Chinese string assembly here. The previous hardcoded "秒 / 分" rendered
 * `3 分 25 秒` in en-US, the site's sole user-visible copy bypassing next-intl.
 */
export function formatElapsed(ms: number, t: BandT): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return t("band_elapsed_sec", { count: total });
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s === 0 ? t("band_elapsed_min", { m }) : t("band_elapsed_min_sec", { m, s });
}
