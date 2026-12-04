"use client";

/**
 * Marketplace list view (平铺 / 列表): the same catalog as the cards, one row per Agent in the shared table, with
 * `ListRows` on phones. The cards stay the default; the reader's choice is remembered in this browser only.
 */

import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { useTranslations } from "next-intl";
import { LayoutGrid as LucideLayoutGrid, List as LucideList } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { AlertTriangle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ListRow, ListRows } from "@/components/ui/list-rows";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { Table, TableActionsCell, TableRow, type TableColumnWidth } from "@/components/ui/table";
import type { AgentCatalogItem } from "@/lib/agents-api";
import { appPath } from "@/lib/base-path";
import { useAppRouter } from "@/lib/use-app-router";
import { useAgentListingText } from "./agent-listing-text";
import { useAgentMark } from "./agent-mark";
import {
  LimitedNote,
  ReasonChip,
  ReasonLine,
  reasonText,
  useAvailabilityReason,
  useLimitedAvailability,
} from "./availability-reason";
import { useCapabilityLabel } from "./capability-label";

export type MarketplaceView = "grid" | "list";

export const MARKETPLACE_VIEW_STORAGE_KEY = "bowhead.agents_marketplace_view.v1";

function isMarketplaceView(value: unknown): value is MarketplaceView {
  return value === "grid" || value === "list";
}

/**
 * The reader's 平铺 / 列表 choice, kept in this browser. Read after mount so the first frame matches the static page;
 * storage that is unavailable (private mode, blocked site data) just means the cards.
 */
export function useMarketplaceView(): [MarketplaceView, (view: MarketplaceView) => void] {
  const [view, setViewState] = useState<MarketplaceView>("grid");
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(MARKETPLACE_VIEW_STORAGE_KEY);
      if (isMarketplaceView(stored)) setViewState(stored);
    } catch {
      // Storage is an optional device preference.
    }
  }, []);
  const setView = useCallback((next: MarketplaceView) => {
    setViewState(next);
    try {
      window.localStorage.setItem(MARKETPLACE_VIEW_STORAGE_KEY, next);
    } catch {
      // Storage is an optional device preference.
    }
  }, []);
  return [view, setView];
}

/** Recommended Agents first (in the collection's order), then the rest in the catalog order, each Agent once. */
export function recommendedFirst(
  items: readonly AgentCatalogItem[],
  recommendedIds: readonly string[],
): AgentCatalogItem[] {
  const byId = new Map<string, AgentCatalogItem>();
  for (const item of items) if (!byId.has(item.agent_id)) byId.set(item.agent_id, item);
  const ordered: AgentCatalogItem[] = [];
  const placed = new Set<string>();
  for (const id of [...recommendedIds, ...byId.keys()]) {
    const item = byId.get(id);
    if (!item || placed.has(id)) continue;
    placed.add(id);
    ordered.push(item);
  }
  return ordered;
}

export function MarketplaceViewToggle({
  value,
  onChange,
}: {
  value: MarketplaceView;
  onChange: (view: MarketplaceView) => void;
}) {
  const t = useTranslations("agents_marketplace");
  return (
    <SegmentedControl className="am-view-toggle" aria-label={t("view_mode_label")} value={value} onValueChange={onChange}>
      <Segment value="grid">
        <LucideGlyph icon={LucideLayoutGrid} size={14} aria-hidden="true" />
        {t("view_mode_grid")}
      </Segment>
      <Segment value="list">
        <LucideGlyph icon={LucideList} size={14} aria-hidden="true" />
        {t("view_mode_list")}
      </Segment>
    </SegmentedControl>
  );
}

/** The card's status chip: one set and wording for cards, table rows and phone rows. */
export function StatusPill({ item }: { item: AgentCatalogItem }) {
  const t = useTranslations("agents_marketplace");
  const reason = useAvailabilityReason(item);
  const status = item.assignment.status;
  // Every built-in is included, so that label tells nothing apart; a built-in that cannot run keeps its reason chip.
  if (status === "system_required") return reason && reason.code !== "not_hired" ? <ReasonChip view={reason} /> : null;
  // A hire that cannot run says so; not hired / turned off keep their own labels and buttons.
  // Not on it yet: the chip only where there is no Hire button next to it to contradict.
  const onIt = status === "active" || status === "access_revoked";
  if (reason && reason.code !== "not_hired" && (onIt || ((status === "not_hired" || status === "removed") && !item.actions.hire))) return <ReasonChip view={reason} />;
  if (status === "active") return <span className="am-status am-status-active">{t("hired")}</span>;
  if (status === "personal_disabled") return <span className="am-status">{t("paused")}</span>;
  if (status === "access_revoked") return <span className="am-status am-status-warning">{t("access_changed")}</span>;
  return null;
}

const RISK_EFFECT_KEYS = {
  medium: "listing_risk_medium",
  high: "listing_risk_high",
  unknown: "listing_risk_unknown",
} as const;

