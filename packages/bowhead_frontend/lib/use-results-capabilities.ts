"use client";

import { useEffect, useSyncExternalStore } from "react";

import { appFetch } from "@/lib/base-path";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";

const REFRESH_INTERVAL_MS = 60_000;
const LOAD_DEADLINE_MS = 10_000;
const FAILURE_RETRY_DELAYS_MS = [5_000, 10_000, 20_000] as const;

export type ResultsCapabilities = {
  completeList: boolean;
  scaleNav: boolean;
  interactiveHtml?: boolean;
  contentSharing?: boolean;
  sharingDisabled?: boolean;
  resolved: boolean;
  error: "unavailable" | "timeout" | "auth" | null;
};

const DISABLED_SNAPSHOT: ResultsCapabilities = {
  completeList: false,
  scaleNav: false,
  interactiveHtml: false,
  contentSharing: false,
  sharingDisabled: false,
  resolved: false,
  error: null,
};

let snapshot = DISABLED_SNAPSHOT;
let loadState: "idle" | "loading" | "loaded" = "idle";
let refreshTimer: number | null = null;
let activeScope: string | null = null;
let scopeCanLoad = false;
let activeRequest: AbortController | null = null;
let loadTimer: ReturnType<typeof setTimeout> | null = null;
let failureRetryTimer: ReturnType<typeof setTimeout> | null = null;
let failureRetryAttempt = 0;
const listeners = new Set<() => void>();

function publish(next: ResultsCapabilities): void {
  if (
    snapshot.completeList === next.completeList
    && snapshot.scaleNav === next.scaleNav
    && snapshot.interactiveHtml === next.interactiveHtml
    && snapshot.contentSharing === next.contentSharing
    && snapshot.sharingDisabled === next.sharingDisabled
    && snapshot.resolved === next.resolved
    && snapshot.error === next.error
  ) return;
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function parseCapabilities(value: unknown): ResultsCapabilities | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const dto = value as Record<string, unknown>;
  if (
    dto.dto_version !== 1
    || typeof dto.complete_list !== "boolean"
    || typeof dto.scale_nav !== "boolean"
    || dto.max_page_size !== 50
  ) return null;
  const sharing = typeof dto.content_sharing === "object" && dto.content_sharing !== null && !Array.isArray(dto.content_sharing)
    ? dto.content_sharing as Record<string, unknown> : null;
  return {
    contentSharing: sharing?.enabled === true && sharing.reason === null,
    sharingDisabled: sharing?.enabled === false && sharing.reason === "deployment_disabled",
    completeList: dto.complete_list,
    scaleNav: dto.complete_list && dto.scale_nav,
    interactiveHtml: dto.interactive_html === true,
    resolved: true,
    error: null,
  };
}

class CapabilityAuthError extends Error {}

async function capabilityResponse(path: string, signal: AbortSignal): Promise<Response> {
  const response = await appFetch(path, { cache: "no-store", signal });
  if (response.status === 401 || response.status === 403) throw new CapabilityAuthError();
  return response;
}

async function negotiateCapabilities(signal: AbortSignal): Promise<ResultsCapabilities> {
  const response = await capabilityResponse("/api/v1/results/capabilities", signal);
  if (!response.ok) throw new Error("capabilities unavailable");
  const negotiated = parseCapabilities(await response.json());
  if (!negotiated) throw new Error("invalid capabilities");
  return negotiated;
}

function cancelLoad(): void {
  const request = activeRequest;
  activeRequest = null;
  if (loadTimer !== null) clearTimeout(loadTimer);
  loadTimer = null;
  loadState = "idle";
  request?.abort();
}

function publishFailure(error: NonNullable<ResultsCapabilities["error"]>): void {
  if (error === "auth" || !snapshot.resolved) {
    publish({ ...DISABLED_SNAPSHOT, error });
  } else {
    // Retain the Results shell on transient failures, but do not retain
    // permission to expand sharing without current capability evidence.
    publish({ ...snapshot, contentSharing: false, sharingDisabled: false });
  }
}

function cancelFailureRetry(resetAttempt: boolean): void {
  if (failureRetryTimer !== null) clearTimeout(failureRetryTimer);
  failureRetryTimer = null;
  if (resetAttempt) failureRetryAttempt = 0;
}

