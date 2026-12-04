"use client";

/**
 * file-management-v2 P1 — category badges (verbatim port of the design's CategoryBadge).
 *
 * Four categories: Upload / Deliverable / Export / Knowledge Base. Subtle differences within the same accent family
 * (fill vs outline + icon), without high-saturation colors.
 *
 * Knowledge membership is shown from the persisted file state, never classification.
 */
import clsx from "clsx";
import { useTranslations } from "next-intl";

import type { AssetClass } from "@/lib/files-taxonomy";
import {
  Library as LucideLibrary,
} from "lucide-react";
import { LucideGlyph } from "@/components/icon-refresh";
import { Button } from "@/components/ui/button";
import { PopoverSurface, usePopover } from "@/components/ui/popover";

function BookIcon({ size = 11 }: { size?: number }) {
  return (
    <LucideGlyph icon={LucideLibrary} size={size} aria-hidden />
  );
}


export function CategoryBadge({
  cls,
  onRemove,
}: {
  cls: AssetClass;
  onRemove?: () => void;
}) {
  const t = useTranslations("files_page");

  if (cls !== "kb") {
    return <span className={clsx("cbadge", cls)}>{t(`asset_class.${cls}`)}</span>;
  }
  return <KnowledgeBaseBadge onRemove={onRemove} />;
}

/**
 * The knowledge-base badge opens a short popover with what the badge means and, where allowed, the remove action.
 * It used to be a hover-only tooltip, so keyboard and touch users could not reach the remove action.
 */
function KnowledgeBaseBadge({ onRemove }: { onRemove?: () => void }) {
  const t = useTranslations("files_page");
  const popover = usePopover({ narrow: "popover" });
  return (
    // The badge sits inside a clickable file row; presses here, in the portalled popover too, must not open the row.
    <span className="cbadge-tip" onClick={(event) => event.stopPropagation()}>
      <button
        ref={popover.refs.setReference}
        type="button"
        className="cbadge kb"
        {...popover.getReferenceProps()}
      >
        <BookIcon />
        {t("asset_class.kb")}
      </button>
      <PopoverSurface popover={popover} title={t("asset_class.kb")} className="cbadge-popover">
        <p className="cbadge-popover__body">{t("kb.manual_tip")}</p>
        {onRemove ? (
          <Button
            size="sm"
            className="cbadge-popover__action"
            onClick={() => {
              popover.setOpen(false);
              onRemove();
            }}
          >
            {t("kb.remove")}
          </Button>
        ) : null}
      </PopoverSurface>
    </span>
  );
}
