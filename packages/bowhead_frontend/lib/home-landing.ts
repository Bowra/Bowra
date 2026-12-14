"use client";

/**
 * The start-page pin (home-feed PRD FR1–FR4, tech design §1 "How the pin lands").
 *
 * With FEATURE_HOME_FEED the sidebar shows 首页 and 动态, each with a pin; the account setting
 * `home_landing_page` says which one a browser tab opens first. The pin is applied once per tab and sign-in, on
 * the first app page: a bare `/` becomes `/feed/` when 动态 is pinned. Links to `/` with a query, a pending
 * composer handoff and every later navigation in the tab keep opening 首页 (D1), so no sign-in path changes.
 */

import { useCallback, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import { setUserSetting } from "@/lib/api";
import type { MeUser } from "@/lib/auth-api";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { unprefixAppPath } from "@/lib/base-path";
import { COMPOSER_AGENT_USE_KEY, COMPOSER_ATTACH_KEY, COMPOSER_PREFILL_KEY } from "@/lib/composer-handoff";
import { FEED_ROUTE, type HomeLandingPage } from "@/lib/sidebar-nav";
import { toast } from "@/lib/use-toast";
import { withHttpFailureReason } from "@/lib/user-facing-error";

/** Which sign-in of this tab already landed: `<user id>:<login chain>`, so signing in again lands again. */
export const TAB_LANDED_KEY = "bowhead:tab-landed";
const PAGE_SETTING = "home_landing_page";
const INTRO_SETTING = "home_landing_intro";

/** The pinned page; 首页 whenever 动态 is off or the setting could not be read. */
export function homeLandingPage(me: MeUser | null | undefined): HomeLandingPage {
  return me?.capabilities?.home_feed === true && me.home_landing?.page === "feed" ? "feed" : "home";
}

export function homeLandingRoute(page: HomeLandingPage): string {
  return page === "feed" ? FEED_ROUTE : "/";
}

function landingMark(me: MeUser): string {
  return `${me.id}:${me.auth_session_generation ?? ""}`;
}

/**
 * Where this tab's first app page should go instead, or null to stay. Pure: `markTabLanded` records the
 * landing, so a second render (React Strict Mode) decides the same way.
 */
export function tabLandingTarget({
  me,
  pathname,
  search,
  hash,
  landedMark,
  handoffPending,
}: {
  me: MeUser | null | undefined;
  /** `window.location.pathname`, with the deployment prefix. */
  pathname: string;
  search: string;
  hash: string;
  /** The value stored under TAB_LANDED_KEY, if any. */
  landedMark: string | null;
  handoffPending: boolean;
}): string | null {
  if (!me || landedMark === landingMark(me)) return null;
  if (unprefixAppPath(pathname) !== "/" || search.replace(/^\?/, "") || hash.replace(/^#/, "")) return null;
  if (handoffPending) return null;
  return homeLandingPage(me) === "feed" ? FEED_ROUTE : null;
}

/** The tab's stored landing mark and whether another page left something for the Home composer. */
export function readTabLanding(): { landedMark: string | null; handoffPending: boolean } {
  try {
    return {
      landedMark: sessionStorage.getItem(TAB_LANDED_KEY),
      handoffPending: [COMPOSER_PREFILL_KEY, COMPOSER_ATTACH_KEY, COMPOSER_AGENT_USE_KEY].some(
        (key) => sessionStorage.getItem(key) !== null,
      ),
    };
  } catch {
    // Without storage the tab cannot remember landing; staying on the page asked for is the safe choice.
    return { landedMark: null, handoffPending: true };
  }
}

export function markTabLanded(me: MeUser): void {
  try {
    sessionStorage.setItem(TAB_LANDED_KEY, landingMark(me));
  } catch {
    /* Storage unavailable: readTabLanding already keeps the tab where it is. */
  }
}

/**
 * Choices made in this page view, shown before `/me` catches up. The sidebar and the mobile drawer read the
 * same values, so a pin moves in both at once.
 */
type LocalChoice = { userId: string; page?: HomeLandingPage; introDismissed?: boolean };
let localChoice: LocalChoice | null = null;
const listeners = new Set<() => void>();

function setLocalChoice(next: LocalChoice | null): void {
  localChoice = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): LocalChoice | null {
  return localChoice;
}

export interface HomeLanding {
  /** 动态 exists (FEATURE_HOME_FEED); without it there is no pin and no card. */
  enabled: boolean;
  page: HomeLandingPage;
  /** The once-per-account card that explains the two pages and the pin. */
  showIntro: boolean;
  pin: (page: HomeLandingPage) => Promise<void>;
  dismissIntro: () => Promise<void>;
}

export function useHomeLanding(): HomeLanding {
  const t = useTranslations("sidebar");
  const authSession = useOptionalAuthSession();
  const me = authSession?.me ?? null;
  const choice = useSyncExternalStore(subscribe, snapshot, () => null);
  const own = choice && me && choice.userId === me.id ? choice : null;
  const enabled = me?.capabilities?.home_feed === true;
  const page = enabled ? (own?.page ?? homeLandingPage(me)) : "home";
  // An unreadable setting (home_landing null) shows no card rather than showing it again.
  const showIntro = enabled && me?.home_landing?.intro_dismissed === false && own?.introDismissed !== true;
  const revalidate = authSession?.revalidateCapabilities;

  const pin = useCallback(async (next: HomeLandingPage) => {
    if (!me || !enabled || next === page) return;
    const previous = localChoice;
    setLocalChoice({ ...(own ?? {}), userId: me.id, page: next });
    try {
      await setUserSetting(PAGE_SETTING, next);
      await revalidate?.();
    } catch (error) {
      setLocalChoice(previous);
      toast({ kind: "error", text: withHttpFailureReason(t("pinFailed"), error), diagnostics: { error, surface: "settings" } });
    }
  }, [enabled, me, own, page, revalidate, t]);

  const dismissIntro = useCallback(async () => {
    if (!me) return;
    setLocalChoice({ ...(own ?? {}), userId: me.id, introDismissed: true });
    try {
      await setUserSetting(INTRO_SETTING, "dismissed");
      await revalidate?.();
    } catch (error) {
      // The card stays closed in this page view; it comes back on the next load, so say so.
      toast({ kind: "error", text: withHttpFailureReason(t("landingIntro.dismissFailed"), error), diagnostics: { error, surface: "settings" } });
    }
  }, [me, own, revalidate, t]);

  return { enabled, page, showIntro, pin, dismissIntro };
}
