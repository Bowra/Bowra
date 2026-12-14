/**
 * Home timeline (FEATURE_HOME_TIMELINE): up to three next steps from the person's own records.
 * docs/sprints/home-feed-2026-12-11/tech-design.md §4 and §9.4.
 */
import { apiJson } from "./api-client";
import type { AttachmentRef } from "./types";

export type HomeTimelineItemType =
  | "scheduled_result"
  | "shared_to_you"
  | "agent_new_version"
  | "space_files"
  | "repeat_task"
  | "continue_output";

export type HomeTimelineFactCode =
  | "scheduled_result"
  | "shared_file"
  | "shared_report"
  | "agent_new_version"
  | "space_files"
  | "repeat_task"
  | "continue_output";

export interface HomeTimelineItem {
  key: string;
  type: HomeTimelineItemType;
  occurred_at: string;
  fact: { code: HomeTimelineFactCode; params: Record<string, string | number> };
  action: {
    /** `open`: a shared page or report, opened at `href`; its recipient cannot put it into the composer. */
    kind: "prefill" | "open";
    href?: string | null;
    /** Null with `source: "fixed"`: the page shows the type's fixed label and prompt. */
    label: string | null;
    prompt: string | null;
    attachments: AttachmentRef[];
    agent: { id: string; label: string } | null;
    source: "model" | "fixed";
  };
  feed_key: string | null;
  state: "clicked" | null;
}

/** The last line (FR8): this week's other 动态 cards, the newest two by name. Null while 动态 is off. */
export interface HomeTimelineMore {
  count: number;
  named: { key: string; label: string }[];
}

export interface HomeTimeline {
  version: "home.timeline.v1";
  items: HomeTimelineItem[];
  more: HomeTimelineMore | null;
  model: "written" | "fixed" | "unavailable";
  tz: string;
}

export type HomeTimelineAction = "click" | "done" | "dismiss" | "undo_dismiss";

function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export async function fetchHomeTimeline(workspaceId: string, locale: string, signal?: AbortSignal): Promise<HomeTimeline> {
  const query = new URLSearchParams({ workspace_id: workspaceId, locale });
  const tz = browserTimeZone();
  if (tz) query.set("tz", tz);
  const result = await apiJson<HomeTimeline>(`/api/v1/home/timeline?${query.toString()}`, { signal });
  const more = result?.more && typeof result.more.count === "number" && Array.isArray(result.more.named) ? result.more : null;
  return { ...result, items: Array.isArray(result?.items) ? result.items : [], more };
}

export async function postHomeTimelineAction(body: {
  key: string;
  action: HomeTimelineAction;
  session_id?: string | null;
  turn_id?: string | null;
  /** `feed`: a 动态 card filled the composer (FR28). */
  origin?: "home" | "feed";
}): Promise<void> {
  await apiJson<unknown>("/api/v1/home/timeline/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
