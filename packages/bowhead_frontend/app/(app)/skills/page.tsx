"use client";

import { PersonalCapabilityPage } from "@/components/capabilities/personal-capability-page";
import { SkillsSettingsContent } from "@/components/settings/skills-settings-content";
import { useTranslations } from "next-intl";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

function SkillsContent() {
  const query = useSearchParams();
  // The page follows `skill` itself (Back closes the drawer, filters stay); only an adopted suggestion's link, which
  // hands its draft over once on mount, starts it afresh.
  const feedback = query.get("feedback_prefill") === "1" ? `feedback:${query.get("skill") ?? ""}` : "list";
  return <SkillsSettingsContent key={feedback} />;
}

export default function SkillsPage() {
  const t = useTranslations("skills_page");
  return (
    <PersonalCapabilityPage mobileTitle={t("title")}>
      <Suspense><SkillsContent /></Suspense>
    </PersonalCapabilityPage>
  );
}
