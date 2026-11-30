"use client";

/**
 * The Canvas Agent editor's unsaved fields, as the trial chat needs them live (trial-tech-design §7, canvas ⑪):
 * the hint above the composer and the Send button's name say whether sending will save first. With them, why the
 * editor's input can't be saved yet (its 「还不能保存」 reason), so the hint names that instead of promising a save
 * (116 pass 2, G8). The hosted editor reports; the chat subscribes. In-memory only, keyed by Agent.
 */

import { useSyncExternalStore } from "react";

import type { DraftFieldKey } from "@/lib/agent-trial";

const EMPTY: readonly DraftFieldKey[] = [];
const fields = new Map<string, readonly DraftFieldKey[]>();
const blocked = new Map<string, string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function reportTrialEditorDirtyFields(agentId: string, value: readonly DraftFieldKey[]): void {
  const previous = fields.get(agentId) ?? EMPTY;
  if (previous.length === value.length && previous.every((field, index) => field === value[index])) return;
  if (value.length) fields.set(agentId, [...value]);
  else fields.delete(agentId);
  notify();
}

export function readTrialEditorDirtyFields(agentId: string | null | undefined): readonly DraftFieldKey[] {
  return agentId ? fields.get(agentId) ?? EMPTY : EMPTY;
}

export function useTrialEditorDirtyFields(agentId: string | null | undefined): readonly DraftFieldKey[] {
  return useSyncExternalStore(subscribe, () => readTrialEditorDirtyFields(agentId), () => EMPTY);
}

/** `problem`: the editor's own reason its input can't be saved; null once it can. */
export function reportTrialEditorSaveBlocked(agentId: string, problem: string | null): void {
  const next = problem?.trim() || null;
  if ((blocked.get(agentId) ?? null) === next) return;
  if (next) blocked.set(agentId, next);
  else blocked.delete(agentId);
  notify();
}

export function readTrialEditorSaveBlocked(agentId: string | null | undefined): string | null {
  return agentId ? blocked.get(agentId) ?? null : null;
}

export function useTrialEditorSaveBlocked(agentId: string | null | undefined): string | null {
  return useSyncExternalStore(subscribe, () => readTrialEditorSaveBlocked(agentId), () => null);
}
