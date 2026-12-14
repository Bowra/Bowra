import { expect, test } from "@playwright/test";
import { prepare, RUN_CARD } from "./_home-feed-fixtures";

/**
 * 首页 / 动态 and the start-page pin (home-feed S3, FEATURE_HOME_FEED): the tab's first bare `/` opens the
 * pinned page, later navigation keeps what it asks for, and the pin and its card are saved on the account.
 * A 动态 card's step fills 首页 with where it came from (sending it is checked in home-feed-follow-up.spec.ts, which
 * needs the sse profile).
 */
test("the tab's first page opens the pinned 动态 and the pin moves to 首页", async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const saved = await prepare(page, { page: "feed", intro_dismissed: false });

  await page.goto("/");
  // The dev server compiles /feed/ on first use, so the first load may take a while.
  await expect(page).toHaveURL(/\/feed\/$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "动态" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("unified-nav-feed")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("unified-nav-new_work")).toHaveText("首页");
  await expect(page.getByTestId("sidebar-pin-feed")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: testInfo.outputPath("feed-landing-1440.png") });

  // The card explains the pin once; 知道了 saves that on the account.
  const intro = page.getByTestId("sidebar-landing-intro");
  await expect(intro).toContainText("设定你的首页");
  await intro.getByRole("button", { name: "知道了" }).click();
  await expect(intro).toHaveCount(0);
  await expect.poll(() => saved).toContainEqual({ key: "home_landing_intro", value: "dismissed" });

  // 首页 inside the tab stays on 首页 (D1).
  await page.getByTestId("unified-nav-new_work").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("unified-nav-new_work")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(page).toHaveURL(/localhost:\d+\/$/);

  // Pinning 首页 saves it and the logo follows.
  await page.getByTestId("unified-nav-new_work").hover();
  await page.getByTestId("sidebar-pin-home").click();
  await expect(page.getByTestId("sidebar-pin-home")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saved).toContainEqual({ key: "home_landing_page", value: "home" });

  // A link to / with a query keeps 首页 in a new tab; a bare / in a new tab lands on the pinned page.
  // (Home may consume the query; what matters is that the tab stays on 首页: the sidebar shows once nothing is pending.)
  const linked = await context.newPage();
  await linked.goto("/?agent_create=1");
  await expect(linked.getByTestId("unified-nav-new_work")).toBeVisible();
  expect(new URL(linked.url()).pathname).toBe("/");
  const fresh = await context.newPage();
  await fresh.goto("/");
  await expect(fresh).toHaveURL(/\/feed\/$/);
});

test("the phone drawer shows both pages with their pins", async ({ page }, testInfo) => {
  await prepare(page, { page: "home", intro_dismissed: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/feed/");
  await page.getByTestId("mobile-topbar-hamburger").click();
  const drawer = page.getByTestId("sessions-drawer");
  await expect(drawer.getByTestId("unified-drawer-nav-new_work")).toHaveText("首页");
  await expect(drawer.getByTestId("unified-drawer-nav-feed")).toHaveAttribute("aria-current", "page");
  await expect(drawer.getByTestId("sidebar-pin-home")).toHaveAttribute("aria-pressed", "true");
  await expect(drawer.getByTestId("sidebar-pin-feed")).toBeVisible();
  expect((await drawer.getByTestId("sidebar-pin-feed").boundingBox())?.height).toBeGreaterThanOrEqual(24);
  await expect(drawer.getByTestId("sidebar-landing-intro")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("feed-drawer-390.png") });
});

test("a 动态 card fills 首页 with its origin and records the click", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, { page: "home", intro_dismissed: true }, { cards: [RUN_CARD] });
  const actions: Array<Record<string, unknown>> = [];
  await page.route("**/api/v1/home/timeline/actions", async (route) => {
    actions.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ json: { key: "run:sjr_feed", state: "clicked" } });
  });
  await page.goto("/feed/");
  await page.getByRole("button", { name: "追问这次结果" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/localhost:\d+\/$/, { timeout: 30_000 });
  const chip = page.getByTestId("composer-origin-chip");
  await expect(chip).toContainText("来自动态：定时任务「会员复购周报」跑完了：复购率下降 2%。", { timeout: 30_000 });
  await expect(page.locator(".v2-composer textarea")).toHaveValue(/会员复购周报/);
  await expect.poll(() => actions).toEqual([{ key: "run:sjr_feed", action: "click", origin: "feed" }]);
  await page.screenshot({ path: testInfo.outputPath("feed-origin-chip-1440.png") });
});

