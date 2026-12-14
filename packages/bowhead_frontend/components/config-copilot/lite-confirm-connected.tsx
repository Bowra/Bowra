"use client";

/** Lite-confirm wiring (batch 0.5 R7 → batch 1-a server state, tech-design-batch1 §8).
 *
 * Handles proposal-store subscription and transient baseline-conflict feedback,
 * row localization (settings.config_copilot_lite.field/value, unmapped falls back to original text), mount-time
 * server-terminal hydration, and apply/undo/ignore POST forwarding. busy/fail are transient component states.
 */

import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { ChatCard } from "@/components/ui/card";
import { MembershipBatchReview, membershipBatchPreview } from "./membership-batch-review";
import { LiteConfirm, type LiteConfirmState } from "@/components/config-copilot/lite-confirm";
import { WorkspaceSettingsSuggestion } from "@/components/canvas/workspace-settings-suggestion";
import { SpaceInstructionsDiff } from "@/components/settings/space-instructions";
import { useWorkspaceSettingsCanvasBridge } from "@/components/canvas/workspace-settings-canvas-context";
import { ApiError } from "@/lib/api-client";
import { configurationValueText } from "@/lib/configuration-values";
import { useAppRouter } from "@/lib/use-app-router";
import { teamSettingsPath } from "@/lib/team-settings-paths";
import { configurationCanvasOpen } from "@/lib/configuration-canvas-events";
import {
  getLiteProposal,
  getMembershipResult,
  refreshLiteState,
  getLiteServerState,
  hydrateLiteState,
  ignoreLiteProposal,
  isLiteBaselineConflict,
  isLiteFormUnavailable,
  isLiteWorkspaceArchived,
  liteVersion,
  performLiteAction,
  subscribeLite,
} from "@/lib/config-copilot-lite";

function spaceReviewIssues(note: string): { space: string; code: string }[] {
  try {
    const issues = JSON.parse(note);
    return Array.isArray(issues) ? issues : [];
  } catch {
    return [];
  }
}

