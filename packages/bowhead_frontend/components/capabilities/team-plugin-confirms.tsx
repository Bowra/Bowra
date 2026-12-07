"use client";

/**
 * The confirmations before a Team Plugin is turned on, turned off or deleted (B7, FR26). The 团队插件 tab and the Plugin
 * detail page ask the same way: both directions name the Agents and scheduled tasks from the impact preview; delete
 * also says it cannot be undone.
 */
import type { useTranslations } from "next-intl";

import type { useConfirmDialog } from "@/components/ui/confirm-dialog";
import type { DisableImpact } from "@/lib/builtin-resources-api";
import { ImpactBody, countAgents } from "./impact-body";

type Confirm = ReturnType<typeof useConfirmDialog>["confirm"];
type Translate = ReturnType<typeof useTranslations>;

/** `r` is `sidebar.centers.resources`. */
export function confirmTeamPluginStatus(confirm: Confirm, r: Translate, name: string, enabling: boolean, impact: DisableImpact | null): Promise<boolean> {
  return enabling
    ? confirm({
        title: r("enable_title", { name }),
        description: <ImpactBody impact={impact} effect="enable" />,
        confirmLabel: r("enable"),
        tone: "primary",
      })
    : confirm({
        title: impact && countAgents(impact) > 0 ? r("disable_impact_title", { name, count: countAgents(impact) }) : r("disable_title", { name }),
        description: <ImpactBody impact={impact} />,
        confirmLabel: r("disable"),
        tone: "danger",
      });
}

/** `t` is `settings.team_capabilities`. */
export function confirmTeamPluginDelete(confirm: Confirm, t: Translate, name: string, impact: DisableImpact | null): Promise<boolean> {
  return confirm({
    title: t("delete_title", { name }),
    description: (
      <>
        <p>{t("delete_description")}</p>
        <ImpactBody impact={impact} effect="delete" />
      </>
    ),
    confirmLabel: t("delete"),
    tone: "danger",
  });
}
