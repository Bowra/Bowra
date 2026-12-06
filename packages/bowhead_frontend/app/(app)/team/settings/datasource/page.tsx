"use client";

// The team data source moved to the Connections page's 团队连接 tab, under 北极九章 (IA P2 C3); this stub keeps bookmarks
// and earlier links working, with their query (such as team setup's ?from=setup) and hash.
import { useEffect } from "react";

import { TEAM_CONNECTIONS_PATH, TEAM_DATA_SOURCE_FOCUS } from "@/lib/connections-paths";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set("focus", TEAM_DATA_SOURCE_FOCUS);
    router.replace(`${TEAM_CONNECTIONS_PATH}?${params.toString()}${window.location.hash}`);
  }, [router]);
  return null;
}
