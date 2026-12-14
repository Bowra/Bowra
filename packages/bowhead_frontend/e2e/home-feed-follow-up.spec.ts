import { expect, test } from "@playwright/test";
import { prepare, RUN_CARD } from "./_home-feed-fixtures";

/**
 * 动态 → 首页 → send (home-feed FR16, FR28): once the message filled from a card is sent, Home reports it done for
 * that card, after the click recorded on arrival. Sending needs a real chat stream, so this runs in the sse profile.
 */
test("the message sent from a 动态 card's step follows the card up", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, { page: "home", intro_dismissed: true }, { cards: [RUN_CARD] });
  const actions: Array<Record<string, unknown>> = [];
  await page.route("**/api/v1/home/timeline/actions", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    actions.push(body);
    await route.fulfill({ json: { key: body.key, state: body.action === "done" ? "done" : "clicked" } });
  });
  await page.route("**/api/v1/chat/send", (route) =>
    route.fulfill({ json: { session_id: "s_follow", turn_id: "t_follow", stream_url: "/api/v1/chat/stream/t_follow", status: "started", execution_generation: 1 } }),
  );
  await page.route("**/api/v1/chat/stream/*", (route) => {
    const events = [
      { event_type: "turn_started", payload: { session_id: "s_follow", user_text: "q", execution_generation: 1 } },
      { event_type: "final_answer", payload: { text: "好的。", card_id: "t_follow" } },
      { event_type: "done", payload: { status: "completed", response_kind: "chat" } },
    ];
    return route.fulfill({
      contentType: "text/event-stream",
      body: events.map((e, i) => `id: ${i + 1}\nevent: ${e.event_type}\ndata: ${JSON.stringify({ ...e.payload, turn_id: "t_follow", seq: i + 1 })}\n\n`).join(""),
    });
  });

  await page.goto("/feed/");
  await page.getByRole("button", { name: "追问这次结果" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/localhost:\d+\/$/, { timeout: 30_000 });
  const chip = page.getByTestId("composer-origin-chip");
  await expect(chip).toContainText("来自动态：定时任务「会员复购周报」跑完了：复购率下降 2%。", { timeout: 30_000 });
  await expect(page.locator(".v2-composer textarea")).toHaveValue(/会员复购周报/);
  await expect.poll(() => actions).toContainEqual({ key: "run:sjr_feed", action: "click", origin: "feed" });
  await page.screenshot({ path: testInfo.outputPath("feed-origin-chip-1440.png") });

  await page.locator(".v2-composer .v2-send-btn").click();
  await expect
    .poll(() => actions.find((action) => action.action === "done"), { timeout: 30_000 })
    .toEqual({ key: "run:sjr_feed", action: "done", session_id: "s_follow", turn_id: "t_follow", origin: "feed" });
});
