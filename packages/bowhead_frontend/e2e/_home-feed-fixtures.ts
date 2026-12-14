import type { Page } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

/** 首页 / 动态 (home-feed S3, FEATURE_HOME_FEED): the signed-in reader, the 动态 API and the account settings. */
export const RUN_CARD = {
  key: "run:sjr_feed",
  kind: "scheduled_run",
  occurred_at: new Date(Date.now() - 3_600_000).toISOString(),
  actor: null,
  count: 1,
  object: { kind: "scheduled_job", id: "job_1", label: "会员复购周报", names: [] },
  params: { summary: "复购率下降 2%。" },
  why: { code: "your_task", params: {} },
  action: { kind: "prefill", href: null, agent: null, label: null, prompt: null, source: "fixed" },
  followed: null,
};

export async function prepare(
  page: Page,
  landing: { page: "home" | "feed"; intro_dismissed: boolean },
  { cards = [], timeline = false }: { cards?: unknown[]; timeline?: boolean } = {},
) {
  await mockAuthedApp(page);
  const saved: Array<{ key: string; value: string }> = [];
  for (const target of [page, page.context()]) await target.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        id: "u_feed",
        email: "feed@example.com",
        display_name: "Feed",
        avatar_url: null,
        team_id: "team_feed",
        tier: "pro",
        role: "user",
        team_role: "member",
        status: "active",
        email_verified: true,
        auth_session_generation: "asg-feed-1",
        capabilities: { home_feed: true, home_timeline: timeline },
        chat_execution: { write_protocol: "legacy_v0", config_generation: "config-feed-1", readiness_generation: "readiness-feed-1" },
        home_landing: landing,
        credit_balance: 1000,
        credit_quota: 10000,
        locale: "zh-CN",
        timezone: "UTC",
        is_team_admin: false,
        workspace_count: 1,
        needs_onboarding: false,
      },
    }),
  );
  await page.route("**/api/v1/feed/rail?**", (route) =>
    route.fulfill({ json: { space: "Smoke", week: [], team_popular: [], yours: null } }),
  );
  await page.route("**/api/v1/feed?**", (route) =>
    route.fulfill({ json: { version: "feed.v1", cards, next_before: null, has_more: false, partial: [], target: null, tz: "UTC" } }),
  );
  await page.route("**/api/v1/user-settings/*", async (route) => {
    const key = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    const value = (route.request().postDataJSON() as { value: string }).value;
    saved.push({ key, value });
    await route.fulfill({ json: { value } });
  });
  return saved;
}
