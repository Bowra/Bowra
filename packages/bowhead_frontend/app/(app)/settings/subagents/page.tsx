"use client";

// Agent Marketplace M1: legacy bookmarks of the team Agent list land on My Agents › 团队智能体. Custom-Agent share
// notifications link here too (gateway routes/shares.py), so members land on their own list. Every deployment runs the
// marketplace cutover at start, so there is no fallback to the former Team settings page (IA P3 decision 5).
import { useEffect } from "react";

import { agentManagementHref } from "@/lib/agent-navigation";
import { useAuthSession } from "@/lib/auth/auth-session-context";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  const session = useAuthSession();
  useEffect(() => {
    if (session.status !== "authenticated" || !session.me) return;
    const query = new URLSearchParams(window.location.search);
    if (query.get("agent_id")) {
      router.replace(`/agents/manage/configure/?${query}`);
      return;
    }
    const canGovernTeam = session.me.is_team_admin
      || session.me.team_role === "owner"
      || session.me.team_role === "team_admin";
    router.replace(canGovernTeam ? agentManagementHref("team") : "/agents/manage/");
  }, [router, session.me, session.status]);
  return null;
}
