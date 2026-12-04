"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import {
  getAgentTaxonomy,
  saveAgentTaxonomy,
  suggestAgentTaxonomy,
  type AgentTaxonomyManager,
  type AgentTaxonomySuggestion,
} from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import { X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { FilterChipGroup } from "@/components/ui/filter-chip";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";

const DOMAIN_LIMIT = 3;
const JOB_LIMIT = 5;
/** Existing team tags and new ones together. */
const TAG_LIMIT = 12;

export function AgentTaxonomyPanel({
  agentId,
  archived,
  parentDirty,
  refreshToken,
  onTaxonomyChanged,
}: {
  agentId: string;
  archived: boolean;
  parentDirty: boolean;
  refreshToken: string;
  onTaxonomyChanged: () => void;
}) {
  const t = useTranslations("agents_marketplace");
  const groupId = useId();
  const [manager, setManager] = useState<AgentTaxonomyManager | null>(null);
  const [available, setAvailable] = useState(true);
  const [domains, setDomains] = useState<string[]>([]);
  const [jobs, setJobs] = useState<string[]>([]);
  const [teamTagIds, setTeamTagIds] = useState<string[]>([]);
  const [newTags, setNewTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [appliedSuggestionId, setAppliedSuggestionId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"suggest" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const setFromManager = useCallback((value: AgentTaxonomyManager) => {
    setDomains(value.selection.domains);
    setJobs(value.selection.jobs);
    setTeamTagIds(value.selection.team_tag_ids);
    setNewTags([]);
    setNewTag("");
    setAppliedSuggestionId(null);
  }, []);

  const load = useCallback(async () => {
    try {
      const value = await getAgentTaxonomy(agentId);
      setManager(value);
      setFromManager(value);
      setAvailable(true);
      setError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        setAvailable(false);
        return;
      }
      setError(cause instanceof Error ? cause.message : t("taxonomy_load_failed"));
    }
  }, [agentId, setFromManager, t]);

  useEffect(() => { void load(); }, [load, refreshToken]);

  const dirty = useMemo(() => manager !== null && (
    JSON.stringify(domains) !== JSON.stringify(manager.selection.domains)
    || JSON.stringify(jobs) !== JSON.stringify(manager.selection.jobs)
    || JSON.stringify(teamTagIds) !== JSON.stringify(manager.selection.team_tag_ids)
    || newTags.length > 0
    || appliedSuggestionId !== null
  ), [appliedSuggestionId, domains, jobs, manager, newTags.length, teamTagIds]);
  const formBlocked = archived || parentDirty || busy !== null;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const applySuggestion = (suggestion: AgentTaxonomySuggestion) => {
    if (suggestion.state !== "pending") return;
    setDomains(suggestion.suggestion.domains);
    setJobs(suggestion.suggestion.jobs);
    setTeamTagIds(suggestion.suggestion.team_tag_ids);
    setNewTags(suggestion.suggestion.new_team_tags);
    setAppliedSuggestionId(suggestion.id);
    setNotice(t("taxonomy_suggestion_applied"));
  };

  const suggest = async () => {
    if (!manager) return;
    setBusy("suggest");
    setError(null);
    setNotice(null);
    try {
      const suggestion = await suggestAgentTaxonomy(agentId, manager.source_hash);
      const next = { ...manager, suggestion };
      setManager(next);
      applySuggestion(suggestion);
      setNotice(t("taxonomy_ai_ready"));
    } catch (cause) {
      if (cause instanceof ApiError && [
        "agent_taxonomy_source_changed",
        "agent_working_copy_version_conflict",
      ].includes(cause.code ?? "")) {
        await load();
        setError(t("taxonomy_refresh_required"));
      } else {
        setError(cause instanceof Error ? cause.message : t("taxonomy_suggest_failed"));
      }
    } finally {
      setBusy(null);
    }
  };

  const addNewTag = () => {
    const value = newTag.trim();
    if (!value || newTags.some((item) => item.toLocaleLowerCase() === value.toLocaleLowerCase())) return;
    if (teamTagIds.length + newTags.length >= TAG_LIMIT) return;
    setNewTags((current) => [...current, value]);
    setNewTag("");
  };

  const save = async () => {
    if (!manager || !dirty) return;
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const value = await saveAgentTaxonomy(agentId, {
        domains,
        jobs,
        team_tag_ids: teamTagIds,
        new_team_tags: newTags,
        expected_working_copy_row_version: manager.working_copy_row_version,
        suggestion_id: appliedSuggestionId,
      });
      setManager(value);
      setFromManager(value);
      setNotice(t("taxonomy_saved"));
      onTaxonomyChanged();
    } catch (cause) {
      if (cause instanceof ApiError && [
        "agent_taxonomy_source_changed",
        "agent_working_copy_version_conflict",
        "agent_taxonomy_suggestion_stale",
      ].includes(cause.code ?? "")) {
        await load();
        setError(t("taxonomy_refresh_required"));
      } else {
        setError(cause instanceof Error ? cause.message : t("taxonomy_save_failed"));
      }
    } finally {
      setBusy(null);
    }
  };

  if (!available) return null;

  return (
    <section className="am-taxonomy-section" aria-labelledby="agent-taxonomy-title">
      <header className="am-taxonomy-header">
        <div>
          <span>{t("taxonomy_eyebrow")}</span>
          <h2 id="agent-taxonomy-title">{t("taxonomy_title")}</h2>
          <p>{t("taxonomy_body")}</p>
        </div>
        <Button size="sm" disabled={formBlocked || !manager || dirty} loading={busy === "suggest"} onClick={() => void suggest()}>
          {busy === "suggest" ? t("taxonomy_suggesting") : t("taxonomy_suggest")}
        </Button>
      </header>

      {!manager ? <div className="am-taxonomy-loading" aria-busy="true">{t("loading")}</div> : (
        <>
          {manager.suggestion?.state === "pending" && appliedSuggestionId !== manager.suggestion.id ? (
            <div className="am-taxonomy-suggestion">
              <div><strong>{t("taxonomy_suggestion_ready")}</strong><p>{manager.suggestion.suggestion.reasons.join(" · ") || t("taxonomy_suggestion_no_reason")}</p></div>
              <Button size="sm" disabled={formBlocked || dirty} onClick={() => applySuggestion(manager.suggestion as AgentTaxonomySuggestion)}>{t("taxonomy_use_suggestion")}</Button>
            </div>
          ) : null}

          <div className="am-taxonomy-grid">
            <fieldset>
              <legend id={`${groupId}-domains`}>{t("taxonomy_domains")}</legend>
              <p>{t("taxonomy_domains_body")}</p>
              <FilterChipGroup
                mode="multiple"
                aria-labelledby={`${groupId}-domains`}
                options={manager.platform.domains.map((term) => ({ value: term.id, label: term.label, disabled: formBlocked }))}
                value={domains}
                max={DOMAIN_LIMIT}
                maxReason={t("taxonomy_limit_reached", { count: DOMAIN_LIMIT })}
                onValueChange={(next) => setDomains([...next].sort())}
              />
            </fieldset>
            <fieldset>
              <legend id={`${groupId}-jobs`}>{t("taxonomy_jobs")}</legend>
              <p>{t("taxonomy_jobs_body")}</p>
              <FilterChipGroup
                mode="multiple"
                aria-labelledby={`${groupId}-jobs`}
                options={manager.platform.jobs.map((term) => ({ value: term.id, label: term.label, disabled: formBlocked }))}
                value={jobs}
                max={JOB_LIMIT}
                maxReason={t("taxonomy_limit_reached", { count: JOB_LIMIT })}
                onValueChange={(next) => setJobs([...next].sort())}
              />
            </fieldset>
          </div>

          <fieldset className="am-taxonomy-tags">
            <legend id={`${groupId}-tags`}>{t("taxonomy_team_tags")}</legend>
            <p>{t("taxonomy_team_tags_body")}</p>
            {manager.team_tags.length ? (
              // New tags count toward the same limit as the team's existing ones.
              <FilterChipGroup
                mode="multiple"
                aria-labelledby={`${groupId}-tags`}
                options={manager.team_tags.map((tagValue) => ({ value: tagValue.id, label: tagValue.display_name, disabled: formBlocked }))}
                value={teamTagIds}
                max={TAG_LIMIT - newTags.length}
                maxReason={t("taxonomy_team_tags_limit_reached")}
                onValueChange={(next) => setTeamTagIds([...next].sort())}
              />
            ) : <small>{t("taxonomy_no_team_tags")}</small>}
            {newTags.length ? <div className="am-taxonomy-new-tags">{newTags.map((value) => <span key={value}>{value}<IconButton size="sm" label={t("taxonomy_remove_new_tag", { name: value })} icon={<X />} disabled={formBlocked} onClick={() => setNewTags((current) => current.filter((item) => item !== value))} /></span>)}</div> : null}
            <div className="am-taxonomy-add-tag">
              <Input aria-label={t("taxonomy_new_tag_placeholder")} name="agent-team-tag" value={newTag} maxLength={40} disabled={formBlocked || teamTagIds.length + newTags.length >= TAG_LIMIT} onValueChange={setNewTag} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addNewTag(); } }} placeholder={t("taxonomy_new_tag_placeholder")} />
              <Button size="sm" disabled={formBlocked || !newTag.trim() || teamTagIds.length + newTags.length >= TAG_LIMIT} onClick={addNewTag}>{t("taxonomy_add_tag")}</Button>
            </div>
          </fieldset>

          <div className="am-taxonomy-truth">
            <strong>{t("taxonomy_truth_title")}</strong>
            <p>{t("taxonomy_truth_body")}</p>
          </div>
          {parentDirty ? <p className="am-localization-guidance">{t("taxonomy_save_parent_first")}</p> : null}
          {error ? <p className="am-release-error" role="alert">{error}</p> : null}
          {notice ? <p className="am-release-notice" role="status">{notice}</p> : null}
          <div className="am-taxonomy-actions">
            <small>{t("taxonomy_release_note")}</small>
            <Button variant="primary" disabled={formBlocked || !dirty} loading={busy === "save"} onClick={() => void save()}>{busy === "save" ? t("taxonomy_saving") : t("taxonomy_save")}</Button>
          </div>
        </>
      )}
    </section>
  );
}
