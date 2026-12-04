"use client";

/**
 * CsvDownloadButton lists installed credit export options.
 *
 * Each option is a plain `<a href download>` (cookie-bearing same-origin GET), not fetch streaming.
 * Core exports cover summaries and users. The list is the shared menu: arrow keys, typeahead, Esc and outside
 * clicks come from `useMenu`, and choosing a file closes the menu and returns focus to the trigger.
 */

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { MenuFloating, useMenu, useMenuItem } from "@/components/ui/menu";
import { additionalCreditExports } from "@/edition/credit-exports";
import { csvDownloadUrl } from "@/lib/admin-credits-api";

export function CsvDownloadButton() {
  const t = useTranslations("admin.credits");
  const [open, setOpen] = useState(false);
  const menu = useMenu({ open, onOpenChange: setOpen, placement: "bottom-end", offset: 4, sheetTitle: t("csv_download") });
  const items = [
    { href: csvDownloadUrl("summary"), label: t("csv_summary") },
    { href: csvDownloadUrl("users"), label: t("csv_users") },
    ...additionalCreditExports().map(({ href, labelKey }) => ({ href, label: t(labelKey) })),
  ];

  return (
    <>
      <Button ref={menu.refs.setReference} icon={Download} iconEnd={ChevronDown} {...menu.getReferenceProps()}>
        {t("csv_download")}
      </Button>
      <MenuFloating menu={menu}>
        <div ref={menu.refs.setFloating} {...menu.getFloatingProps({ className: "ui-row-menu", "aria-label": t("csv_download") })}>
          {items.map((item) => (
            <DownloadItem key={item.href} href={item.href} label={item.label} />
          ))}
        </div>
      </MenuFloating>
    </>
  );
}

function DownloadItem({ href, label }: { href: string; label: string }) {
  const itemProps = useMenuItem({ label });
  return (
    <a href={href} download className="ui-row-menu-item" {...itemProps}>
      <span>{label}</span>
    </a>
  );
}
