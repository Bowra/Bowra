"use client";

/**
 * The product's built-in Agents, managed in My Agents › 团队 › 内置智能体 (`/agents/manage/builtin/`, IA P3 B1). Reads
 * only the system manifest and this Team's overrides (`GET /api/v1/team-subagents/builtins`), never Agents from other
 * sources such as custom creation, sharing or hiring. Each card opens the Agent's own page,
 * `/agents/manage/builtin/<name>/`; with the Agent release bar off, cards keep the configuration dialog.
 */

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { BuiltinSubagentCards } from "@/components/settings/builtin-subagents-section";
import { PageHeader } from "@/components/shell/page-frame";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { EmptyState } from "@/components/ui/state-block";
import type { MeUser } from "@/lib/auth-api";
import { agentManagementHref } from "@/lib/agent-navigation";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { listBuiltinSubagents, type BuiltinSubagent } from "@/lib/team-subagents-api";

/**
 * Who configures built-in Agents: owners and team administrators with Agent authoring, the gate of the former Team
 * settings page. The override API checks the role again on every write.
 */
export function canManageBuiltinAgents(me: Pick<MeUser, "team_role" | "is_team_admin" | "capabilities"> | null | undefined): boolean {
  const role = teamRoleForUser(me);
  return (role === "owner" || role === "team_admin") && me?.capabilities?.subagent_creator === true;
}

/**
 * Answer to anyone else who opens the tab or an Agent's page directly; nothing is loaded for them. An Agent's page has
 * no My Agents head above it, so it draws the list's title (`withHead`).
 */
export function BuiltinAgentsDenied({ withHead = false }: { withHead?: boolean }) {
  const t = useTranslations("agents_marketplace");
  const settings = useTranslations("settings.subagents");
  const state = (
    <EmptyState
      kind="forbidden"
      title={t("builtin_denied_title")}
      body={t("builtin_denied_body")}
      primaryAction={{ label: t("builtin_denied_action"), href: agentManagementHref("hired") }}
      data-testid="builtin-agents-denied"
    />
  );
  return withHead ? <><PageHeader title={settings("tab_builtin")} />{state}</> : state;
}

export function BuiltinAgentsList() {
  const t = useTranslations("settings.subagents");
  const common = useTranslations("common");
  const [items, setItems] = useState<BuiltinSubagent[]>([]);
  const [manageable, setManageable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listBuiltinSubagents();
      setItems(result.items);
      setManageable(result.manageable);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="builtin-agents-settings" data-testid="builtin-agents-list">
      <p className="builtin-agents-subtitle">{t("subtitle")}</p>

      {error ? (
        <Notice tone="error">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void refresh()} disabled={loading}>
            {common("retry")}
          </Button>
        </Notice>
      ) : null}

      {loading ? (
        <LoadingSkeleton label={t("loading")} />
      ) : error ? null : (
        <>
          <div className="builtin-agents-section-head">
            <h2>{t("catalog_title")}</h2>
            <p>
              <span>{t("count", { count: items.length })}</span>
              <span>{t("enabled_count", { count: items.filter((item) => item.enabled).length })}</span>
              <span>{t("customized_count", { count: items.filter((item) => item.overridden_fields.length > 0).length })}</span>
            </p>
          </div>
          {items.length === 0 ? (
            // The catalog loaded with nothing in it; the tab shows it on arrival, so it is not announced.
            <EmptyState title={t("builtin_empty_title")} body={t("builtin_empty_body")} announce="off" />
          ) : (
            <BuiltinSubagentCards
              items={items}
              manageable={manageable}
              onItemChanged={(next) =>
                setItems((current) => current.map((item) => (item.name === next.name ? next : item)))}
              onItemRemoved={(name) =>
                setItems((current) => current.filter((item) => item.name !== name))}
            />
          )}
          <p className="builtin-agents-save-note">{t("live_save_notice")}</p>
        </>
      )}
    </div>
  );
}