/**
 * The effect sentence for a team Agent whose risk is medium, high or unknown; null for low risk and built-ins
 * (every built-in is system managed, so the line would be the same on each).
 */
export function riskEffectKey(item: AgentCatalogItem): (typeof RISK_EFFECT_KEYS)[keyof typeof RISK_EFFECT_KEYS] | null {
  if (item.source.kind === "system") return null;
  return Object.hasOwn(RISK_EFFECT_KEYS, item.risk.level) ? RISK_EFFECT_KEYS[item.risk.level as keyof typeof RISK_EFFECT_KEYS] : null;
}

/** The risk effect sentence with a warning icon, or nothing when the risk tells nothing apart. */
export function RiskEffect({ item }: { item: AgentCatalogItem }) {
  const t = useTranslations("agents_marketplace");
  const key = riskEffectKey(item);
  if (!key) return null;
  return (
    <span className="am-risk am-risk-effect" data-risk={item.risk.level}>
      <AlertTriangle size={14} aria-hidden="true" />
      <span>{t(key)}</span>
    </span>
  );
}

type RowHandlers = {
  onHire: (item: AgentCatalogItem) => void;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
};

function detailPath(item: AgentCatalogItem): string {
  return `/agents/detail/?id=${encodeURIComponent(item.agent_id)}`;
}

function useProviderLabel() {
  const t = useTranslations("agents_marketplace");
  return useCallback((item: AgentCatalogItem) => (
    item.source.kind === "system"
      ? t("by_bowhead")
      : t("by_creator", { name: item.source.owner_label ?? t("team_member") })
  ), [t]);
}

function ListMark({ name }: { name: string }) {
  const mark = useAgentMark(name);
  return <span className="am-market-list-mark" aria-hidden="true">{mark}</span>;
}

/** Up to two capability chips, then "+N" for the rest (the detail page lists every capability). */
const LIST_CAPABILITY_LIMIT = 2;

function ListCapabilities({ item }: { item: AgentCatalogItem }) {
  const t = useTranslations("agents_marketplace");
  const capabilityLabel = useCapabilityLabel();
  if (!item.capabilities.length) return <span className="am-market-list-meta">—</span>;
  const shown = item.capabilities.slice(0, LIST_CAPABILITY_LIMIT);
  const hidden = item.capabilities.slice(LIST_CAPABILITY_LIMIT);
  return (
    <div className="am-market-list-caps">
      {shown.map((capability) => {
        const label = capabilityLabel(capability);
        return (
          <span key={capability.id} className="am-capability-chip" title={label}>
            <span className="am-capability-chip-label">{label}</span>
            {capability.verification_status === "derived_unverified" ? <small>{t("capability_pending_review")}</small> : null}
          </span>
        );
      })}
      {hidden.length ? (
        <span className="am-market-list-more" title={hidden.map((capability) => capabilityLabel(capability)).join(" · ")}>
          <span aria-hidden="true">+{hidden.length}</span>
          <span className="sr-only">{t("capability_more_label", { count: hidden.length })}</span>
        </span>
      ) : null}
    </div>
  );
}

/** The card's status chip, and the card's reason or limited line under it when there is one. */
function ListStatus({ item }: { item: AgentCatalogItem }) {
  const reason = useAvailabilityReason(item);
  const limited = useLimitedAvailability(item);
  // "Hire to use" would sit on every row; the Hire button already says it.
  const showReason = reason !== null && reason.code !== "not_hired";
  return (
    <div className="am-market-list-status">
      <StatusPill item={item} />
      {showReason ? <ReasonLine view={reason} className="am-management-reason" /> : limited ? <LimitedNote view={limited} className="am-management-reason" /> : null}
    </div>
  );
}

/** One button per row: Hire (secondary; the page keeps one primary) when the Agent can be hired, otherwise View. */
function ListAction({ item, pending, onHire, onNavigate }: RowHandlers & { item: AgentCatalogItem; pending: boolean }) {
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  const { displayName } = useAgentListingText();
  const name = displayName(item);
  const path = detailPath(item);
  if (item.actions.hire) {
    return (
      <Button
        variant="secondary"
        size="sm"
        className="am-market-list-hire"
        disabled={pending}
        aria-label={pending ? undefined : tList("hire_named", { name })}
        onClick={() => onHire(item)}
      >
        {pending ? t("hiring") : t("hire")}
      </Button>
    );
  }
  return (
    <a
      className="settings-button settings-button--secondary settings-button--sm am-detail-link"
      href={appPath(path)}
      onClick={(event) => onNavigate(event, path)}
      // The row opens the same details under "查看 X"; this copy is for the pointer only (one keyboard stop per row).
      tabIndex={-1}
      aria-hidden="true"
    >
      {t("view_short")}
    </a>
  );
}

