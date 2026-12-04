"use client";

import { useTranslations } from "next-intl";

import { SettingsMembers } from "@/components/settings/members";
import { SpaceSettingsRoute } from "@/components/settings/space-settings-route";

export default function SpaceSettingsPage() {
  const t = useTranslations("settings.members");
  return <SpaceSettingsRoute active="members" title={t("title")}><SettingsMembers /></SpaceSettingsRoute>;
}
