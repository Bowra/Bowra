"use client";

// Team Skills live in the Skills page's 团队技能 tab (/skills/team/); this stub only preserves old links/bookmarks.
import { useEffect } from "react";

import { TEAM_SKILLS_PATH } from "@/lib/skills-paths";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyRedirect() {
  const router = useAppRouter();
  useEffect(() => router.replace(`${TEAM_SKILLS_PATH}${window.location.search}${window.location.hash}`), [router]);
  return null;
}
