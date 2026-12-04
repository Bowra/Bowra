"use client";

import { Fragment, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { SubagentDraftRequestContext } from "@/lib/subagent-draft-context";
import { listManualSubagentDrafts, type SubagentDraftListItem } from "@/lib/subagent-drafts-api";
import styles from "./agent-creation-prompt.module.css";

/** Draft titles named inline before the rest fold into "N more" (which opens the full chooser). */
const NAMED_DRAFTS = 2;

/**
 * Create Agent through Coach, below the new-work composer: what to write, the unfinished drafts of this Space
 * (the creation chooser's own list) and the form without Coach. Each line opens the right panel only when
 * clicked; nothing here opens it by itself.
 */
export function AgentCreationComposerHint({
  requestContext, coachUnavailable = false, onOpenDraft, onShowAllDrafts, onNewDraft,
}: {
  requestContext: SubagentDraftRequestContext;
  /** Coach couldn't be prefilled: say so instead of the writing hint. */
  coachUnavailable?: boolean;
  onOpenDraft: (draftId: string) => void;
  onShowAllDrafts: () => void;
  onNewDraft: () => void;
}) {
  const t = useTranslations("create_subagent");
  const { teamId, workspaceId } = requestContext;
  const [drafts, setDrafts] = useState<SubagentDraftListItem[] | null>(null);
  useEffect(() => {
    setDrafts(null);
    if (!teamId || !workspaceId) return;
    let cancelled = false;
    // A list that can't be read leaves the line out; the form link and the chooser behind it still work.
    void listManualSubagentDrafts({ teamId, workspaceId }).then((items) => {
      if (!cancelled) setDrafts(items);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [teamId, workspaceId]);
  const named = drafts?.slice(0, NAMED_DRAFTS) ?? [];
  const more = drafts ? drafts.length - named.length : 0;
  return (
    <div data-testid="agent-creation-composer-hint">
      <p className={styles.hint} data-tone={coachUnavailable ? "warning" : undefined} role={coachUnavailable ? "status" : undefined}>
        {t(coachUnavailable ? "coach_entry_unavailable" : "coach_entry_hint")}
      </p>
      <div className={styles.links}>
        {named.length ? (
          <span className={styles.drafts}>
            {t("coach_entry_drafts", { count: drafts!.length })}
            {named.map((draft, index) => (
              <Fragment key={draft.draft_id}>
                {index ? " · " : null}
                {/* A long title is cut to one line; the native title keeps the whole of it for mouse users. */}
                <Button size="sm" variant="ghost" className={`${styles.draftLink}${index ? "" : ` ${styles.firstDraft}`}`}
                  title={draft.title || undefined} onClick={() => onOpenDraft(draft.draft_id)}>
                  <span className={styles.draftTitle}>{draft.title || t("entry_untitled")}</span>
                </Button>
              </Fragment>
            ))}
            {more > 0 ? (
              <>
                {" · "}
                <Button size="sm" variant="ghost" onClick={onShowAllDrafts}>
                  {t("coach_entry_drafts_more", { count: more })}
                </Button>
              </>
            ) : null}
          </span>
        ) : null}
        <Button size="sm" variant="ghost" className={styles.manual} onClick={onNewDraft}>
          {t("coach_entry_manual")}
        </Button>
      </div>
    </div>
  );
}

/**
 * One line above the composer while a creation draft is open and the next send carries its binding (the page
 * decides with `draftConnectionKind`, the predicate its submission capture uses).
 */
export function DraftConnectionLine({ kind, title, placement }: {
  kind: "chat" | "coach";
  title: string;
  placement: "home" | "workbench";
}) {
  const t = useTranslations("create_subagent");
  return (
    <p className={styles.connection} data-placement={placement} data-testid="draft-connection-line">
      <span className={styles.dot} aria-hidden="true" />
      <span className={styles.connectionText}>
        {t(kind === "coach" ? "draft_connection_coach" : "draft_connection_chat", { title })}
      </span>
    </p>
  );
}
