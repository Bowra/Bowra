"use client";

/**
 * 它能修改的设置 on the configuration Agent's page (plugins page S5, FR27; docs/sprints/plugins-page-2026-12-05/
 * s5-detailed-design.md §3.1): the settings assistant's Plugins, each with the Team switch that decides whether the
 * Agent may open that kind of settings form (`form_plugin_disabled`). A switch is the Plugin's own state, so it applies
 * at once after a confirmation and stays out of the page's save bar. The route admits owners and team administrators
 * only, and the team-state endpoint checks the same; there is no personal switch.
 */
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ImpactBody, countAgents } from "@/components/capabilities/impact-body";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Switch } from "@/components/ui/switch";
import { fetchBuiltinPlugins, fetchDisableImpact, setBuiltinPluginTeamState, type BuiltinPluginState } from "@/lib/builtin-resources-api";
import type { Locale } from "@/lib/locale";
import { toast } from "@/lib/use-toast";
import styles from "./builtin-subagent-page.module.css";

export function SettingsPluginsSection() {
  const tp = useTranslations("settings.subagents.builtin_page");
  const t = useTranslations("sidebar.centers");
  const r = useTranslations("sidebar.centers.resources");
  const common = useTranslations("common");
  const locale = useLocale() as Locale;
  const { confirm, dialog } = useConfirmDialog();
  const [plugins, setPlugins] = useState<BuiltinPluginState[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetchBuiltinPlugins()
      .then((view) => {
        if (!alive) return;
        if (view) setPlugins(view.plugins.filter((plugin) => plugin.family === "settings"));
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  const nameOf = (plugin: BuiltinPluginState) =>
    plugin.listing[locale]?.name ?? (t.has(`system_plugins.${plugin.name}.name`) ? t(`system_plugins.${plugin.name}.name`) : plugin.name);
  const descriptionOf = (plugin: BuiltinPluginState) =>
    plugin.listing[locale]?.description ?? (t.has(`system_plugins.${plugin.name}.description`) ? t(`system_plugins.${plugin.name}.description`) : "");

  /** Both directions ask first with who is affected; a failed impact read still allows confirming. */
  const toggle = async (plugin: BuiltinPluginState, enabled: boolean) => {
    if (busy) return;
    const name = nameOf(plugin);
    setBusy(plugin.name);
    const impact = await fetchDisableImpact("builtin_plugin", plugin.name).catch(() => null);
    setBusy(null);
    const ok = enabled
      ? await confirm({
          title: r("enable_title", { name }),
          description: (
            <>
              <p>{r("enable_settings_effect")}</p>
              <ImpactBody impact={impact} effect="enable" />
            </>
          ),
          confirmLabel: r("enable"),
          tone: "primary",
        })
      : await confirm({
          title: impact && countAgents(impact) > 0 ? r("disable_impact_title", { name, count: countAgents(impact) }) : r("disable_title", { name }),
          description: <ImpactBody impact={impact} />,
          confirmLabel: r("disable"),
          tone: "danger",
        });
    if (!ok) return;
    setBusy(plugin.name);
    try {
      await setBuiltinPluginTeamState(plugin.name, !enabled);
      setPlugins((current) => current?.map((item) => (item.name === plugin.name ? { ...item, team_disabled: !enabled } : item)) ?? current);
    } catch {
      toast({ kind: "error", text: r("save_failed") });
    } finally {
      setBusy(null);
    }
  };

  if (plugins !== null && plugins.length === 0 && !failed) return null;
  return (
    <section className="ui-group" aria-labelledby="bsa-page-settings-plugins" data-testid="settings-plugins-section">
      <div className="ui-group-head">
        <h2 id="bsa-page-settings-plugins" className="ui-group-title">
          {tp("section_settings_plugins")}
        </h2>
        <p className="ui-group-desc">{tp("settings_plugins_desc")}</p>
      </div>
      {failed ? (
        <Banner
          tone="warning"
          layout="inline"
          className={styles.blockNotice}
          actions={
            <Button size="sm" variant="secondary" onClick={() => setTick((value) => value + 1)}>
              {common("retry")}
            </Button>
          }
        >
          {tp("settings_plugins_failed")}
        </Banner>
      ) : null}
      {plugins === null ? (
        failed ? null : (
          <div className="ui-group-card">
            <LoadingSkeleton rows={3} />
          </div>
        )
      ) : (
        <div className="ui-group-card">
          <ul className={styles.rows} aria-label={tp("section_settings_plugins")}>
            {plugins.map((plugin) => {
              const name = nameOf(plugin);
              const description = descriptionOf(plugin);
              return (
                <li key={plugin.name} className={styles.row}>
                  <div className={styles.rowText}>
                    <span className={styles.rowTitle}>
                      {name}
                      {plugin.team_disabled ? (
                        <Badge tone="neutral" size="sm">
                          {r("team_disabled")}
                        </Badge>
                      ) : null}
                    </span>
                    {description ? <span className={styles.rowDescription}>{description}</span> : null}
                  </div>
                  <Switch
                    checked={!plugin.team_disabled}
                    busy={busy === plugin.name}
                    aria-label={r("team_switch", { name })}
                    onCheckedChange={(enabled) => void toggle(plugin, enabled)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {dialog}
    </section>
  );
}
