"use client";

/**
 * The former Team Plugins addresses — the Plugins page's 团队插件 tab (`/capabilities/plugins/team/`) and the older
 * `/team/settings/plugins/` and `/team/settings/capabilities/` — open the Plugins list's Team group
 * (`/capabilities/plugins/?source=team`), keeping their other query parameters and hash (plugins page S4, FR30).
 */
import { useEffect } from "react";

import { teamPluginsListHref } from "@/lib/plugins-paths";
import { useAppRouter } from "@/lib/use-app-router";

export function LegacyTeamPluginsRedirect() {
  const router = useAppRouter();
  useEffect(() => router.replace(teamPluginsListHref(window.location.search, window.location.hash)), [router]);
  return null;
}