function scheduleFailureRetry(): void {
  if (
    typeof window === "undefined"
    || !scopeCanLoad
    || listeners.size === 0
    || failureRetryTimer !== null
  ) return;
  const delay = FAILURE_RETRY_DELAYS_MS[failureRetryAttempt];
  if (delay === undefined) return;
  failureRetryAttempt += 1;
  failureRetryTimer = setTimeout(() => {
    failureRetryTimer = null;
    refreshWhenVisible();
  }, delay);
}

async function ensureLoaded(force = false): Promise<void> {
  if (!scopeCanLoad) return;
  if (!force && loadState === "loaded") return;
  if (loadState === "loading") return;
  cancelFailureRetry(false);
  loadState = "loading";
  if (!snapshot.resolved) publish(DISABLED_SNAPSHOT);
  const request = new AbortController();
  activeRequest = request;
  loadTimer = setTimeout(() => {
    if (activeRequest !== request) return;
    cancelLoad();
    loadState = "loaded";
    publishFailure("timeout");
    scheduleFailureRetry();
  }, LOAD_DEADLINE_MS);
  try {
    const next = await negotiateCapabilities(request.signal);
    if (activeRequest === request) {
      failureRetryAttempt = 0;
      publish(next);
    }
  } catch (error) {
    if (activeRequest === request) {
      const failure = error instanceof CapabilityAuthError ? "auth" : "unavailable";
      publishFailure(failure);
      if (failure !== "auth") scheduleFailureRetry();
    }
  } finally {
    if (activeRequest === request) {
      if (loadTimer !== null) clearTimeout(loadTimer);
      loadTimer = null;
      activeRequest = null;
      loadState = "loaded";
    }
  }
}

export function retryResultsCapabilities(): Promise<void> {
  return ensureLoaded(true);
}

function refreshWhenVisible(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  void ensureLoaded(true);
}

function startRuntimeRefresh(): void {
  if (typeof window === "undefined" || refreshTimer !== null) return;
  refreshTimer = window.setInterval(refreshWhenVisible, REFRESH_INTERVAL_MS);
  window.addEventListener("focus", refreshWhenVisible);
  document.addEventListener("visibilitychange", refreshWhenVisible);
}

function stopRuntimeRefresh(): void {
  if (typeof window === "undefined") return;
  if (refreshTimer !== null) {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }
  cancelFailureRetry(false);
  if (!snapshot.resolved) cancelLoad();
  window.removeEventListener("focus", refreshWhenVisible);
  document.removeEventListener("visibilitychange", refreshWhenVisible);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) startRuntimeRefresh();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopRuntimeRefresh();
  };
}

function useScopedSnapshot() {
  const auth = useOptionalAuthSession();
  const scope = auth
    ? JSON.stringify([auth.status, auth.me?.id, auth.me?.team_id, auth.me?.auth_session_generation])
    : "standalone";
  // Mask a previous principal's snapshot during render, before effects have
  // had a chance to abort/reload the shared request.
  const value = useSyncExternalStore(
    subscribe,
    () => activeScope === scope ? snapshot : DISABLED_SNAPSHOT,
    () => DISABLED_SNAPSHOT,
  );
  return { value, scope, auth };
}

export function useResultsCapabilities(): ResultsCapabilities {
  const { value, scope, auth } = useScopedSnapshot();
  const canLoad = !auth || auth.status === "authenticated";
  const revalidateAuth = auth?.revalidateCapabilities;
  useEffect(() => {
    if (activeScope !== scope) {
      cancelLoad();
      cancelFailureRetry(true);
      activeScope = scope;
      publish(DISABLED_SNAPSHOT);
    }
    scopeCanLoad = canLoad;
    if (canLoad) void ensureLoaded();
  }, [canLoad, scope]);
  useEffect(() => {
    if (value.error === "auth") void revalidateAuth?.();
  }, [revalidateAuth, value.error]);
  return value;
}

export function useResultsCapabilitiesSnapshot(): ResultsCapabilities {
  return useScopedSnapshot().value;
}

export function resetResultsCapabilitiesForTests(): void {
  stopRuntimeRefresh();
  cancelLoad();
  cancelFailureRetry(true);
  activeScope = null;
  scopeCanLoad = false;
  snapshot = DISABLED_SNAPSHOT;
  loadState = "idle";
  listeners.clear();
}
