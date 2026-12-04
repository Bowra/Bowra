"use client";

// Scheduled tasks moved to /scheduled/ (P1 tech design §4); this stub keeps bookmarks, sent emails and earlier links
// working, including `?bind=`.
import { useEffect } from "react";

import { SCHEDULED_TASKS_PATH } from "@/lib/scheduled-tasks-path";
import { useAppRouter } from "@/lib/use-app-router";

export default function LegacyScheduledRedirect() {
  const router = useAppRouter();
  useEffect(() => router.replace(`${SCHEDULED_TASKS_PATH}${window.location.search}${window.location.hash}`), [router]);
  return null;
}
