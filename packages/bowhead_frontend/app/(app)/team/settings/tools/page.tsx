"use client";

// Team connections moved to the Connections page's 团队连接 tab (/connections/team/); this stub keeps bookmarks, sign-in
// returns issued before the move and earlier links working, with their query (?oauth=, ?google=, ?dependency=) and hash.
import { useEffect } from "react";

import { TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  useEffect(() => router.replace(`${TEAM_CONNECTIONS_PATH}${window.location.search}${window.location.hash}`), [router]);
  return null;
}
