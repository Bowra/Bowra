"use client";

/**
 * Team settings › Run limits (`/team/settings/run-limits/`, IA P3 R1). The Team's Agent run limits and its execution
 * and storage limits govern every Turn (Lead, built-in and custom Agents), so they have a Team settings page of their
 * own instead of a tab on the built-in Agents page. Both forms are the existing ones: each loads and saves on its own
 * with an inline save bar (the page has two independent saves, so neither uses the shell's shared save bar slot).
 */

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { AgentRunLimitsSettings } from "@/components/settings/agent-run-limits";
import { ExecutionLimitsSettings } from "@/components/settings/execution-limits";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { SaveBarSlotContext } from "@/components/ui/save-bar";
import { getAgentRunLimits, type AgentRunLimits } from "@/lib/agent-run-limits-api";

export function RunLimitsSettings() {
  const t = useTranslations("settings.run_limits");
  // undefined while loading; null when the deployment does not serve run limits (the execution limits stay).
  const [runLimits, setRunLimits] = useState<AgentRunLimits | null | undefined>(undefined);
  const [runLimitsFailed, setRunLimitsFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getAgentRunLimits(controller.signal)
      .then((value) => { if (!controller.signal.aborted) setRunLimits(value); })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRunLimits(null);
          setRunLimitsFailed(true);
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <SaveBarSlotContext.Provider value={null}>
      <div className="runtime-limits-settings">
        {runLimits === undefined ? (
          <LoadingSkeleton variant="form" label={t("loading")} />
        ) : runLimits ? (
          <AgentRunLimitsSettings initial={runLimits} />
        ) : runLimitsFailed ? (
          <Notice tone="error">{t("load_failed")}</Notice>
        ) : null}
        <ExecutionLimitsSettings />
      </div>
    </SaveBarSlotContext.Provider>
  );
}
