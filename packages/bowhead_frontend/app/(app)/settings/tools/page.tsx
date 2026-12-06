"use client";

// Team connections live on the Connections page's 团队连接 tab (/connections/team/); this stub only preserves old links
// and bookmarks.
import { useEffect } from "react";

import { TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  useEffect(() => router.replace(`${TEAM_CONNECTIONS_PATH}${window.location.search}${window.location.hash}`), [router]);
  return null;
}
