"use client";

import { useTranslations } from "next-intl";

import { SpaceGeneral } from "@/components/settings/space-general";
import { SpaceSettingsRoute } from "@/components/settings/space-settings-route";

export default function SpaceSettingsPage() {
  const t = useTranslations("settings.space_general");
  return <SpaceSettingsRoute active="general" title={t("title")}><SpaceGeneral /></SpaceSettingsRoute>;
}
