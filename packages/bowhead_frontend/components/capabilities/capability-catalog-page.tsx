"use client";

/**
 * The Tools page (`/capabilities/tools/`) and the Plugins page (`/capabilities/plugins/`): one route each. The Tools page
 * has the team-management link in its header; the Plugins page has route tabs instead, 全部插件 and, for owners and
 * team administrators, 团队插件 where team Plugins are managed. Design: docs/sprints/capabilities-center-2026-11-29/
 * tech-design.md (S1), docs/sprints/agent-resource-ia-2026-11-30/p1-tech-design.md §6.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { PageFrame, PageHeader } from "@/components/shell/page-frame";
import type { MeUser } from "@/lib/auth-api";
import { fetchBuiltinPlugins, fetchBuiltinTools, type BuiltinPluginsView, type BuiltinToolState } from "@/lib/builtin-resources-api";
import { fetchCapabilityDiscoveryCatalog, type CapabilityDiscoveryCatalog } from "@/lib/capability-catalog-api";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { CapabilityManagementLink } from "./capability-management-link";
import { CapabilityMeGate } from "./capability-me";
import { PluginsPageTabs } from "./plugins-page-tabs";
import { PluginsTable } from "./plugins-table";
import { ToolsTable } from "./tools-table";
import styles from "./capability-center.module.css";

export type CatalogType = "tools" | "plugins";

export function CapabilityCatalogPage({ type }: { type: CatalogType }) {
  const t = useTranslations("sidebar.centers");
  const title = t(type === "tools" ? "tools_catalog" : "capabilities_catalog");
  return (
    <PageFrame title={title}>
      <CapabilityMeGate>
        {(me) => (
          <section className={styles.content} aria-label={title} data-testid="capability-catalog">
            <PageHeader
              title={title}
              description={t(type === "tools" ? "catalog_description_tools" : "catalog_description_plugins")}
              secondary={type === "tools" ? <CapabilityManagementLink resource="tools" me={me} /> : undefined}
            />
            {type === "plugins" ? <PluginsPageTabs current="all" me={me} /> : null}
            <DiscoveryCatalog key={`${me.id}|${me.team_id}|${me.auth_session_generation ?? ""}|${type}`} me={me} type={type} />
          </section>
        )}
      </CapabilityMeGate>
    </PageFrame>
  );
}

function DiscoveryCatalog({ me, type }: { me: MeUser; type: CatalogType }) {
  const t = useTranslations("sidebar.centers");
  const [catalog, setCatalog] = useState<CapabilityDiscoveryCatalog | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  // Team/personal state of built-in Plugins and Tools; null when unavailable, in which case the Tools page
  // lists the built-in Tools read-only and the Plugins page explains the failure with a retry.
  const [plugins, setPlugins] = useState<BuiltinPluginsView | null>(null);
  const [stateTools, setStateTools] = useState<BuiltinToolState[] | null>(null);
  const [stateVersion, setStateVersion] = useState(0);
  // The `retry` round whose state has arrived. Only the state lists the general built-in Plugins,
  // so the Plugin catalog waits for it instead of showing a partial list first.
  const [stateRound, setStateRound] = useState(-1);
  const role = teamRoleForUser(me);
  const admin = role === "owner" || role === "team_admin";
  useEffect(() => {
    let cancelled = false;
    setCatalog(null);
    setError(false);
    void fetchCapabilityDiscoveryCatalog()
      .then((result) => {
        if (!cancelled) setCatalog(result);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchBuiltinPlugins().catch(() => null), fetchBuiltinTools().catch(() => null)]).then(([pluginView, toolStates]) => {
      if (cancelled) return;
      setPlugins(pluginView);
      setStateTools(toolStates);
      setStateRound(retry);
    });
    return () => {
      cancelled = true;
    };
  }, [retry, stateVersion]);
  const reloadState = () => setStateVersion((value) => value + 1);
  const failed = (
    <div role="alert">
      <p>{t("load_failed")}</p>
      <button className="ui-btn" onClick={() => setRetry((value) => value + 1)}>
        {t("retry")}
      </button>
    </div>
  );
  return (
    <section aria-label={t(type === "tools" ? "tools_catalog" : "capabilities_catalog")}>
      {error ? (
        failed
      ) : !catalog || stateRound !== retry ? (
        // Both catalogs wait for the Team state so the list does not change shape when it arrives.
        <p role="status">{t("loading")}</p>
      ) : type === "plugins" ? (
        plugins ? (
          <PluginsTable
            me={me}
            builtin={plugins.plugins}
            team={catalog.capabilities}
            admin={admin}
            onChanged={reloadState}
          />
        ) : (
          failed
        )
      ) : (
        <ToolsTable me={me} catalog={catalog} states={stateTools} plugins={plugins?.plugins ?? null} admin={admin} onChanged={reloadState} />
      )}
    </section>
  );
}
