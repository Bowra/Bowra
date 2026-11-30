/**
 * The conversation the chat page shows, added to the sidebar list before `GET /sessions` lists it (the "streaming…"
 * entry of a new conversation). An Owner draft trial is never added: the server list keeps `origin='normal'` only, so
 * a trial row shown while the chat is open vanished on the next read (116 acceptance pass 2, G7). Trials are found
 * again from 试用记录 on the Agent's 测试用例 (trial-tech-design §5, TD2).
 */

import type { SessionGroup, SessionItem } from "@/lib/types";

export interface CurrentSessionTrialFacts {
  sessionId: string;
  /** The opened session's DTO says `origin: agent_trial` (a trial reopened or reloaded). */
  openedTrialSessionId: string | null;
  /** The trial chat on this page: `active` while it shows; `sessionId` null until its first message creates one. */
  trialChat: { active: boolean; sessionId: string | null };
}

/** Whether the conversation the page shows is an Owner draft trial, whether or not the trial switch is on. */
export function currentSessionIsTrial({ sessionId, openedTrialSessionId, trialChat }: CurrentSessionTrialFacts): boolean {
  if (openedTrialSessionId === sessionId) return true;
  // The first trial message creates the session the trial chat then binds; until then the new session is the trial's.
  return trialChat.active && (trialChat.sessionId === null || trialChat.sessionId === sessionId);
}

/** `groups` with `current` at the top of TODAY when no group lists it yet; trials and listed sessions are left as they are. */
export function withCurrentSession(groups: SessionGroup[], current: { item: SessionItem; trial: boolean } | null): SessionGroup[] {
  if (!current || current.trial) return groups;
  const { item } = current;
  if (groups.some((group) => group.items.some((listed) => listed.id === item.id))) return groups;
  if (groups.some((group) => group.id === "today")) {
    return groups.map((group) => (group.id === "today" ? { ...group, items: [item, ...group.items] } : group));
  }
  return [{ id: "today", label: "TODAY", items: [item] }, ...groups];
}
