"use client";

/**
 * The Team Plugin editor pages (plugins page S3, FR17, FR23, FR24): `/capabilities/plugins/new/` and
 * `/capabilities/plugins/edit/?id=`. Owners and team administrators only. The page checks access, reads the Plugin,
 * draws the head (back link, 团队已关闭 and the note that a save keeps it off) and hosts `PluginEditorForm`; saving opens
 * the detail page, 放弃 returns to where the editor was opened from.
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { PageFrame, PageHeader } from "@/components/shell/page-frame";
import { BackLink } from "@/components/ui/back-link";
import { Badge } from "@/components/ui/badge";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { EmptyState } from "@/components/ui/state-block";
import { ApiError } from "@/lib/api-client";
import type { MeUser } from "@/lib/auth-api";
import {
  PLUGINS_PATH,
  PLUGIN_EDITOR_LIST_PATH,
  parsePluginRef,
  pluginDetailHref,
  pluginEditorFrom,
} from "@/lib/plugins-paths";
import { canManageTeamPlugins } from "@/lib/team-plugin-access";
import { getTeamPlugin, type TeamPlugin } from "@/lib/team-plugins-api";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { CapabilityMeGate } from "./capability-me";
import { PluginEditorForm } from "./plugin-editor-form";
import styles from "./capability-center.module.css";

type Read = { state: "loading" } | { state: "ready"; plugin: TeamPlugin | null } | { state: "missing" } | { state: "failed"; error: unknown };

function notFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && !error.nonApiResponse;
}

export function PluginEditorPage({ mode, idRaw, fromRaw }: { mode: "new" | "edit"; idRaw: string | null; fromRaw: string | null }) {
  const t = useTranslations("sidebar.centers");
  return (
    <PageFrame title={t("capabilities_catalog")} width="table">
      <CapabilityMeGate>{(me) => <PluginEditor me={me} mode={mode} idRaw={idRaw} fromRaw={fromRaw} />}</CapabilityMeGate>
    </PageFrame>
  );
}

function PluginEditor({ me, mode, idRaw, fromRaw }: { me: MeUser; mode: "new" | "edit"; idRaw: string | null; fromRaw: string | null }) {
  const pe = useTranslations("sidebar.centers.plugin_editor");
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const r = useTranslations("sidebar.centers.resources");
  const t = useTranslations("sidebar.centers");
  const router = useAppRouter();
  const admin = canManageTeamPlugins(me);
  const ref = mode === "edit" ? parsePluginRef(idRaw) : null;
  const teamId = ref?.kind === "team" ? ref.id : null;
  const fromList = pluginEditorFrom(fromRaw) === "list";
  const title = mode === "new" ? pe("title_new") : pe("title_edit");
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<Read>(mode === "new" ? { state: "ready", plugin: null } : { state: "loading" });

  useEffect(() => {
    if (mode === "new" || !admin) return;
    if (!teamId) {
      setRead({ state: "missing" });
      return;
    }
    let cancelled = false;
    setRead({ state: "loading" });
    getTeamPlugin(teamId).then(
      (plugin) => {
        if (!cancelled) setRead({ state: "ready", plugin });
      },
      (error: unknown) => {
        if (!cancelled) setRead(notFound(error) ? { state: "missing" } : { state: "failed", error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mode, admin, teamId, attempt]);

  const plugin = read.state === "ready" ? read.plugin : null;
  // Back and 放弃 go where the editor was opened from: the list, or the Plugin's detail page for an edit.
  const backToDetail = mode === "edit" && !fromList && teamId !== null;
  const backHref = backToDetail ? pluginDetailHref(teamId) : PLUGIN_EDITOR_LIST_PATH;
  const backLabel = backToDetail && plugin ? plugin.name : t("capabilities_catalog");
  const crumb = <BackLink href={backHref} label={backLabel} />;

  const onSaved = useCallback(
    (saved: TeamPlugin) => {
      toast({ kind: "success", text: pe("saved") });
      // A new Plugin opens its page in place of the editor; an edit returns to the page it came from.
      if (mode === "new") router.replace(pluginDetailHref(saved.id));
      else router.push(pluginDetailHref(saved.id));
    },
    [mode, pe, router],
  );
  const onDiscard = useCallback(() => router.push(backHref), [router, backHref]);
  const onReload = useCallback(async () => (teamId ? getTeamPlugin(teamId) : null), [teamId]);

  if (!admin) {
    return (
      <section className={styles.content} aria-label={title}>
        <PageHeader title={title} crumb={<BackLink href={PLUGINS_PATH} label={t("capabilities_catalog")} />} phone="keep" />
        <EmptyState
          kind="forbidden"
          title={pe("denied_title")}
          body={pe("denied_body")}
          primaryAction={{ label: pe("denied_action"), href: PLUGINS_PATH }}
          data-testid="plugin-editor-denied"
        />
      </section>
    );
  }
  if (mode === "edit" && ref?.kind === "builtin") {
    return (
      <section className={styles.content} aria-label={title}>
        <PageHeader title={title} crumb={<BackLink href={PLUGINS_PATH} label={t("capabilities_catalog")} />} phone="keep" />
        <EmptyState
          kind="empty"
          layout="page"
          announce="off"
          title={pe("builtin_title")}
          body={pe("builtin_body")}
          primaryAction={{ label: pe("builtin_action"), href: pluginDetailHref(idRaw?.trim() ?? "") }}
          data-testid="plugin-editor-builtin"
        />
      </section>
    );
  }
  if (read.state === "missing") {
    return (
      <section className={styles.content} aria-label={title}>
        <PageHeader title={title} crumb={<BackLink href={PLUGINS_PATH} label={t("capabilities_catalog")} />} phone="keep" />
        <EmptyState
          kind="empty"
          layout="page"
          announce="off"
          title={pd("not_found_title")}
          body={pd("not_found_body")}
          primaryAction={{ label: pd("not_found_action"), href: PLUGINS_PATH }}
          data-testid="plugin-editor-missing"
        />
      </section>
    );
  }
  if (read.state === "failed") {
    return (
      <section className={styles.content} aria-label={title}>
        <PageHeader title={title} crumb={crumb} phone="keep" />
        <EmptyState
          kind="error"
          layout="page"
          title={pd("load_failed_title")}
          body={pd(read.error instanceof ApiError ? "load_failed_body" : "load_failed_offline")}
          primaryAction={{ label: t("retry"), onClick: () => setAttempt((value) => value + 1) }}
          aside={<ErrorDiagnosticsInline error={read.error} surface="settings" />}
          data-testid="plugin-editor-failed"
        />
      </section>
    );
  }
  if (read.state === "loading") {
    return (
      <section className={styles.content} aria-label={title}>
        <PageHeader title={title} crumb={crumb} phone="keep" />
        <LoadingSkeleton rows={6} label={pe("loading")} />
      </section>
    );
  }

  const disabled = plugin?.status === "disabled";
  return (
    <section className={styles.content} aria-label={title} data-testid="plugin-editor-page">
      <PageHeader
        title={title}
        crumb={crumb}
        phone="keep"
        meta={
          disabled ? (
            <Badge tone="neutral" size="sm">
              {r("team_disabled")}
            </Badge>
          ) : undefined
        }
      />
      {disabled ? (
        <Notice tone="muted" announce="off" className={styles.editorNote}>
          {pe("disabled_note")}
        </Notice>
      ) : null}
      <PluginEditorForm key={plugin?.id ?? "new"} plugin={plugin} onSaved={onSaved} onDiscard={onDiscard} onReload={onReload} />
    </section>
  );
}
