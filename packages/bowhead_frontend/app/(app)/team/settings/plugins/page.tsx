"use client";

// Team Plugins moved to the Plugins page's 团队插件 tab (/capabilities/plugins/team/); this stub keeps bookmarks and
// earlier links working.
import { useEffect } from "react";

import { TEAM_PLUGINS_PATH } from "@/lib/plugins-paths";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  useEffect(() => router.replace(`${TEAM_PLUGINS_PATH}${window.location.search}${window.location.hash}`), [router]);
  return null;
}
