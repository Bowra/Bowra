"use client";

import { useTranslations } from "next-intl";

import { SpaceInstructions } from "@/components/settings/space-instructions";
import { SpaceSettingsRoute } from "@/components/settings/space-settings-route";

export default function SpaceSettingsPage() {
  const t = useTranslations("settings.space_instructions");
  return <SpaceSettingsRoute active="instructions" title={t("title")}><SpaceInstructions /></SpaceSettingsRoute>;
}
