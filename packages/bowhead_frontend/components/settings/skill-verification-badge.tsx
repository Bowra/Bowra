"use client";

import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { skillVerificationState } from "@/lib/skill-verification";

/** 已验证 or 检查未通过 when a check ran; nothing otherwise (PRD FR17). */
export function SkillVerificationBadge({ verdict }: { verdict: string | null | undefined }) {
  const t = useTranslations("skills_page");
  const state = skillVerificationState(verdict);
  if (state === "verified") return <Badge tone="positive" size="sm">{t("badge_verified")}</Badge>;
  if (state === "check_failed") return <Badge tone="danger" size="sm">{t("badge_check_failed")}</Badge>;
  return null;
}
