"use client";

/**
 * Credits badges on the shared Badge (controls standard 选择与状态 · 徽标): plan tier, user markers and attention
 * severity. Statuses use semantic tones; accent stays for the ULTRA plan, the one prominent identity here.
 */

import { useTranslations } from "next-intl";

import { Badge, type BadgeSize, type BadgeTone } from "@/components/ui/badge";
import type { CreditActivationAttentionItem } from "@/lib/admin-credits-api";

export function CreditTierBadge({ tier, size = "md" }: { tier: string; size?: BadgeSize }) {
  return (
    <Badge tone={tier === "ultra" ? "accent" : "neutral"} size={size}>
      {tier.toUpperCase()}
    </Badge>
  );
}

type Severity = CreditActivationAttentionItem["severity"];

const SEVERITY_TONE: Record<string, BadgeTone> = {
  critical: "danger",
  warning: "warning",
};

export function AttentionSeverityBadge({ severity, size = "sm" }: { severity: Severity; size?: BadgeSize }) {
  const t = useTranslations("admin.credits");
  const label = severity === "critical"
    ? t("attention_severity_critical")
    : severity === "warning"
    ? t("attention_severity_warning")
    : t("attention_severity_info");
  return (
    <Badge tone={SEVERITY_TONE[severity] ?? "neutral"} size={size}>
      {label}
    </Badge>
  );
}
