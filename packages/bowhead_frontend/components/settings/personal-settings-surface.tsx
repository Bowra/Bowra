"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

import { SettingsShell, type Tab } from "@/components/settings/settings-shell";
import { SettingsAppearance } from "@/components/settings/appearance";
import { SettingsExport } from "@/components/settings/export";
import { SettingsProfile } from "@/components/settings/profile";
import { SettingsSecurity } from "@/components/settings/security";

const MemorySettingsContent = dynamic(
  () =>
    import("@/components/settings/memory-settings-content").then(
      (module) => module.MemorySettingsContent,
    ),
  { loading: SettingsTabLoading },
);

const PERSONAL_SETTINGS_TABS = new Set<Tab>([
  "profile",
  "security",
  "appearance",
  "memory",
  "export",
]);

export function PersonalSettingsSurface({
  activeTab = "profile",
}: {
  activeTab?: Tab;
}) {
  const tab = PERSONAL_SETTINGS_TABS.has(activeTab) ? activeTab : "profile";

  return (
    <SettingsShell
      active={tab}
      scope="personal"
      // The phone top bar shows the same words as the page H1, so its large title collapses on scroll.
      title={usePersonalSettingsTitle(tab)}
    >
      {renderPersonalSettingsTab(tab)}
    </SettingsShell>
  );
}

/** The H1 text of each tab, from the same message key its page head uses. */
function usePersonalSettingsTitle(tab: Tab): string {
  const profileT = useTranslations("settings.profile");
  const securityT = useTranslations("profile.security");
  const appearanceT = useTranslations("settings.appearance");
  const memoryT = useTranslations("memory_page.v2");
  const exportT = useTranslations("settings.export");
  if (tab === "appearance") return appearanceT("titleV3");
  if (tab === "memory") return memoryT("title");
  if (tab === "export") return exportT("title");
  if (tab === "security") return securityT("title");
  return profileT("title");
}

function renderPersonalSettingsTab(tab: Tab) {
  if (tab === "appearance") return <SettingsAppearance />;
  if (tab === "memory") return <MemorySettingsContent />;
  if (tab === "export") return <SettingsExport />;
  if (tab === "security") return <SettingsSecurity />;
  return <SettingsProfile />;
}

function SettingsTabLoading() {
  return <div className="settings-tab-loading" role="status" />;
}