test("removing the origin chip keeps the message and follows nothing up; 新工作 on 动态 puts the cursor in 首页's input", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, { page: "home", intro_dismissed: true }, { cards: [RUN_CARD] });
  await page.route("**/api/v1/home/timeline/actions", (route) => route.fulfill({ json: { key: "run:sjr_feed", state: "clicked" } }));
  await page.goto("/feed/");
  await page.getByRole("button", { name: "追问这次结果" }).click({ timeout: 30_000 });
  const chip = page.getByTestId("composer-origin-chip");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await chip.getByRole("button", { name: "去掉来源" }).click();
  await expect(chip).toHaveCount(0);
  await expect(page.locator(".v2-composer textarea")).toHaveValue(/会员复购周报/);

  await page.locator(".v2-composer textarea").fill("");
  await page.getByTestId("unified-nav-feed").click();
  await expect(page.getByRole("heading", { level: 1, name: "动态" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: "新工作" }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await expect(page.locator(".v2-composer textarea")).toBeFocused({ timeout: 30_000 });
});

test("首页's timeline links its 动态 items to their cards and names the week's other cards", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, { page: "home", intro_dismissed: true }, { timeline: true });
  await page.route("**/api/v1/home/timeline?**", (route) =>
    route.fulfill({
      json: {
        version: "home.timeline.v1",
        model: "fixed",
        tz: "UTC",
        items: [
          {
            key: "run:sjr_feed",
            type: "scheduled_result",
            occurred_at: RUN_CARD.occurred_at,
            fact: { code: "scheduled_result", params: { job: "会员复购周报", summary: "复购率下降 2%。" } },
            action: { kind: "prefill", label: null, prompt: null, attachments: [], agent: null, source: "fixed" },
            feed_key: "run:sjr_feed",
            state: null,
          },
        ],
        more: { count: 3, named: [{ key: "upload:ws_smoke:u2:2026-12-12", label: "plan.xlsx" }, { key: "agent:osa_9:1", label: "预测助手" }] },
      },
    }),
  );
  await page.route("**/api/v1/home/timeline/actions", (route) => route.fulfill({ json: { key: "run:sjr_feed", state: "clicked" } }));
  await page.goto("/");
  const timeline = page.getByTestId("home-timeline");
  await expect(timeline.getByRole("heading", { name: "从你最近的工作和动态看" })).toBeVisible({ timeout: 30_000 });
  await expect(timeline.getByRole("link", { name: "在动态里看" })).toHaveAttribute("href", "/feed/?item=run%3Asjr_feed");
  const more = page.getByTestId("home-timeline-more");
  await expect(more).toContainText("这 7 天动态里还有 3 条：");
  await expect(more).toContainText("等");
  await expect(more.getByRole("link", { name: "看动态" })).toHaveAttribute("href", "/feed/");

  await timeline.getByRole("button", { name: "填进输入框：追问这次结果" }).click();
  await expect(page.getByTestId("composer-origin-chip")).toContainText("来自动态：定时任务「会员复购周报」跑完了");
  await page.screenshot({ path: testInfo.outputPath("home-timeline-feed-1440.png") });

  await more.getByRole("link", { name: "plan.xlsx" }).click();
  await expect(page).toHaveURL(/\/feed\/\?item=upload%3Aws_smoke%3Au2%3A2026-12-12$/, { timeout: 30_000 });
});
