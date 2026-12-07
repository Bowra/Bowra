"use client";

/**
 * The 团队技能 table (Skills page S3, docs/sprints/skills-pages-2026-12-05/tech-design-s3.md §3): one toolbar, then one
 * row per team Skill, or ListRows on phones. The page owns the data, the drawer and every write.
 */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { useListDate } from "@/components/ui/list-time";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Switch } from "@/components/ui/switch";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import { SkillVerificationBadge } from "@/components/settings/skill-verification-badge";
import { UsageSummaryInline } from "@/components/settings/resource-usage";
import {
  TEAM_SKILL_AUDIENCE_FILTERS,
  TEAM_SKILL_STATE_FILTERS,
  teamSkillAudienceLabel,
  teamSkillRowState,
  teamSkillTitle,
  type TeamSkillListFilters,
} from "@/lib/team-skill-list";
import type { TeamSkillPublic } from "@/lib/workflow-solidify-api";
import listStyles from "./skills-list.module.css";
import styles from "./team-skills-list.module.css";

export function TeamSkillsList({
  skills,
  hasSkills,
  filters,
  onFiltersChange,
  busyIds,
  onOpen,
  onToggle,
  rowActions,
}: {
  /** Rows after the filters. */
  skills: TeamSkillPublic[];
  /** Whether the team has any Skill the table could list (the empty state shows only without one). */
  hasSkills: boolean;
  filters: TeamSkillListFilters;
  onFiltersChange: (next: Partial<TeamSkillListFilters>) => void;
  busyIds: ReadonlySet<string>;
  onOpen: (skill: TeamSkillPublic, tab?: "usage") => void;
  onToggle: (skill: TeamSkillPublic, enabled: boolean) => void;
  rowActions: (skill: TeamSkillPublic) => RowAction[];
}) {
  const t = useTranslations("skills_page");
  const tw = useTranslations("settings.workflows");
  const listDate = useListDate();
  const phone = useListRowsLayout();
  const filtering = filters.query.trim().length > 0 || filters.state !== "all" || filters.audience !== "all";

  const stateOptions = TEAM_SKILL_STATE_FILTERS.map((value) => ({
    value,
    label: value === "all" ? t("filter.all") : t(`team.state_${value}`),
  }));
  const audienceOptions = TEAM_SKILL_AUDIENCE_FILTERS.map((value) => ({
    value,
    label: value === "all" ? t("filter.all") : t(`team.audience_${value}`),
  }));
  const labelOf = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value;
  const clearFilters = () => onFiltersChange({ query: "", state: "all", audience: "all" });

  const rejected = (skill: TeamSkillPublic) => teamSkillRowState(skill) === "rejected";

  const badges = (skill: TeamSkillPublic): ReactNode[] => {
    if (rejected(skill)) return [];
    const out: ReactNode[] = [];
    if (skill.candidate_state === "pending") out.push(<Badge key="candidate" tone="warning" size="sm">{t("badge_candidate_pending")}</Badge>);
    out.push(<SkillVerificationBadge key="verdict" verdict={skill.verdict} />);
    return out;
  };

  const subtitle = (skill: TeamSkillPublic): string => {
    if (rejected(skill) && skill.rejected_reason) return t("team.rejected_reason", { reason: skill.rejected_reason });
    return skill.description?.trim() ?? "";
  };

  const audienceCell = (skill: TeamSkillPublic): ReactNode =>
    rejected(skill) ? null : <span className={styles.audience}>{teamSkillAudienceLabel(t, skill)}</span>;

  const updatedCell = (skill: TeamSkillPublic): ReactNode => {
    const date = listDate(skill.last_changed_at);
    const name = skill.last_changed_by_name?.trim();
    if (!date) return <span className={styles.updated}>{name || "—"}</span>;
    return (
      <span className={styles.updated}>
        {name ? <span className={styles.updatedName}>{name}</span> : null}
        <time dateTime={date.dateTime} title={date.title}>
          {date.label}
        </time>
      </span>
    );
  };

  const usageCell = (skill: TeamSkillPublic): ReactNode =>
    rejected(skill) ? null : <UsageSummaryInline summary={skill.usage_summary} onOpen={() => onOpen(skill, "usage")} />;

  const switchCell = (skill: TeamSkillPublic): ReactNode => {
    if (rejected(skill)) return <Badge tone="danger" size="sm">{t("team.state_rejected")}</Badge>;
    return (
      <Switch
        checked={skill.status === "enabled"}
        busy={busyIds.has(skill.id)}
        aria-label={t("team.switch_aria", { name: teamSkillTitle(skill) })}
        onClick={(event) => event.stopPropagation()}
        onCheckedChange={(next) => onToggle(skill, next)}
      />
    );
  };

  const actionsCell = (skill: TeamSkillPublic): ReactNode => {
    const actions = rowActions(skill);
    return actions.length ? <RowActionsMenu label={t("more_actions_for", { name: teamSkillTitle(skill) })} actions={actions} /> : null;
  };

  const off = (skill: TeamSkillPublic) => !rejected(skill) && skill.status !== "enabled";

  return (
    <section aria-label={t("team.list_label")} data-testid="team-skills-list">
      <div className={listStyles.toolbar} role="search">
        <SearchField
          type="search"
          name="team_skill_search"
          label={t("search_label")}
          placeholder={t("search_placeholder")}
          value={filters.query}
          onChange={(query) => onFiltersChange({ query })}
        />
        <FilterMenuButton
          value={filters.state}
          options={stateOptions}
          onChange={(state) => onFiltersChange({ state: state as TeamSkillListFilters["state"] })}
          format={(value) => t("filter.state_value", { value })}
          menuLabel={t("filter.state_menu")}
          active={filters.state !== "all"}
          testId="team-skills-state-filter"
        />
        <FilterMenuButton
          value={filters.audience}
          options={audienceOptions}
          onChange={(audience) => onFiltersChange({ audience: audience as TeamSkillListFilters["audience"] })}
          format={(value) => t("team.audience_value", { value })}
          menuLabel={t("team.audience_menu")}
          active={filters.audience !== "all"}
          testId="team-skills-audience-filter"
        />
        <span className={styles.count} data-testid="team-skills-count">
          {t("team.count", { count: skills.length })}
        </span>
      </div>
      <ActiveFilterChips
        filters={[
          ...(filters.query.trim()
            ? [{ key: "q", label: t("filter.chip_search", { value: filters.query.trim() }), onRemove: () => onFiltersChange({ query: "" }) }]
            : []),
          ...(filters.state !== "all"
            ? [{ key: "state", label: t("filter.state_value", { value: labelOf(stateOptions, filters.state) }), onRemove: () => onFiltersChange({ state: "all" }) }]
            : []),
          ...(filters.audience !== "all"
            ? [{ key: "audience", label: t("team.audience_value", { value: labelOf(audienceOptions, filters.audience) }), onRemove: () => onFiltersChange({ audience: "all" }) }]
            : []),
        ]}
        onClearAll={clearFilters}
      />

      {skills.length === 0 ? (
        filtering ? (
          <EmptyState
            kind="no-match"
            layout="list"
            title={t("no_match_title")}
            body={t("no_match_body")}
            primaryAction={{ label: t("clear_filters"), onClick: clearFilters }}
            data-testid="team-skills-no-match"
          />
        ) : (
          // Loaded with nothing in it; shown on arrival, so it is not announced.
          <EmptyState
            layout="list"
            title={tw("empty_title_team")}
            body={tw("empty_body_team")}
            announce="off"
            data-testid={hasSkills ? "team-skills-only-rejected" : "team-skills-empty"}
          />
        )
      ) : phone ? (
        <ListRows label={t("team.list_label")}>
          {skills.map((skill) => (
            <ListRow
              key={skill.id}
              title={<span className={listStyles.titleLine}>{teamSkillTitle(skill)}{badges(skill)}</span>}
              subtitle={subtitle(skill) || undefined}
              meta={
                <span className={styles.phoneMeta}>
                  {audienceCell(skill)}
                  {usageCell(skill)}
                </span>
              }
              status={switchCell(skill)}
              actions={actionsCell(skill) ?? undefined}
              onOpen={() => onOpen(skill)}
              openLabel={teamSkillTitle(skill)}
              muted={off(skill)}
            />
          ))}
        </ListRows>
      ) : (
        <Table label={t("team.list_label")} className={listStyles.table}>
          <thead>
            <tr>
              <th scope="col">{t("col_skill")}</th>
              <th scope="col" className={styles.audienceCol}>{t("team.col_audience")}</th>
              <th scope="col" className={listStyles.usageCol}>{t("col_usage")}</th>
              <th scope="col" className={styles.updatedCol}>{t("team.col_updated")}</th>
              <th scope="col" className={listStyles.switchCol}>{t("team.col_switch")}</th>
              <th scope="col" className="ui-table-actions">
                <span className="sr-only">{t("col_actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {skills.map((skill) => {
              const description = subtitle(skill);
              return (
                <TableRow key={skill.id} onOpen={() => onOpen(skill)} className={off(skill) ? listStyles.rowOff : undefined} data-testid={`team-skill-row-${skill.name}`}>
                  <td className={listStyles.nameCell}>
                    <button type="button" className={listStyles.open} onClick={() => onOpen(skill)}>
                      <span className={listStyles.titleLine}>
                        <span className={listStyles.title}>{teamSkillTitle(skill)}</span>
                        {badges(skill)}
                      </span>
                      {description ? <span className={listStyles.description}>{description}</span> : null}
                    </button>
                  </td>
                  <td className={styles.audienceCol}>{audienceCell(skill)}</td>
                  <td className={listStyles.usageCol}>{usageCell(skill)}</td>
                  <td className={styles.updatedCol}>{updatedCell(skill)}</td>
                  <td className={listStyles.switchCol}>{switchCell(skill)}</td>
                  <TableActionsCell>{actionsCell(skill)}</TableActionsCell>
                </TableRow>
              );
            })}
          </tbody>
        </Table>
      )}
    </section>
  );
}
