"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useAppRouter } from "@/lib/use-app-router";
import { agentManagementReturnHref, agentManagementWorkbenchForPath, builtinAgentNameForPath } from "@/lib/agent-navigation";
import { useTranslations } from "next-intl";

import { CreateSubagentCard } from "@/components/canvas/sections/create-subagent-card";
import { useAuthSession } from "@/lib/auth/auth-session-context";
import { getAgentWorkingCopy } from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import { httpFailureKind, withHttpFailureReason } from "@/lib/user-facing-error";
import { getSubagentManager, type TeamSubagentOwnerManagerDetail } from "@/lib/team-subagents-api";
import { BuiltinAgentPage } from "@/components/settings/builtin-subagent-page";
import { AgentManagement } from "./agent-management";
import { AgentReleaseManager } from "./agent-release-manager";
import { AgentReleaseReview } from "./agent-release-review";
import { BuiltinAgentsDenied, canManageBuiltinAgents } from "./builtin-agents-list";
import { BackLink } from "@/components/ui/back-link";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";

type OwnerEditorState =
  | { kind: "loading" }
  | { kind: "revisioned" }
  | { kind: "legacy"; detail: TeamSubagentOwnerManagerDetail }
  | { kind: "unavailable" }
  /** The current user may not manage this Agent, or it does not exist (the API does not say which). */
  | { kind: "no_access" }
  | { kind: "error"; cause: unknown };

/**
 * The API answers 404 for a missing Agent and for one the user can't see, and 403 for one they see but can't
 * manage; retrying changes neither. A proxy's own 404 page is a failed read and keeps Retry.
 */
function ownerReadFailure(cause: unknown): OwnerEditorState {
  const status = cause && typeof cause === "object" ? (cause as { status?: unknown }).status : undefined;
  return (status === 403 || status === 404) && httpFailureKind(cause) === null
    ? { kind: "no_access" }
    : { kind: "error", cause };
}

function AgentOwnerManager({ agentId, returnHref }: { agentId: string; returnHref: string }) {
  const router = useAppRouter();
  const t = useTranslations("agents_marketplace");
  const session = useAuthSession();
  const hasSession = Boolean(session.me);
  const managementReady = Boolean(session.me?.capabilities?.subagent_management_v2);
  const [state, setState] = useState<OwnerEditorState>({ kind: "loading" });
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    if (!hasSession) return () => { cancelled = true; };
    void getSubagentManager(agentId).then(async (detail) => {
      if (detail.definition_mode === "legacy_mutable") {
        if (!cancelled) setState({ kind: "legacy", detail });
        return;
      }
      if (detail.definition_mode === "revisioned") {
        if (!cancelled) setState({ kind: managementReady ? "revisioned" : "unavailable" });
        return;
      }
      // Rolling deployments may still omit definition_mode from the Owner DTO.
      if (!managementReady) {
        if (!cancelled) setState({ kind: "legacy", detail });
        return;
      }
      try {
        await getAgentWorkingCopy(agentId);
        if (!cancelled) setState({ kind: managementReady ? "revisioned" : "unavailable" });
      } catch (cause) {
        if (!cancelled) setState(cause instanceof ApiError && cause.code === "agent_release_cutover_required"
          ? { kind: "legacy", detail } : ownerReadFailure(cause));
      }
    }).catch((cause: unknown) => {
      if (!cancelled) setState(ownerReadFailure(cause));
    });
    return () => { cancelled = true; };
  }, [agentId, hasSession, managementReady, retryKey]);

  if (state.kind === "revisioned") return <AgentReleaseManager agentId={agentId} returnHref={returnHref} />;
  if (state.kind === "loading") return <div className="am-page am-detail-page" aria-busy="true"><div className="am-detail-loading" /></div>;
  if (state.kind === "legacy" && state.detail.actions.edit) {
    return <div className="am-page am-release-page">
      <BackLink href={returnHref} label={t("back_to_manage")} />
      <p className="legacy-am-legacy-editor-intro">{t("legacy_editor_intro")}</p>
      <CreateSubagentCard key={agentId} editing={state.detail} onClose={() => router.push(returnHref)} />
    </div>;
  }
  if (state.kind === "no_access") {
    // One neutral sentence for both cases, so the page never confirms that a private Agent exists.
    return <div className="am-page am-release-page">
      <BackLink href={returnHref} label={t("back_to_manage")} />
      <Banner tone="error" actions={<>
        <ButtonLink size="sm" href={`/agents/detail/?${new URLSearchParams({ id: agentId })}`}>{t("release_workbench_open_detail")}</ButtonLink>
        <ButtonLink size="sm" variant="ghost" href={returnHref}>{t("release_workbench_back")}</ButtonLink>
      </>}>{t("release_workbench_no_access")}</Banner>
    </div>;
  }
  return <div className="am-page am-release-page">
    <BackLink href={returnHref} label={t("back_to_manage")} />
    {/* Only a failed read can succeed on retry; license, read-only and rollout states need an administrator. */}
    <Banner tone="error" actions={state.kind === "error" ? <Button size="sm" onClick={() => setRetryKey((value) => value + 1)}>{t("retry")}</Button> : undefined}>
      {state.kind === "legacy" ? t("legacy_editor_unavailable") : state.kind === "unavailable" ? t("release_management_unavailable") : withHttpFailureReason(t("release_load_failed"), state.cause, { read: true })}
    </Banner>
  </div>;
}

export function AgentManagementRoute() {
  const params = useSearchParams();
  const pathname = usePathname() ?? (typeof window === "undefined" ? "" : window.location.pathname);
  const router = useAppRouter();
  const session = useAuthSession();
  const t = useTranslations("agents_marketplace");
  const workbench = agentManagementWorkbenchForPath(pathname);

  useEffect(() => {
    if (pathname.replace(/\/+$/, "").endsWith("/agents/manage")) router.replace("/agents/manage/hired/");
  }, [pathname, router]);

  const builtinName = builtinAgentNameForPath(pathname);
  if (builtinName) {
    return canManageBuiltinAgents(session.me)
      ? <BuiltinAgentPage key={builtinName} name={builtinName} />
      : <div className="am-page am-release-page"><BuiltinAgentsDenied withHead /></div>;
  }
  if (!workbench) return <AgentManagement />;

  const search = params?.toString() ?? (typeof window === "undefined" ? "" : window.location.search);
  const query = new URLSearchParams(search);
  const agentId = query.get("agent_id")?.trim();
  const candidateId = query.get("release_candidate")?.trim();
  if (workbench === "review" && agentId && candidateId) {
    return <AgentReleaseReview key={`${agentId}:${candidateId}`} agentId={agentId} candidateId={candidateId} />;
  }
  if (workbench === "configure" && agentId) {
    return <AgentOwnerManager key={agentId} agentId={agentId} returnHref={agentManagementReturnHref(search)} />;
  }
  const review = workbench === "review";
  return (
    <div className="am-page am-release-page">
      <Banner tone="error" actions={
        <ButtonLink href={review ? "/agents/manage/governance/" : "/agents/manage/created/"}>
          {t(review ? "back_to_inbox" : "release_workbench_back")}
        </ButtonLink>
      }>
        {t(review ? "release_review_link_incomplete" : "release_workbench_link_incomplete")}
      </Banner>
    </div>
  );
}
