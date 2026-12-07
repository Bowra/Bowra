/**
 * A `next/navigation` `useSearchParams` for tests that follows `window.location`, as the App Router does: pages that
 * write their address with `history.pushState` / `replaceState` (the Skills and Tools pages) re-render with the new
 * parameters, and so do Back and Forward (`popstate`).
 *
 *   vi.mock("next/navigation", async () => (await import("@/__tests__/helpers/location-search-params")).navigationMock());
 *
 * Call `followHistoryWrites()` in `beforeEach` and the returned function in `afterEach`.
 */
import { useMemo, useSyncExternalStore } from "react";

const CHANGE = "test:location-change";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

export function useLocationSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function navigationMock() {
  return { useSearchParams: useLocationSearchParams, useRouter: () => ({ push: () => undefined, replace: () => undefined }) };
}

/** Makes `history.pushState` / `replaceState` notify `useLocationSearchParams`; returns the undo. */
export function followHistoryWrites(): () => void {
  const { pushState, replaceState } = window.history;
  window.history.pushState = function (...args: Parameters<History["pushState"]>) {
    pushState.apply(this, args);
    window.dispatchEvent(new Event(CHANGE));
  };
  window.history.replaceState = function (...args: Parameters<History["replaceState"]>) {
    replaceState.apply(this, args);
    window.dispatchEvent(new Event(CHANGE));
  };
  return () => {
    window.history.pushState = pushState;
    window.history.replaceState = replaceState;
  };
}
