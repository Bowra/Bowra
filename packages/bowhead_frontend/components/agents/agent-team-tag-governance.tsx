"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Tag } from "lucide-react";

import {
  changeAgentTeamTagStatus,
  createAgentTeamTag,
  getAgentTeamTags,
  type AgentTeamTagManager,
} from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/state-block";
import { Input, Select } from "@/components/ui/input";

/**
 * The Team's Agent tag vocabulary. As a page section it carries its eyebrow and title; inside the 管理标签 dialog
 * (`variant="dialog"`) the dialog's title names it and the eyebrow is left out, the rest unchanged.
 */
export function AgentTeamTagGovernance({ variant = "section" }: { variant?: "section" | "dialog" } = {}) {
  const t = useTranslations("agents_marketplace");
  const [manager, setManager] = useState<AgentTeamTagManager | null>(null);
  const [available, setAvailable] = useState(true);
  const [newTag, setNewTag] = useState("");
  const [mergeTargets, setMergeTargets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const rowIdBase = useId();
  const lockedReasonId = (tagId: string) => `${rowIdBase}-${tagId}-locked`;

  const load = useCallback(async () => {
    try {
      setManager(await getAgentTeamTags());
      setAvailable(true);
      setError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        setAvailable(false);
        return;
      }
      setError(cause instanceof Error ? cause.message : t("team_tags_load_failed"));
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    const value = newTag.trim();
    if (!value || busy) return;
    setBusy("create");
    setError(null);
    setNotice(null);
    try {
      await createAgentTeamTag(value);
      setNewTag("");
      setNotice(t("team_tags_created"));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("team_tags_create_failed"));
    } finally {
      setBusy(null);
    }
  };

  const change = async (
    tagId: string,
    rowVersion: number,
    action: "deactivate" | "reactivate" | "merge",
  ) => {
    if (busy) return;
    const target = mergeTargets[tagId];
    if (action === "merge" && !target) return;
    if (action === "merge") {
      const names = {
        source: namesById.get(tagId) ?? tagId,
        target: namesById.get(target) ?? target,
      };
      const ok = await confirm({
        title: t("team_tags_merge_title", names),
        description: t("team_tags_merge_confirm", names),
        confirmLabel: t("team_tags_merge"),
      });
      if (!ok) return;
    }
    setBusy(tagId);
    setError(null);
    setNotice(null);
    try {
      await changeAgentTeamTagStatus(tagId, {
        action,
        row_version: rowVersion,
        ...(target ? { target_tag_id: target } : {}),
      });
      setNotice(t(action === "merge" ? "team_tags_merged" : action === "reactivate" ? "team_tags_reactivated" : "team_tags_deactivated"));
      await load();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) await load();
      setError(cause instanceof Error ? cause.message : t("team_tags_change_failed"));
    } finally {
      setBusy(null);
    }
  };

  const activeTags = manager?.items.filter((item) => item.status === "active") ?? [];
  const namesById = new Map(manager?.items.map((item) => [item.id, item.display_name]) ?? []);
  const aliasTargetIds = new Set(
    manager?.items.flatMap((item) => item.status === "merged" && item.merged_into_id ? [item.merged_into_id] : []) ?? [],
  );

  if (!available) return null;

  const dialog = variant === "dialog";
  const Root = dialog ? "div" : "section";
  return (
    <Root className="am-tag-governance" data-variant={dialog ? "dialog" : undefined} aria-labelledby={dialog ? undefined : "team-tag-governance-title"}>
      <header>
        {dialog
          ? <div><p>{t("team_tags_body")}</p></div>
          : <div><span>{t("team_tags_eyebrow")}</span><h2 id="team-tag-governance-title">{t("team_tags_title")}</h2><p>{t("team_tags_body")}</p></div>}
        <div className="am-tag-create"><Input aria-label={t("team_tags_create_placeholder")} name="team-agent-tag" value={newTag} maxLength={40} disabled={busy !== null} onValueChange={setNewTag} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void create(); } }} placeholder={t("team_tags_create_placeholder")} /><Button size="sm" disabled={busy !== null || !newTag.trim()} loading={busy === "create"} onClick={() => void create()}>{busy === "create" ? t("team_tags_creating") : t("team_tags_create")}</Button></div>
      </header>
      {error ? <p className="am-release-error" role="alert">{error}</p> : null}
      {notice ? <p className="am-release-notice" role="status">{notice}</p> : null}
      {!manager ? <div className="am-taxonomy-loading" aria-busy="true">{t("loading")}</div> : manager.items.length ? (
        <div className="am-tag-governance-list">
          {manager.items.map((item) => (
            <article key={item.id}>
              <div><strong>{item.display_name}</strong><span data-state={item.status}>{t(`team_tags_state_${item.status}` as never)}</span>{item.status === "merged" && item.merged_into_id ? <small>{t("team_tags_alias_of", { name: namesById.get(item.merged_into_id) ?? item.merged_into_id })}</small> : null}{aliasTargetIds.has(item.id) ? <small id={lockedReasonId(item.id)}>{t("team_tags_alias_target_locked")}</small> : null}</div>
              {item.status !== "merged" ? <div className="am-tag-governance-actions">
                <Select width="auto" aria-label={t("team_tags_merge_target", { name: item.display_name })} value={mergeTargets[item.id] ?? ""} disabled={busy !== null || aliasTargetIds.has(item.id) || activeTags.filter((candidate) => candidate.id !== item.id).length === 0}
                  disabledReasonId={aliasTargetIds.has(item.id) ? lockedReasonId(item.id) : undefined}
                  options={[{ value: "", label: t("team_tags_choose_target") }, ...activeTags.filter((candidate) => candidate.id !== item.id).map((candidate) => ({ value: candidate.id, label: candidate.display_name }))]}
                  onValueChange={(target) => setMergeTargets((current) => ({ ...current, [item.id]: target }))} />
                <Button size="sm" disabled={busy !== null || !mergeTargets[item.id] || aliasTargetIds.has(item.id)} onClick={() => void change(item.id, item.row_version, "merge")}>{t("team_tags_merge")}</Button>
                <Button size="sm" disabled={busy !== null || aliasTargetIds.has(item.id)} onClick={() => void change(item.id, item.row_version, item.status === "active" ? "deactivate" : "reactivate")}>{t(item.status === "active" ? "team_tags_deactivate" : "team_tags_reactivate")}</Button>
              </div> : null}
            </article>
          ))}
        </div>
      ) : <EmptyState layout="list" title={t("team_tags_empty")} />}
      {confirmDialog}
    </Root>
  );
}

/**
 * 管理标签 on My Agents › 团队智能体: opens the vocabulary in the shared Dialog. Hidden in the same case as the vocabulary
 * itself, when the server answers 404 (the tab is already for owners and team admins only).
 */
export function AgentTeamTagsButton() {
  const t = useTranslations("agents_marketplace");
  const [available, setAvailable] = useState(true);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getAgentTeamTags().then(() => {
      if (!cancelled) setAvailable(true);
    }).catch((cause: unknown) => {
      // Any other failure keeps the button: the dialog reads again and says what went wrong.
      if (!cancelled) setAvailable(!(cause instanceof ApiError && cause.status === 404));
    });
    return () => { cancelled = true; };
  }, []);

  if (!available) return null;
  return (
    <>
      <Button ref={triggerRef} icon={Tag} onClick={() => setOpen(true)}>{t("team_tags_manage")}</Button>
      {open ? (
        <Dialog title={t("team_tags_title")} onClose={() => setOpen(false)} returnFocusRef={triggerRef} width={720}>
          <AgentTeamTagGovernance variant="dialog" />
        </Dialog>
      ) : null}
    </>
  );
}
