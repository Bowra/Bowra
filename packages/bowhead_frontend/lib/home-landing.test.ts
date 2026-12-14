import { afterEach, describe, expect, it } from "vitest";

import type { MeUser } from "@/lib/auth-api";
import { COMPOSER_PREFILL_KEY } from "@/lib/composer-handoff";
import { homeLandingPage, markTabLanded, readTabLanding, tabLandingTarget, TAB_LANDED_KEY } from "./home-landing";

function me(page: "home" | "feed" | null, homeFeed = true): MeUser {
  return {
    id: "u1",
    auth_session_generation: "asg_1",
    capabilities: { home_feed: homeFeed },
    home_landing: page === null ? null : { page, intro_dismissed: true },
  } as unknown as MeUser;
}

const first = { pathname: "/", search: "", hash: "", landedMark: null, handoffPending: false };

afterEach(() => {
  delete window.__BOWHEAD_PUBLIC_CONTEXT__;
  sessionStorage.clear();
});

describe("tabLandingTarget", () => {
  it("moves the tab's first bare / to 动态 when 动态 is pinned", () => {
    expect(tabLandingTarget({ ...first, me: me("feed") })).toBe("/feed/");
  });

  it("keeps 首页 when it is pinned, the setting is unreadable or 动态 is off", () => {
    expect(tabLandingTarget({ ...first, me: me("home") })).toBeNull();
    expect(tabLandingTarget({ ...first, me: me(null) })).toBeNull();
    expect(tabLandingTarget({ ...first, me: me("feed", false) })).toBeNull();
  });

  it.each([
    ["a later page in the same sign-in", { landedMark: "u1:asg_1" }],
    ["a link to / with a query", { search: "?agent_create=1" }],
    ["a link to / with a hash", { hash: "#composer" }],
    ["another page", { pathname: "/reports/" }],
    ["a pending composer handoff", { handoffPending: true }],
  ])("stays put for %s", (_name, change) => {
    expect(tabLandingTarget({ ...first, ...change, me: me("feed") })).toBeNull();
  });

  it("lands again after signing in again in the same tab", () => {
    expect(tabLandingTarget({ ...first, landedMark: "u1:asg_old", me: me("feed") })).toBe("/feed/");
  });

  it("reads the root under a deployment prefix", () => {
    window.__BOWHEAD_PUBLIC_CONTEXT__ = { basePath: "/bowhead" } as typeof window.__BOWHEAD_PUBLIC_CONTEXT__;
    expect(tabLandingTarget({ ...first, pathname: "/bowhead/", me: me("feed") })).toBe("/feed/");
    expect(tabLandingTarget({ ...first, pathname: "/bowhead/files/", me: me("feed") })).toBeNull();
  });
});

describe("tab storage", () => {
  it("records the landing per sign-in and sees a pending handoff", () => {
    expect(readTabLanding()).toEqual({ landedMark: null, handoffPending: false });
    markTabLanded(me("feed"));
    sessionStorage.setItem(COMPOSER_PREFILL_KEY, "Summarize this");
    expect(readTabLanding()).toEqual({ landedMark: "u1:asg_1", handoffPending: true });
    expect(sessionStorage.getItem(TAB_LANDED_KEY)).toBe("u1:asg_1");
  });

  it("opens 首页 whenever the pin is anything but 动态", () => {
    expect(homeLandingPage(null)).toBe("home");
    expect(homeLandingPage(me("feed"))).toBe("feed");
    expect(homeLandingPage(me("feed", false))).toBe("home");
  });
});
