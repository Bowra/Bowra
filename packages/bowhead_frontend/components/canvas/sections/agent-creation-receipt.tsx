"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Lock } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { AppLink } from "@/components/ui/button-link";
import { ChatCard, ChatCardHint } from "@/components/ui/card";
import { useAgentReleaseBarCapability } from "@/lib/use-agent-release-bar-capability";

/**
 * Created-Agent receipt (Canvas Objects Spec part 2 §6): a success ChatCard with the name, saved resources and visibility, a secondary “Manage agent” and the primary “Start using”. Creation is acknowledged even
 * when the saved configuration cannot be read back; the facts then give way to a retry.
 *
 * Creating releases v1 straight away, so the card says so and who can use it, then gives two next steps
 * (docs/design/agent-release-beginner-experience.md, Item 2). The status line shows even when the saved
 * configuration can't be read, because creation itself succeeded.
 */
export function AgentCreationReceipt({ name, visibility, created = true, summary, readFailed, onRetry, onManage, onOpenConfig, onUse, evaluateHref, whoHref }: {
  name: string;
  /** The audience the Agent was created with: `creator_only`, `team_wide`, or anything else for selected people. */
  visibility: string;
  /** False after editing an existing Agent: nothing was released, so no release line or first steps. */
  created?: boolean;
  summary: {
    /** "1 Plugin · 3 Tools", or null while the created Agent's resources are unknown. */
    resources: string | null;
    visibility: string;
  } | null;
  readFailed: boolean;
  onRetry: () => void;
  onManage: () => void;
  /**
   * Creating in the Configure form (IA P3 F4): the first action, 打开配置, opens the same form in edit mode on the
   * Agent's 配置 tab. It replaces 管理智能体, which opens the same page.
   */
  onOpenConfig?: () => void;
  onUse?: () => void;
  /** The Agent's Evaluate tab (an app route). */
  evaluateHref?: string;
  /** Configure › Who can use it (an app route). */
  whoHref?: string;
}) {
  const t = useTranslations("create_subagent");
  const usable = Boolean(summary && onUse);
  const privateAgent = visibility === "creator_only";
  // The release bar renames the Evaluate tab to Test cases; the receipt names the tab the Agent page shows.
  const casesTab = useAgentReleaseBarCapability();
  const released = t(privateAgent ? "canvas_receipt_released_private" : visibility === "team_wide" ? "canvas_receipt_released_team" : "canvas_receipt_released_custom");
  const link = (href: string | undefined) => function ReceiptLink(chunks: ReactNode) {
    return href ? <AppLink className="ui-card__inline-link" href={href}>{chunks}</AppLink> : <>{chunks}</>;
  };
  const rich = { b: (chunks: ReactNode) => <strong>{chunks}</strong>, evaluate: link(evaluateHref), who: link(whoHref) };
  return (
    <ChatCard
      intent="success"
      eyebrow={t("canvas_receipt_title")}
      title={name || t("canvas_created_agent")}
      data-testid="agent-creation-receipt"
      secondary={onOpenConfig ? [
        { label: t("open_config"), onSelect: onOpenConfig, variant: "secondary" as const },
        ...(readFailed ? [{ label: t("canvas_receipt_retry"), onSelect: onRetry, variant: "secondary" as const }] : []),
      ] : [
        ...(readFailed ? [{ label: t("canvas_receipt_retry"), onSelect: onRetry, variant: "secondary" as const }] : []),
        { label: t("manage_agent"), onSelect: onManage, variant: "secondary" as const },
      ]}
      primary={usable && onUse ? { label: t("canvas_start_use"), onSelect: onUse } : undefined}
    >
      {created ? <p className="ui-card__status-line">
        <Badge tone="positive">{privateAgent ? <Lock size={12} aria-hidden /> : null}{released}</Badge>
      </p> : null}
      {summary ? (
        <dl className="ui-card-facts">
          {summary.resources ? <>
            <dt>{t("receipt_resources_label")}</dt>
            <dd>{summary.resources}</dd>
          </> : null}
          <dt>{t("canvas_receipt_visibility")}</dt>
          <dd>{t(summary.visibility === "team_wide" ? "chip_vis_team" : summary.visibility === "creator_only" ? "chip_vis_me" : "canvas_receipt_custom_visibility")}</dd>
        </dl>
      ) : (
        <span role="status">
          <ChatCardHint pending={!readFailed}>{t(readFailed ? "canvas_receipt_unavailable" : "canvas_receipt_loading")}</ChatCardHint>
        </span>
      )}
      {created ? <ol className="ui-card__steps" aria-label={t("canvas_receipt_steps_label")}>
        {/* Name only the action this receipt renders: "Start using" exists only with direct use enabled. */}
        <li>{usable ? t.rich("canvas_receipt_step_try", rich) : t.rich("canvas_receipt_step_try_mention", { ...rich, name: name || t("canvas_created_agent") })}</li>
        <li>{t.rich(`${privateAgent ? "canvas_receipt_step_confidence_share" : "canvas_receipt_step_confidence"}${casesTab ? "_cases" : ""}`, rich)}</li>
      </ol> : null}
    </ChatCard>
  );
}
