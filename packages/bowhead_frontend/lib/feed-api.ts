/**
 * 动态 (FEATURE_HOME_FEED): what happened recently in the reader's space and team.
 * docs/sprints/home-feed-2026-12-11/tech-design.md §5 and §9.4.
 */
import { apiJson } from "./api-client";

export type FeedKind =
  | "scheduled_run"
  | "scheduled_alert"
  | "shared_to_you"
  | "agent_new_version"
  | "space_files"
  | "kb_shared_to_space"
  | "team_agent_or_skill"
  | "team_tool"
  | "member_joined";

export type FeedFilter = "all" | "mine" | "capabilities" | "files" | "people";
export const FEED_FILTERS: readonly FeedFilter[] = ["all", "mine", "capabilities", "files", "people"];

export type FeedWhyCode = "your_task" | "shared_with_you" | "used_agent" | "in_space" | "shared_to_space" | "team_available" | "in_team";

export interface FeedCard {
  key: string;
  kind: FeedKind;
  occurred_at: string;
  actor: { id: string; name: string } | null;
  count: number;
  object: { kind: string; id: string; label: string; names: string[] };
  params: Record<string, string | number>;
  why: { code: FeedWhyCode; params: Record<string, string | number> };
  action: {
    /** `prefill` fills the Home composer; `open` opens `href`; `agent` starts using the Agent on Home. */
    kind: "prefill" | "open" | "agent";
    href: string | null;
    agent: { id: string; label: string } | null;
    /** Null with `source: "fixed"`: the page shows the kind's fixed label and message. */
    label: string | null;
    prompt: string | null;
    source: "model" | "fixed";
  } | null;
  followed: { session_id: string } | null;
}

export type FeedUnavailableReason = "file_deleted" | "left_space" | "share_revoked" | "not_found";

export interface FeedPage {
  version: "feed.v1";
  cards: FeedCard[];
  next_before: string | null;
  has_more: boolean;
  partial: FeedKind[];
  target: { key: string; status: "visible" | "unavailable"; reason: FeedUnavailableReason | null; space: string | null } | null;
  tz: string;
}

export interface FeedRail {
  space: string;
  week: { filter: Exclude<FeedFilter, "all">; count: number }[];
  team_popular: { agent_id: string; name: string; people: number }[];
  yours: { agents: number; uses: number; eval_runs: number; coach_proposals: number } | null;
}

function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** The 动态 page loaded through one card, scrolled to it and highlighted (FR30). */
export function feedItemHref(key: string): string {
  return `/feed/?item=${encodeURIComponent(key)}`;
}

export function isFeedFilter(value: string | null | undefined): value is FeedFilter {
  return FEED_FILTERS.includes(value as FeedFilter);
}

export async function fetchFeed(
  params: { workspaceId: string; filter: FeedFilter; locale: string; before?: string | null; until?: string | null },
  signal?: AbortSignal,
): Promise<FeedPage> {
  const query = new URLSearchParams({ workspace_id: params.workspaceId, filter: params.filter, locale: params.locale });
  if (params.before) query.set("before", params.before);
  if (params.until) query.set("until", params.until);
  const tz = browserTimeZone();
  if (tz) query.set("tz", tz);
  const result = await apiJson<FeedPage>(`/api/v1/feed?${query.toString()}`, { signal });
  return { ...result, cards: Array.isArray(result?.cards) ? result.cards : [], partial: Array.isArray(result?.partial) ? result.partial : [] };
}

export async function fetchFeedRail(workspaceId: string, signal?: AbortSignal): Promise<FeedRail> {
  const query = new URLSearchParams({ workspace_id: workspaceId });
  const tz = browserTimeZone();
  if (tz) query.set("tz", tz);
  return apiJson<FeedRail>(`/api/v1/feed/rail?${query.toString()}`, { signal });
}