export function LiteConfirmConnected({ proposalId }: { proposalId: string }) {
  const t = useTranslations("settings.config_copilot_lite");
  const tSpaces = useTranslations("settings.workspaces");
  const format = useFormatter();
  const router = useAppRouter();
  const bridge = useWorkspaceSettingsCanvasBridge();
  useSyncExternalStore(bridge?.subscribe ?? (() => () => {}), bridge?.getSnapshot ?? (() => 0), () => 0);
  useSyncExternalStore(subscribeLite, liteVersion, liteVersion);
  const proposal = getLiteProposal(proposalId);
  // A card the Configuration Agent already saved renders as saved until its authoritative receipt loads.
  const serverState = getLiteServerState(proposalId) ?? (proposal?.status === "applied" ? "applied" : null);
  const batchNote = proposal?.form_id === "team_membership" ? proposal.notes.membership_review : undefined;
  const archiveNote = proposal?.form_id === "team_membership" ? proposal.notes.space_archive_review : undefined;
  const deletingSpace = proposal?.notes.space_delete_review === "true";
  const result = getMembershipResult(proposalId);
  const deletionQueued = deletingSpace && result?.rows.some((row) =>
    ["space_deletion_queued", "space_deletion_running", "space_deletion_retrying", "space_deletion_needs_admin"].includes(row.status)
  );
  const creationNote = proposal?.form_id === "team_membership" ? proposal.notes.space_create_review : undefined;
  const spaceAddNote = proposal?.form_id === "team_membership" ? proposal.notes.space_member_add_review : undefined;
  const [busy, setBusy] = useState(false);
  const [failedOp, setFailedOp] = useState<"apply" | "undo" | null>(null);
  const [baselineConflict, setBaselineConflict] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [archived, setArchived] = useState(false);

  useEffect(() => {
    // Terminal hydration (library handles memory-cache hits/in-flight deduplication; network errors leave propose retryable).
    void hydrateLiteState(proposalId);
  }, [proposalId]);

  useEffect(() => {
    if (!deletionQueued && ((!batchNote && !archiveNote && !creationNote && !spaceAddNote) || serverState !== "applying")) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (!spaceAddNote && !deletionQueued && ++ticks >= 60) window.clearInterval(timer);
      void refreshLiteState(proposalId);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [archiveNote, batchNote, creationNote, deletionQueued, proposalId, serverState, spaceAddNote]);

  const run = useCallback(
    (op: "apply" | "undo") => {
      const current = getLiteProposal(proposalId);
      if (!current) return;
      setBusy(true);
      setFailedOp(null);
      setBaselineConflict(false);
      setForbidden(false);
      setUnavailable(false);
      setArchived(false);
      void performLiteAction(current, op)
        .catch((error: unknown) => {
          setFailedOp(op);
          setBaselineConflict(isLiteBaselineConflict(error));
          setForbidden(error instanceof ApiError && error.status === 403);
          setUnavailable(isLiteFormUnavailable(error));
          setArchived(isLiteWorkspaceArchived(error));
        })
        .finally(() => setBusy(false));
    },
    [proposalId],
  );

  if (!proposal) return null;
  if (proposal.settings_target || (["workspace_i18n", "workspace_metadata"].includes(proposal.form_id)
    && (bridge?.isToolTurn(proposal.turn_id) || configurationCanvasOpen(proposal.turn_id))))
    return <WorkspaceSettingsSuggestion proposal={proposal} />;

  if (proposal.form_id === "team_membership") {
    const review = membershipBatchPreview(batchNote);
    const batchPreview = review ?? membershipBatchPreview(spaceAddNote);
    const batchDetails = batchPreview && <MembershipBatchReview review={batchPreview} rows={proposal.rows} result={result} />;
    const creatingSpace = !review && (creationNote !== undefined || proposal.rows.some((row) => row.field === "membership_space_create"));
    const archivingSpaces = archiveNote !== undefined;
    const creationDetails = creationNote !== undefined && (
      <div className="ui-card-stack">
        {proposal.rows.length > 0 && (
          <>
            <p className="ui-card__text">{t("membership.space_create_effect", { count: proposal.rows.length })}</p>
            <ul className="ui-card-stack">
              {proposal.rows.map((row) => <li key={row.label}>{row.label}</li>)}
            </ul>
          </>
        )}
        {spaceReviewIssues(creationNote).map(({ space, code }) => (
          <p className="ui-card__text" key={space}><strong>{space}</strong> · {t(`membership.${code}`)}</p>
        ))}
      </div>
    );
    const archiveDetails = archivingSpaces && (
      <div className="ui-card-stack">
        {proposal.rows.length > 0 && (
          <>
            <p className="ui-card__text">{t("membership.space_archive_effect", { count: proposal.rows.length })}</p>
            <ul className="ui-card-stack">
              {proposal.rows.map(({ label }, index) => (
                <li key={index}>{/(勿删|不要删除|do not delete)/i.test(label ?? "") ? <strong>{label}</strong> : label}</li>
              ))}
            </ul>
          </>
        )}
        {spaceReviewIssues(archiveNote).map(({ space, code }) => (
          <p className="ui-card__text" key={space}>
            <strong>{space}</strong> · {t(t.has(`membership.${code}`) ? `membership.${code}` : "membership.space_archive_unknown")}
          </p>
        ))}
      </div>
    );
    if (serverState === "applied" && result) {
      const hasProblems = result.rows.some((row) => row.code || row.email_sent === false);
      return (
        <ChatCard intent={hasProblems || deletionQueued ? "info" : "success"}
          title={t(deletingSpace ? "membership.space_delete_result" : archivingSpaces ? "membership.space_archive_result" : creatingSpace ? "membership.space_creation_result" : "membership.results")}>
          {batchDetails ?? <ul className="ui-card-stack">
            {result.rows.map((row, index) => {
              const code = archivingSpaces && row.code === "insufficient_role" ? "space_archive_forbidden" :
                row.code === "workspace_archived" ? "space_archived" : row.code;
              const outcome = code === "membership_write_unknown" ? (archivingSpaces ? "space_archive_unknown" : "unknown") : code ?? (row.email_sent === false ? "invitation_not_sent" : row.status);
              return (
                <li key={index}>
                  <strong>{row.label}</strong>{" "}
                  {deletingSpace && row.retry_code && row.next_attempt_at
                    ? <>{tSpaces.has(row.retry_code) ? tSpaces(row.retry_code) : tSpaces("workspace_deletion_cleanup_retry")}{" "}
                      {tSpaces("deletion_next_attempt", { date: format.dateTime(new Date(row.next_attempt_at), { dateStyle: "medium", timeStyle: "short" }) })}</>
                    : deletingSpace && row.status === "space_deletion_running" ? tSpaces("deletion_running")
                    : row.eligible_at && outcome === "workspace_archive_retention"
                    ? t("membership.workspace_archive_retry_after", { date: format.dateTime(new Date(row.eligible_at), { dateStyle: "medium", timeStyle: "short" }) })
                    : t.has(`membership.${outcome}`) ? t(`membership.${outcome}`) : t(archivingSpaces ? "membership.space_archive_unknown" : row.status === "skipped" ? "membership.skipped" : "membership.unknown")}
                </li>
              );
            })}
          </ul>}
        </ChatCard>
      );
    }
    if (serverState === "applying" || serverState === "applied") {
      return (
        <ChatCard intent="info" title={t(archivingSpaces ? "membership.space_archive_check_status" : "membership.check_status")}
          secondary={[{ label: t("membership.refresh"), onSelect: () => void refreshLiteState(proposalId) }]}
        >
          <p className="ui-card__text">{t(archivingSpaces ? "membership.space_archive_check_status_body" : "membership.check_status_body")}</p>
          {batchDetails}
        </ChatCard>
      );
    }
    if (review && !proposal.rows.length) {
      return <ChatCard intent="info" title={t("membership.no_batch_changes")}>{batchDetails}</ChatCard>;
    }
    if (archivingSpaces && !proposal.rows.length) {
      return <ChatCard intent="info" title={t("membership.space_archive_no_changes")}>{archiveDetails}</ChatCard>;
    }
    if (creatingSpace && !proposal.rows.length) {
      return <ChatCard intent="info" title={t("membership.space_create_no_changes")}>{creationDetails}</ChatCard>;
    }
    if (review && !["add", "sync", "replace", "remove_team", "remove_spaces"].includes(review.mode ?? "")) {
      return <ChatCard intent="info" title={t("membership.review")}>
        <p className="ui-card__text">{t("membership.mode_repreview")}</p>
        {batchDetails}
      </ChatCard>;
    }
    return (
      <LiteConfirm
        state={serverState === "ignored" || serverState === "stale" ? serverState : failedOp === "apply" ? "fail" : busy ? "busy" : "propose"}
        rows={proposal.rows.map((row) => ({
          label: `${row.label ?? ""} · ${t(`membership.${row.field}`)}`,
          from: typeof row.from === "string" ? t(`membership.${row.from}`) : null,
          to: t(`membership.${row.to}`),
        }))}
        title={t(deletingSpace ? "membership.space_delete_review" : archivingSpaces ? "membership.space_archive_review" : creatingSpace ? "membership.space_creation_review" : "membership.review")}
        preview={deletingSpace ? <p className="ui-card__text">{t("membership.space_delete_effect")}{" "}
          {result?.rows.some((row) => row.status === "space_deletion_confirmation_unverified")
            ? tSpaces("deletion_confirmation_unverified") : null}
        </p> : archivingSpaces ? archiveDetails : creationDetails || batchDetails}
        applyLabel={deletingSpace ? t("membership.membership_space_delete") : archivingSpaces ? t("membership.space_archive_apply") : creationNote !== undefined ? t("membership.space_create_apply") :
          review?.seats?.blocked ? t("membership.import_apply_available") : undefined}
        onApply={() => run("apply")}
        onIgnore={() => ignoreLiteProposal(proposalId)}
        onRetry={forbidden || unavailable ? undefined : () => run("apply")}
        failBody={forbidden ? t(archivingSpaces ? "membership.space_archive_forbidden" : "membership.insufficient_role") : unavailable ? t("form_unavailable") :
          t(archivingSpaces ? "membership.space_archive_check_status_body" : "membership.check_status_body")}
      />
    );
  }

  if (proposal.form_id === "space_instructions") {
    // One long free text: the card shows its line diff and saves a new version; earlier versions restore it.
    const row = proposal.rows.find((item) => item.field === "content" && typeof item.to === "string" && (item.from === null || typeof item.from === "string"));
    const space = proposal.workspace_name ?? "";
    const terminal = serverState && serverState !== "proposed" && serverState !== "applying" ? serverState : null;
    const state: LiteConfirmState =
      baselineConflict && serverState === "proposed"
        ? "conflict"
        : (terminal ?? (!row || proposal.rows.length !== 1 ? "stale" : failedOp === "apply" ? "fail" : busy ? "busy" : "propose"));
    return (
      <LiteConfirm
        state={state}
        rows={row ? [{ label: t("space_instructions_label"), from: String(row.from ?? ""), to: String(row.to) }] : []}
        title={space ? t("space_instructions_title", { space }) : t("space_instructions_title_current")}
        preview={row ? <SpaceInstructionsDiff before={String(row.from ?? "")} after={String(row.to)} /> : undefined}
        appliedSummary={space ? t("space_instructions_applied", { space }) : t("space_instructions_applied_current")}
        onApply={() => run("apply")}
        onIgnore={serverState === "applied" ? undefined : () => ignoreLiteProposal(proposal.proposal_id)}
        noUndoNote={t("space_instructions_no_undo")}
        // Retrying cannot help when the server refused the permission; say who can change the instructions instead.
        failBody={forbidden ? t("space_instructions_forbidden") : undefined}
        onRetry={forbidden || unavailable ? undefined : () => run("apply")}
      />
    );
  }

  const localize = (key: string, fallback: string): string => (t.has(key) ? t(key) : fallback);
  // Workspace-domain cards include the target space name (review P2-9): payload.workspace_id fixes the apply
  // target, so multi-space users reviewing from another space can still identify which space changes.
  const labelFor = (field: string, fallback?: string): string => {
    const label = localize(`field.${field}`, fallback ?? field);
    return proposal.workspace_name ? t("field_in_space", { label, space: proposal.workspace_name }) : label;
  };
  // A field without a display name can be neither shown (never a raw key) nor silently applied: such a
  // suggestion is shown as no longer available. Free-text values show as written.
  const unreviewable = proposal.rows.some((row) => !t.has(`field.${row.field}`) && !row.label);
  const rows = proposal.rows.filter((row) => t.has(`field.${row.field}`) || row.label).map((row) => ({
    label: labelFor(row.field, row.label),
    from: row.from == null && row.from_unset ? null : localize(`value.${row.field}.${String(row.from)}`, configurationValueText(row.from)),
    to: row.operation === "reset" ? t("reset_value", { value: localize(`value.${row.field}.${String(row.to)}`, configurationValueText(row.to)) }) : localize(`value.${row.field}.${String(row.to)}`, configurationValueText(row.to)),
  }));

  // The fail state means apply failed (“Couldn’t apply”); not for undo failures: stay applied,
  // allowing another Undo click (server replay guarantees idempotency). Stay applied during undo too.
  const terminal = serverState && serverState !== "proposed" && serverState !== "applying" ? serverState : null;
  const state: LiteConfirmState =
    baselineConflict && (serverState === "proposed" || serverState === "applied")
      ? "conflict"
      : (terminal ?? (unreviewable ? "stale" : failedOp === "apply" ? "fail" : busy ? "busy" : "propose"));
  return (
    <LiteConfirm
      state={state}
      rows={rows}
      applyLabel={proposal.form_id === "team_model_config" ? t("review_models") : undefined}
      onApply={() => proposal.form_id === "team_model_config"
        ? router.push(`${teamSettingsPath("llm")}?configuration_proposal=${encodeURIComponent(proposal.proposal_id)}`)
        : run("apply")}
      onIgnore={serverState === "applied" ? undefined : () => ignoreLiteProposal(proposal.proposal_id)}
      onUndo={proposal.form_id === "workspace_metadata" || proposal.form_id.startsWith("team_") ? undefined : () => run("undo")}
      undoBusy={busy}
      noUndoNote={proposal.form_id === "workspace_metadata" || proposal.form_id.startsWith("team_") ? t("no_undo") : undefined}
        failBody={archived ? tSpaces("archived_settings_preview") : unavailable ? t("form_unavailable") : forbidden && proposal.form_id.startsWith("team_") ? t("team_forbidden") : undefined}
        onRetry={archived || forbidden || unavailable ? undefined : () => run("apply")}
    />
  );
}
