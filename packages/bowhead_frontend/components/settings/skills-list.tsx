"use client";

/**
 * The 全部技能 list (Skills page S2, docs/sprints/skills-pages-2026-12-05/tech-design-s2.md §3): one toolbar, then the
 * groups as rows of one table, or one ListRows per group on phones. Rows show only the badges that need attention; the
 * settings assistant's Skills are read-only. The page owns the data, the drawer and every write.
 */
import { Fragment, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { AppLink } from "@/components/ui/button-link";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { Meter } from "@/components/ui/progress";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Switch } from "@/components/ui/switch";
import { Table, TableActionsCell, TableGroupRow, TableRow } from "@/components/ui/table";
import { ChevronDown } from "@/components/icons";
import { SkillVerificationBadge } from "@/components/settings/skill-verification-badge";
import { UsageSummaryInline } from "@/components/settings/resource-usage";
import { builtinAgentHref } from "@/lib/agent-navigation";
import type { SkillStorageDTO } from "@/lib/api";
import { formatMegabytes } from "@/lib/format";
import {
  SKILL_GROUP_ORDER,
  SKILL_STATE_FILTERS,
  type SkillGroupKey,
  type SkillListFilters,
  type SkillListGroup,
  type SkillListRow,
} from "@/lib/skill-list";
import { DOCUMENT_SKILL_GROUP_ORDER, SKELETON_SLUGS, documentSkillGroup, humanizeSkillSlug, skillDescription, skillTitle } from "@/lib/skills-meta";
import type { TeamSyncState } from "@/lib/team-skill-approval";
import styles from "./skills-list.module.css";

const TEAM_STATE_TONE: Record<Exclude<TeamSyncState, "none">, BadgeTone> = {
  synced: "neutral",
  behind: "warning",
  pending: "warning",
  update_pending: "warning",
  rejected: "danger",
  update_rejected: "danger",
  name_taken: "danger",
};

export type SkillOpenTab = "usage";

export function skillRowTitle(row: SkillListRow): string {
  return row.kind === "team" ? row.skill.display_name?.trim() || humanizeSkillSlug(row.skill.name) : skillTitle(row.skill);
}

/** The key the page's busy set uses: a personal or built-in Skill by name, a Team Skill by id. */
export function skillRowBusyKey(row: SkillListRow): string {
  return row.kind === "team" ? row.skill.id : row.skill.name;
}

/** A row the team turned off: its per-user switch reads off and cannot be pressed (G4). */
function teamOff(row: SkillListRow): boolean {
  return row.kind === "team" && (row.skill.approval || "approved") === "approved" && row.skill.status !== "enabled";
}

function switchable(row: SkillListRow): boolean {
  if (row.kind === "skill") return !row.readOnly;
  return (row.skill.approval || "approved") === "approved";
}

function storageLevel(storage: SkillStorageDTO): "normal" | "low" | "critical" {
  const bytes = storage.max_bytes > 0 ? storage.used_bytes / storage.max_bytes : 0;
  const count = storage.max_skills > 0 ? storage.skill_count / storage.max_skills : 0;
  const share = Math.max(bytes, count);
  return share >= 1 ? "critical" : share >= 0.8 ? "low" : "normal";
}

