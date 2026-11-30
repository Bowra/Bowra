"use client";

import { useEffect, useRef } from "react";

/** The parts of the Navigation API used here; TypeScript's DOM library does not describe it yet. */
interface TraverseNavigateEvent extends Event {
  readonly navigationType: "push" | "replace" | "reload" | "traverse";
  readonly destination: { readonly key: string; readonly sameDocument: boolean };
}
interface HistoryNavigation extends EventTarget {
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
}

/**
 * Back and Forward (the browser buttons, a mouse button, a swipe, the phone's back gesture) move through history
 * without the app's navigation event, so an editor's unsaved changes went with them: on 116 (1.7.100) Back from the
 * Word editor closed it and the edit was gone without a word. While `active`, such a move within the page is held
 * before the page changes, `confirm` asks, and only a confirmed leave goes on to where the person was heading.
 *
 * The Navigation API's `navigate` event is the only one that comes before the move: `popstate` arrives after the URL
 * changed, and on `window` listeners run in the order they were added, so the router's and the workbench's own
 * listeners would act first. Without that API (older browsers) nothing is held, as before.
 */
export function useHistoryLeaveGuard(active: boolean, confirm: () => Promise<boolean>) {
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  useEffect(() => {
    const navigation = (window as Window & { navigation?: HistoryNavigation }).navigation;
    if (!active || !navigation) return;
    let asking = false;
    let passing = false;
    const onNavigate = (event: Event) => {
      const { navigationType, destination } = event as TraverseNavigateEvent;
      // A reload or another page asks through beforeunload, and the app's own links through its navigation guard.
      // A browser may refuse to hold a move (Back pressed again without touching the page): it then goes ahead.
      if (passing || navigationType !== "traverse" || !destination.sameDocument || !event.cancelable) return;
      event.preventDefault();
      if (asking) return;
      asking = true;
      void confirmRef.current().then((leave) => {
        asking = false;
        if (!leave) return;
        passing = true;
        const moved = navigation.traverseTo(destination.key);
        // The entry may be gone by now (history changed meanwhile): the person stays, with the edits discarded.
        moved.committed.catch(() => undefined);
        moved.finished.catch(() => undefined);
      });
    };
    navigation.addEventListener("navigate", onNavigate);
    return () => navigation.removeEventListener("navigate", onNavigate);
  }, [active]);
}
