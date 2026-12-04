"use client";

// Agent Marketplace M1: legacy bookmarks of the team Agent list land on My Agents › 团队智能体
// only while its short-lived rollout gate is active.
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
      router.replace(`/agents/manage/?${query}`);
      return;
    }
    if (!session.me.capabilities?.subagent_management_v2) {
      router.replace("/team/settings/subagents/");
      return;
    }
    const canGovernTeam = session.me.is_team_admin
      || session.me.team_role === "owner"
      || session.me.team_role === "team_admin";
    router.replace(canGovernTeam ? agentManagementHref("team") : "/agents/manage/");
  }, [router, session.me, session.status]);
  return null;
}