export function SkillsList({
  groups,
  hasPersonalSkills,
  filters,
  onFiltersChange,
  storage,
  collapsed,
  onCollapsedChange,
  admin,
  busyRows,
  bulkBusy,
  flashName,
  bindRowSwitch,
  onOpen,
  onToggle,
  onBulk,
  rowActions,
  onUpload,
  onCreateInChat,
}: {
  /** Groups after the filters. */
  groups: SkillListGroup[];
  /** Whether the viewer has any personal Skill (the 我的技能 empty state shows only without one). */
  hasPersonalSkills: boolean;
  filters: SkillListFilters;
  onFiltersChange: (next: Partial<SkillListFilters>) => void;
  storage: SkillStorageDTO | null | undefined;
  collapsed: Partial<Record<SkillGroupKey, boolean>>;
  onCollapsedChange: (group: SkillGroupKey, collapsed: boolean) => void;
  admin: boolean;
  busyRows: ReadonlySet<string>;
  bulkBusy: Partial<Record<SkillGroupKey, "enable" | "disable">>;
  flashName: string | null;
  bindRowSwitch: (key: string, node: HTMLButtonElement | null) => void;
  onOpen: (row: SkillListRow, tab?: SkillOpenTab) => void;
  onToggle: (row: SkillListRow, enabled: boolean) => void;
  onBulk: (group: SkillListGroup, enabled: boolean) => void;
  rowActions: (row: SkillListRow) => RowAction[];
  onUpload: () => void;
  onCreateInChat: () => void;
}) {
  const t = useTranslations("skills_page");
  const ti = useTranslations("skill_import");
  const phone = useListRowsLayout();
  const filtering = filters.query.trim().length > 0 || filters.category !== "all" || filters.state !== "all";
  const groupName = (key: SkillGroupKey) => t(`group.${key}` as Parameters<typeof t>[0]);

  const categoryOptions = [
    { value: "all", label: t("filter.all") },
    ...SKILL_GROUP_ORDER.map((key) => ({ value: key, label: groupName(key) })),
  ];
  const stateOptions = SKILL_STATE_FILTERS.map((value) => ({
    value,
    label: value === "all" ? t("filter.all") : t(`filter.state_${value}` as Parameters<typeof t>[0]),
  }));
  const labelOf = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value;
  const clearFilters = () => onFiltersChange({ query: "", category: "all", state: "all" });

  const shownGroups = groups.filter((group) => group.rows.length > 0 || (group.key === "mine" && !hasPersonalSkills && !filtering));
  const shownCount = groups.reduce((sum, group) => sum + group.rows.length, 0);

  const badges = (row: SkillListRow): ReactNode[] => {
    const out: ReactNode[] = [];
    if (row.kind === "skill") {
      if (row.skill.import_status === "pending")
        out.push(<Badge key="import" tone="warning" size="sm">{ti("pending_badge")}</Badge>);
      if (row.team && row.team.state !== "none")
        out.push(
          <Badge key="team" tone={TEAM_STATE_TONE[row.team.state]} size="sm">
            {t(`team_status.${row.team.state}` as Parameters<typeof t>[0])}
          </Badge>,
        );
      if (SKELETON_SLUGS.has(row.skill.name)) out.push(<Badge key="skeleton" tone="outline" size="sm">{t("badge_skeleton")}</Badge>);
      return out;
    }
    const approval = row.skill.approval || "approved";
    if (approval === "pending") out.push(<Badge key="approval" tone="warning" size="sm">{t("badge_approval_pending")}</Badge>);
    else if (approval === "rejected") out.push(<Badge key="approval" tone="danger" size="sm">{t("badge_approval_rejected")}</Badge>);
    if (teamOff(row))
      out.push(
        <Badge key="off" tone="neutral" size="sm">
          <span id={`skill-team-off-${row.skill.id}`}>{t("shared_ro_off")}</span>
        </Badge>,
      );
    if (approval === "approved" && row.skill.candidate_state === "pending")
      out.push(<Badge key="candidate" tone="warning" size="sm">{t("badge_candidate_pending")}</Badge>);
    if (approval === "approved") out.push(<SkillVerificationBadge key="verdict" verdict={row.skill.verdict} />);
    return out;
  };

  const rowSubtitle = (row: SkillListRow): string => {
    const size = row.kind === "skill" && row.skill.source_type !== "builtin" ? formatMegabytes(row.skill.size_bytes) : null;
    return [size, skillDescription(row.skill)].filter(Boolean).join(" · ");
  };

  const nameContent = (row: SkillListRow): ReactNode => {
    const subtitle = rowSubtitle(row);
    return (
      <>
        <span className={styles.titleLine}>
          <span className={styles.title}>{skillRowTitle(row)}</span>
          {badges(row)}
        </span>
        {subtitle ? <span className={styles.description}>{subtitle}</span> : null}
      </>
    );
  };

  const usageCell = (row: SkillListRow): ReactNode =>
    row.kind === "skill" && row.readOnly ? null : <UsageSummaryInline summary={row.skill.usage_summary} onOpen={() => onOpen(row, "usage")} />;

  const switchCell = (row: SkillListRow): ReactNode => {
    if (row.kind === "skill" && row.readOnly) return <span className={styles.readOnly}>{t("read_only")}</span>;
    if (!switchable(row)) return null;
    const locked = teamOff(row);
    const on = locked ? false : row.kind === "team" ? row.skill.my_enabled !== false : row.enabled;
    return (
      <Switch
        ref={(node) => bindRowSwitch(row.key, node)}
        checked={on}
        busy={busyRows.has(skillRowBusyKey(row))}
        aria-label={t("toggle_aria", { name: skillRowTitle(row) })}
        aria-disabled={locked || undefined}
        aria-describedby={locked && row.kind === "team" ? `skill-team-off-${row.skill.id}` : undefined}
        onClick={(event) => {
          event.stopPropagation();
          if (locked) event.preventDefault();
        }}
        onCheckedChange={(next) => {
          if (!locked) onToggle(row, next);
        }}
      />
    );
  };

  const actionsCell = (row: SkillListRow): ReactNode => {
    const actions = rowActions(row);
    return actions.length ? <RowActionsMenu label={t("more_actions_for", { name: skillRowTitle(row) })} actions={actions} /> : null;
  };

  const groupCount = (group: SkillListGroup): string => {
    if (group.key === "settings_agent") return t("group.read_only_count", { count: group.rows.length });
    if (filters.query.trim()) return t("group.hit_count", { count: group.rows.length });
    return t("group.enabled_count", { enabled: group.rows.filter((row) => row.enabled).length, total: group.rows.length });
  };

  const groupHint = (key: SkillGroupKey): ReactNode => {
    if (key === "mine") return t("group.mine_hint");
    if (key === "shared") return t("group.shared_hint");
    if (key === "analysis") return t("group.analysis_hint");
    if (key !== "settings_agent") return null;
    return admin
      ? t.rich("group.settings_admin_note", {
          link: (chunks) => (
            <AppLink href={builtinAgentHref("configuration-agent")} className={styles.groupLink}>
              {chunks}
            </AppLink>
          ),
        })
      : t("group.settings_member_note");
  };

  const bulkButtons = (group: SkillListGroup): ReactNode => {
    if (group.key === "settings_agent" || !group.rows.some(switchable)) return null;
    const busy = bulkBusy[group.key];
    const name = groupName(group.key);
    return (
      <span className={styles.bulk}>
        <Button variant="ghost" size="sm" loading={busy === "enable"} disabled={Boolean(busy)} aria-label={t("group.bulk_enable_named", { group: name })} onClick={() => onBulk(group, true)}>
          {t("group.bulk_enable")}
        </Button>
        <Button variant="ghost" size="sm" loading={busy === "disable"} disabled={Boolean(busy)} aria-label={t("group.bulk_disable_named", { group: name })} onClick={() => onBulk(group, false)}>
          {t("group.bulk_disable")}
        </Button>
      </span>
    );
  };

  // A filter is an answer state: it never hides its matching rows behind a collapsed group.
  const isCollapsed = (key: SkillGroupKey) => !filtering && Boolean(collapsed[key]);

  const groupHeading = (group: SkillListGroup): ReactNode => {
    const open = !isCollapsed(group.key);
    const hint = groupHint(group.key);
    return (
      <>
        <button type="button" className={styles.groupToggle} aria-expanded={open} onClick={() => onCollapsedChange(group.key, open)}>
          <ChevronDown size={14} aria-hidden="true" className={open ? styles.caretOpen : styles.caret} />
          <span className={styles.groupName}>{groupName(group.key)}</span>
          <span className={styles.groupCount}>{groupCount(group)}</span>
        </button>
        {hint ? <span className={styles.groupHint}>{hint}</span> : null}
      </>
    );
  };

  /** 文档与导出 keeps its sub-headings; other groups are one run. */
  const segments = (group: SkillListGroup): { key: string; label: string | null; hint: string | null; rows: SkillListRow[] }[] => {
    if (group.key !== "documents") return [{ key: "all", label: null, hint: null, rows: group.rows }];
    return DOCUMENT_SKILL_GROUP_ORDER.flatMap((key) => {
      const rows = group.rows.filter((row) => documentSkillGroup(row.skill.name) === key);
      return rows.length ? [{ key, label: t(`document_groups.${key}.title`), hint: t(`document_groups.${key}.hint`), rows }] : [];
    });
  };

  const mineEmpty = (
    <EmptyState
      layout="list"
      announce="off"
      title={t("mine_empty_text")}
      primaryAction={{ label: t("mine_empty_upload"), onClick: onUpload }}
      secondaryActions={[{ label: t("mine_empty_chat"), onClick: onCreateInChat }]}
      data-testid="skills-mine-empty"
    />
  );

  const rowClass = (row: SkillListRow) =>
    [!row.enabled && !(row.kind === "skill" && row.readOnly) ? styles.rowOff : null, row.kind === "skill" && flashName === row.skill.name ? styles.rowFlash : null]
      .filter(Boolean)
      .join(" ") || undefined;

  const columnCount = 4;
  const storageText = storage
    ? t("storage.summary", {
        // Personal Skill sizes are written in MB in every language, as the upload limits are.
        used: formatMegabytes(storage.used_bytes),
        limit: formatMegabytes(storage.max_bytes),
        count: storage.skill_count,
        max: storage.max_skills,
      })
    : null;

  return (
    <section aria-label={t("list_label")} data-testid="skills-list">
      <div className={styles.toolbar} role="search">
        <SearchField
          type="search"
          name="skill_search"
          label={t("search_label")}
          placeholder={t("search_placeholder")}
          value={filters.query}
          onChange={(query) => onFiltersChange({ query })}
        />
        <FilterMenuButton
          value={filters.category}
          options={categoryOptions}
          onChange={(category) => onFiltersChange({ category: category as SkillListFilters["category"] })}
          format={(value) => t("filter.category_value", { value })}
          menuLabel={t("filter.category_menu")}
          active={filters.category !== "all"}
          testId="skills-category-filter"
        />
        <FilterMenuButton
          value={filters.state}
          options={stateOptions}
          onChange={(state) => onFiltersChange({ state: state as SkillListFilters["state"] })}
          format={(value) => t("filter.state_value", { value })}
          menuLabel={t("filter.state_menu")}
          active={filters.state !== "all"}
          testId="skills-state-filter"
        />
        {storage && storageText ? (
          <div className={styles.storage} data-testid="skills-storage">
            <span className={styles.storageText}>{storageText}</span>
            <Meter
              className={styles.storageMeter}
              value={storage.used_bytes}
              max={storage.max_bytes}
              level={storageLevel(storage)}
              label={t("storage.label")}
              valueText={storageText}
            />
          </div>
        ) : null}
      </div>
      <ActiveFilterChips
        filters={[
          ...(filters.query.trim()
            ? [{ key: "q", label: t("filter.chip_search", { value: filters.query.trim() }), onRemove: () => onFiltersChange({ query: "" }) }]
            : []),
          ...(filters.category !== "all"
            ? [{ key: "category", label: t("filter.category_value", { value: labelOf(categoryOptions, filters.category) }), onRemove: () => onFiltersChange({ category: "all" }) }]
            : []),
          ...(filters.state !== "all"
            ? [{ key: "state", label: t("filter.state_value", { value: labelOf(stateOptions, filters.state) }), onRemove: () => onFiltersChange({ state: "all" }) }]
            : []),
        ]}
        onClearAll={clearFilters}
      />

      {shownCount === 0 && filtering ? (
        <EmptyState
          kind="no-match"
          layout="list"
          title={t("no_match_title")}
          body={t("no_match_body")}
          primaryAction={{ label: t("clear_filters"), onClick: clearFilters }}
          data-testid="skills-no-match"
        />
      ) : phone ? (
        shownGroups.map((group) => (
          <section key={group.key} aria-label={groupName(group.key)} className={styles.phoneGroup} data-group={group.key}>
            <div className={styles.phoneHeading}>
              {groupHeading(group)}
              {isCollapsed(group.key) ? null : bulkButtons(group)}
            </div>
            {isCollapsed(group.key) ? null : group.key === "mine" && group.rows.length === 0 ? (
              mineEmpty
            ) : (
              segments(group).map((segment) => (
                <Fragment key={segment.key}>
                  {segment.label ? <p className={styles.segmentLabel}>{segment.label}</p> : null}
                  <ListRows label={segment.label ?? groupName(group.key)}>
                    {segment.rows.map((row) => (
                      <ListRow
                        key={row.key}
                        title={<span className={styles.titleLine}>{skillRowTitle(row)}{badges(row)}</span>}
                        subtitle={rowSubtitle(row) || undefined}
                        meta={usageCell(row) ?? undefined}
                        status={switchCell(row)}
                        actions={actionsCell(row) ?? undefined}
                        onOpen={() => onOpen(row)}
                        openLabel={skillRowTitle(row)}
                        muted={!row.enabled && !(row.kind === "skill" && row.readOnly)}
                      />
                    ))}
                  </ListRows>
                </Fragment>
              ))
            )}
          </section>
        ))
      ) : (
        <Table label={t("list_label")} className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t("col_skill")}</th>
              <th scope="col" className={styles.usageCol}>{t("col_usage")}</th>
              <th scope="col" className={styles.switchCol}>{t("col_switch")}</th>
              <th scope="col" className="ui-table-actions">
                <span className="sr-only">{t("col_actions")}</span>
              </th>
            </tr>
          </thead>
          {shownGroups.map((group) => (
            <tbody key={group.key} aria-label={groupName(group.key)} data-group={group.key}>
              <TableGroupRow
                colSpan={columnCount}
                title={groupName(group.key)}
                count={groupCount(group)}
                note={groupHint(group.key)}
                actions={isCollapsed(group.key) ? null : bulkButtons(group)}
                open={!isCollapsed(group.key)}
                onOpenChange={(open) => onCollapsedChange(group.key, !open)}
              />
              {isCollapsed(group.key) ? null : group.key === "mine" && group.rows.length === 0 ? (
                <TableRow>
                  <td colSpan={columnCount}>{mineEmpty}</td>
                </TableRow>
              ) : (
                segments(group).map((segment) => (
                  <Fragment key={segment.key}>
                    {segment.label ? (
                      <TableRow className={styles.segmentRow}>
                        <td colSpan={columnCount}>
                          <span className={styles.segmentLabel}>{segment.label}</span>
                          {segment.hint ? <span className={styles.groupHint}>{segment.hint}</span> : null}
                        </td>
                      </TableRow>
                    ) : null}
                    {segment.rows.map((row) => (
                      <TableRow key={row.key} onOpen={() => onOpen(row)} className={rowClass(row)}>
                        <td className={styles.nameCell}>
                          <button type="button" className={styles.open} onClick={() => onOpen(row)}>
                            {nameContent(row)}
                          </button>
                        </td>
                        <td className={styles.usageCol}>{usageCell(row)}</td>
                        <td className={styles.switchCol}>{switchCell(row)}</td>
                        <TableActionsCell>{actionsCell(row)}</TableActionsCell>
                      </TableRow>
                    ))}
                  </Fragment>
                ))
              )}
            </tbody>
          ))}
        </Table>
      )}
    </section>
  );
}