function MarketplaceTableRow({
  item,
  pending,
  showRisk,
  showTags,
  onHire,
  onNavigate,
}: RowHandlers & { item: AgentCatalogItem; pending: boolean; showRisk: boolean; showTags: boolean }) {
  const { displayName, summary } = useAgentListingText();
  const provider = useProviderLabel();
  const name = displayName(item);
  const text = summary(item);
  const path = detailPath(item);
  const tags = (item.facets.team_tags ?? []).slice(0, 3).map((tagValue) => tagValue.label);
  return (
    <TableRow href={path} data-agent-id={item.agent_id}>
      <td>
        <div className="am-market-list-identity">
          <ListMark name={name} />
          <div className="am-market-list-copy">
            <p className="am-market-list-title">
              <a className="am-market-list-name" href={appPath(path)} onClick={(event) => onNavigate(event, path)}>{name}</a>
              <span className="am-market-list-by"> · {provider(item)}</span>
            </p>
            {text ? <p className="am-market-list-summary" title={text}>{text}</p> : null}
          </div>
        </div>
      </td>
      <td><ListCapabilities item={item} /></td>
      {showTags ? <td><span className="am-market-list-meta">{tags.length ? tags.join(" · ") : "—"}</span></td> : null}
      {showRisk ? <td><RiskEffect item={item} /></td> : null}
      <td><ListStatus item={item} /></td>
      <TableActionsCell>
        <ListAction item={item} pending={pending} onHire={onHire} onNavigate={onNavigate} />
      </TableActionsCell>
    </TableRow>
  );
}

function MarketplacePhoneRow({ item, pending, onHire, onNavigate }: RowHandlers & { item: AgentCatalogItem; pending: boolean }) {
  const t = useTranslations("agents_marketplace");
  const router = useAppRouter();
  const { displayName, summary } = useAgentListingText();
  const provider = useProviderLabel();
  const reason = useAvailabilityReason(item);
  const limited = useLimitedAvailability(item);
  const name = displayName(item);
  const riskKey = riskEffectKey(item);
  const meta = [
    provider(item),
    riskKey ? t(riskKey) : null,
    reason && reason.code !== "not_hired"
      ? reasonText(t, reason.shortKey, reason.values)
      : limited
        ? `${t("limited_chip")} ${reasonText(t, limited.shortKey, limited.values)}`
        : null,
  ].filter(Boolean).join(" · ");
  return (
    <ListRow
      leading={<ListMark name={name} />}
      title={name}
      openLabel={t("view_agent", { name })}
      onOpen={() => router.push(detailPath(item))}
      subtitle={summary(item) || undefined}
      meta={meta}
      status={<StatusPill item={item} />}
      actions={<ListAction item={item} pending={pending} onHire={onHire} onNavigate={onNavigate} />}
    />
  );
}

/**
 * Name takes the rest; capabilities, team tags, risk, status and the one action keep their widths. Team tags and
 * risk are columns only when some row has a value for them.
 */
function listColumns(showTags: boolean, showRisk: boolean): TableColumnWidth[] {
  return [null, "15rem", ...(showTags ? ["8rem"] : []), ...(showRisk ? ["11rem"] : []), "8.5rem", "7.5rem"];
}

export function MarketplaceList({
  items,
  phone,
  busy,
  pendingId,
  onHire,
  onNavigate,
}: RowHandlers & {
  items: readonly AgentCatalogItem[];
  phone: boolean;
  busy: boolean;
  pendingId: string | null;
}) {
  const t = useTranslations("agents_marketplace");
  const label = t("all_agents");
  const showTags = items.some((item) => (item.facets.team_tags?.length ?? 0) > 0);
  const showRisk = items.some((item) => riskEffectKey(item) !== null);
  if (phone) {
    return (
      <ListRows label={label} className="am-market-list-rows">
        {items.map((item) => (
          <MarketplacePhoneRow key={item.agent_id} item={item} pending={pendingId === item.agent_id} onHire={onHire} onNavigate={onNavigate} />
        ))}
      </ListRows>
    );
  }
  return (
    <Table label={label} className="am-market-list-table" fixed columns={listColumns(showTags, showRisk)} aria-busy={busy || undefined}>
      <thead>
        <tr>
          <th scope="col">{t("list_col_agent")}</th>
          <th scope="col">{t("list_col_capabilities")}</th>
          {showTags ? <th scope="col">{t("taxonomy_team_tags")}</th> : null}
          {showRisk ? <th scope="col">{t("list_col_risk")}</th> : null}
          <th scope="col">{t("list_col_status")}</th>
          <th scope="col" className="ui-table-actions"><span className="sr-only">{t("list_col_actions")}</span></th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <MarketplaceTableRow key={item.agent_id} item={item} pending={pendingId === item.agent_id} showRisk={showRisk} showTags={showTags} onHire={onHire} onNavigate={onNavigate} />
        ))}
      </tbody>
    </Table>
  );
}

export function MarketplaceListSkeleton() {
  return (
    <div className="am-market-list-skeleton" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((value) => <div className="am-skeleton" key={value} />)}
    </div>
  );
}
