"use client";

/**
 * The Tools page (`/capabilities/tools/`) and the Plugins page (`/capabilities/plugins/`): one route each. The Tools page
 * has the team-management link in its header, or 我的连接 for members with personal connections (Tools page S5). The Plugins page is one list for every role, managed on its rows; owners
 * and team administrators get 新建插件 in the header (plugins page S4). Design: docs/sprints/capabilities-center-2026-11-29/
 * tech-design.md (S1), docs/sprints/plugins-page-2026-12-05/s4-detailed-design.md.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";

import { PageFrame, PageFrameMobileActions, PageHeader, PageMobileAction } from "@/components/shell/page-frame";
import { ButtonLink } from "@/components/ui/button-link";
import type { MeUser } from "@/lib/auth-api";
import { fetchBuiltinPlugins, fetchBuiltinTools, type BuiltinPluginsView, type BuiltinToolState } from "@/lib/builtin-resources-api";
import { fetchCapabilityDiscoveryCatalog, type CapabilityDiscoveryCatalog } from "@/lib/capability-catalog-api";
import { MY_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { personalMcpApi, type PersonalMcpConnection } from "@/lib/personal-mcp-api";
import { pluginNewHref } from "@/lib/plugins-paths";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { canManageTeamPlugins } from "@/lib/team-plugin-access";
import { CapabilityManagementLink } from "./capability-management-link";
import { CapabilityMeGate } from "./capability-me";
import { canManageTeamConnections, hasPersonalConnections } from "./connections-page-tabs";
import { PluginsCatalog } from "./plugins-table";
import { ToolsTable } from "./tools-table";
import styles from "./capability-center.module.css";

export type CatalogType = "tools" | "plugins";

export function CapabilityCatalogPage({ type }: { type: CatalogType }) {
  const t = useTranslations("sidebar.centers");
  const pt = useTranslations("sidebar.centers.plugins_table");
  const title = t(type === "tools" ? "tools_catalog" : "capabilities_catalog");
  return (
    <PageFrame title={title}>
      <CapabilityMeGate>
        {(me) => {
          const key = `${me.id}|${me.team_id}|${me.auth_session_generation ?? ""}|${type}`;
          return (
            <section className={styles.content} aria-label={title} data-testid="capability-catalog">
              <PageHeader
                title={title}
                description={t(type === "tools" ? "catalog_description_tools" : "catalog_description_plugins")}
                secondary={type === "tools" ? <ToolsHeaderLink me={me} /> : undefined}
                primary={
                  type === "plugins" && canManageTeamPlugins(me) ? (
                    <ButtonLink href={pluginNewHref("list")} variant="primary">
                      {pt("new")}
                    </ButtonLink>
                  ) : undefined
                }
              />
              {type === "plugins" && canManageTeamPlugins(me) ? (
                // Below 768 the page head is hidden; the phone top bar carries 新建插件.
                <PageFrameMobileActions>
                  <PageMobileAction href={pluginNewHref("list")} label={pt("new")} icon={Plus} testId="plugins-new-mobile" />
                </PageFrameMobileActions>
              ) : null}
              {type === "plugins" ? <PluginsCatalog key={key} me={me} /> : <DiscoveryCatalog key={key} me={me} />}
            </section>
          );
        }}
      </CapabilityMeGate>
    </PageFrame>
  );
}

/** 管理团队连接 for owners and team administrators; 我的连接 for members the Connections page lists connections for. */
function ToolsHeaderLink({ me }: { me: MeUser }) {
  const t = useTranslations("sidebar.centers.tools_table");
  if (canManageTeamConnections(me)) return <CapabilityManagementLink resource="tools" me={me} />;
  return hasPersonalConnections(me) ? <ButtonLink href={MY_CONNECTIONS_PATH}>{t("my_connections_link")}</ButtonLink> : null;
}

/** The viewer's own connections: undefined while loading, null when the account has none to read, "failed" when unread. */
export type PersonalConnectionsRead = PersonalMcpConnection[] | null | "failed" | undefined;

/** The Tools page body: the discovery catalog, the built-in Tools' team state and the viewer's own connections. */
function DiscoveryCatalog({ me }: { me: MeUser }) {
  const t = useTranslations("sidebar.centers");
  const [catalog, setCatalog] = useState<CapabilityDiscoveryCatalog | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  // Team state of built-in Plugins and Tools; null when unavailable, in which case the Tools page lists the
  // built-in Tools read-only.
  const [plugins, setPlugins] = useState<BuiltinPluginsView | null>(null);
  const [stateTools, setStateTools] = useState<BuiltinToolState[] | null>(null);
  const [stateVersion, setStateVersion] = useState(0);
  // The `retry` round whose state has arrived. Only the state lists the general built-in Plugins,
  // so the catalogs wait for it instead of showing a partial list first.
  const [stateRound, setStateRound] = useState(-1);
  const role = teamRoleForUser(me);
  const admin = role === "owner" || role === "team_admin";
  // The viewer's own connections (S5): only the caller's are returned, so nobody else's Tools can appear.
  const personalEnabled = Boolean(me.capabilities?.personal_mcp);
  const [personal, setPersonal] = useState<PersonalConnectionsRead>(personalEnabled ? undefined : null);
  const [personalRetry, setPersonalRetry] = useState(0);
  useEffect(() => {
    if (!personalEnabled) return;
    let cancelled = false;
    void personalMcpApi<{ connections: PersonalMcpConnection[] }>("")
      .then((data) => {
        if (!cancelled) setPersonal(data.connections);
      })
      .catch(() => {
        if (!cancelled) setPersonal("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [personalEnabled, personalRetry]);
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
    <section aria-label={t("tools_catalog")}>
      {error ? (
        failed
      ) : !catalog || stateRound !== retry || personal === undefined ? (
        // The catalog waits for the Team state and the viewer's connections so the list does not change shape.
        <p role="status">{t("loading")}</p>
      ) : (
        <ToolsTable
          me={me}
          catalog={catalog}
          states={stateTools}
          plugins={plugins?.plugins ?? null}
          personal={personal}
          onRetryPersonal={() => setPersonalRetry((value) => value + 1)}
          admin={admin}
          onChanged={reloadState}
        />
      )}
    </section>
  );
}
