"use client";

/**
 * The settings head slot (DESIGN.md "Settings page head"): how a page inside `SettingsShell` adds its state-dependent
 * actions, meta and description to the route-level `SettingsPageHeader`. It imports only React, so components reused
 * outside settings (the Canvas plugin editor) can use the slot without loading the settings shell or the app shell; outside
 * a host the slot does nothing. `settings-shell.tsx` and `page-frame.tsx` re-export these names.
 */

import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

/**
 * What `SettingsShell` adds to its route-level head: the resource return link (before `crumb`), and the actions (after
 * `primary`), meta (after `meta`) and description (in place of `description`) that the page supplies through
 * `useSettingsHeaderSlot`. The shell provides it only around its `header`, so heads that pages draw themselves are
 * unaffected.
 */
export interface SettingsHeaderAdditions {
  crumb?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  /** Replaces the route head's description; `null` removes it, `undefined` keeps it. */
  description?: ReactNode;
}

export const SettingsHeaderAdditionsContext = createContext<SettingsHeaderAdditions | null>(null);

/** Head content a page supplies to the route-level settings head. */
export interface SettingsHeaderSlotContent {
  /** Head actions in the head's order (⋯ · secondary · primary); drawn after any the route's head already has. */
  actions?: ReactNode;
  /** Badges or state, drawn after the route head's own meta. */
  meta?: ReactNode;
  /**
   * The description when it depends on the page's state: it replaces the route head's description, and `null` removes
   * it (the License page where the provider manages the license). Leave it out to keep the route's description.
   */
  description?: ReactNode;
}

const SettingsHeaderSlotContext = createContext<((content: SettingsHeaderSlotContent | null) => void) | null>(null);

/**
 * Puts a page's own head actions, meta and description in the route-level settings head (`SettingsShell` `header`). The
 * route keeps the title, so the head stays through the role check and when access is denied, while what depends on the
 * page's state (what the caller may do, a count, whether a feature is available here) comes from the page once it
 * renders, and leaves when it unmounts. Outside `SettingsShell`, or when the shell has no `header`, it does nothing.
 */
export function useSettingsHeaderSlot({ actions, meta, description }: SettingsHeaderSlotContent): void {
  const setSlot = useContext(SettingsHeaderSlotContext);
  // Every render hands the latest nodes up before paint; only the head re-renders, not the page.
  useLayoutEffect(() => {
    setSlot?.({ actions, meta, description });
  });
  useLayoutEffect(() => () => setSlot?.(null), [setSlot]);
}

/** `useSettingsHeaderSlot` as an element, for a page that prefers to write it where its head used to be. */
export function SettingsHeaderSlot(props: SettingsHeaderSlotContent) {
  useSettingsHeaderSlot(props);
  return null;
}

/**
 * Draws `header` with `crumb` and the slot content a page in `children` supplies, then `children`. SettingsShell uses it
 * around its gate; tests of a page that fills the slot can use it as a light shell.
 */
export function SettingsHeaderHost({
  header,
  crumb,
  children,
}: {
  header?: ReactNode;
  crumb?: ReactNode;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<SettingsHeaderSlotContent | null>(null);
  const additions = useMemo<SettingsHeaderAdditions>(
    () => ({ crumb, actions: slot?.actions, meta: slot?.meta, description: slot?.description }),
    [crumb, slot],
  );
  if (!header) return <>{children}</>;
  return (
    <>
      <SettingsHeaderAdditionsContext.Provider value={additions}>{header}</SettingsHeaderAdditionsContext.Provider>
      {/* setSlot is stable, so filling the slot re-renders the head only, never the page. */}
      <SettingsHeaderSlotContext.Provider value={setSlot}>{children}</SettingsHeaderSlotContext.Provider>
    </>
  );
}
