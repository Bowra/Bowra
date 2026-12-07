"use client";

// Built-in Agents moved to My Agents › 内置智能体 (/agents/manage/builtin/, IA P3 B2); this stub keeps bookmarks and
// earlier links working. An old Owner deep link (?agent_id=) still opens that Agent in My Agents.
import { useEffect } from "react";

import { agentManagementHref } from "@/lib/agent-navigation";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  useEffect(() => {
    const { search, hash } = window.location;
    const target = new URLSearchParams(search).get("agent_id") ? "/agents/manage/configure/" : agentManagementHref("builtin");
    router.replace(`${target}${search}${hash}`);
  }, [router]);
  return null;
}
