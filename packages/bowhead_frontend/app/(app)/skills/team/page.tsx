"use client";

import { useTranslations } from "next-intl";

import { PersonalCapabilityPage } from "@/components/capabilities/personal-capability-page";
import { TeamSkillsContent } from "@/components/settings/team-skills-content";

/** The Skills page's 团队技能 tab (P1 S6). */
export default function TeamSkillsPage() {
  const t = useTranslations("skills_page");
  return (
    <PersonalCapabilityPage mobileTitle={t("title")}>
      <TeamSkillsContent />
    </PersonalCapabilityPage>
  );
}
