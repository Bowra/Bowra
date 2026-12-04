import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";
import { routeTerminalChatExecution } from "./_composer-recovery-fixtures";

for (const richEditor of [false, true]) {
  test(`quotes a live and archived scenario in the ${richEditor ? "reference editor" : "textarea"}`, async ({ page }, testInfo) => {
    await checkQuotedFollowup(page, testInfo, richEditor);
  });
}

async function checkQuotedFollowup(page: Page, testInfo: TestInfo, richEditor: boolean) {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAuthedApp(page);
  await routeTerminalChatExecution(page, () => "legacy_v0", 1, richEditor);
  const sessionId = "s_calculator";
  const turnId = "t_calculator";
  const question = "单价 100，单位变动成本 60，固定成本 12000，请给我一个盈亏平衡试算。";
  const answer = "盈亏平衡销量为 300 件。";
  const now = "2026-11-25T00:00:00Z";
  const card = { kind: "break_even", version: 1, initial: { unit_price: "100", unit_variable_cost: "60", fixed_costs: "12000" } };
  const events = [
    { event_type: "turn_started", payload: { user_text: question, session_id: sessionId, execution_generation: 1 } },
    { event_type: "step_list_card_created", payload: { card_id: turnId } },
    { event_type: "lead.final.payload", payload: { answer_card: card } },
    { event_type: "lead.final.payload", payload: { answer_card: card } },
    { event_type: "final_answer", payload: { text: answer, card_id: turnId } },
    { event_type: "done", payload: { status: "completed", response_kind: "chat", duration_ms: 1, cost_usd: 0 } },
  ].map((e, i) => ({ ...e, seq: i + 1, occurred_at: now, payload: { ...e.payload, seq: i + 1, turn_id: turnId } }));
  const first = { id: turnId, seq: 1, user_text: question, intent: "open_qa", status: "completed", execution_generation: 1, started_at: now, ended_at: now, final_answer: answer, trace_steps: [], summary: null, attachments: [] };
  let older = false;
  const messages: string[] = [];
  const followupId = "t_quoted_scenario";
  await page.route("**/api/v1/chat/send", route => {
    messages.push(route.request().postDataJSON().message);
    const id = messages.length === 1 ? turnId : followupId;
    return route.fulfill({ json: { session_id: sessionId, turn_id: id, stream_url: `/api/v1/chat/stream/${id}`, status: "started", execution_generation: 1 } });
  });
  await page.route("**/api/v1/chat/stream/*", route => route.fulfill({
    contentType: "text/event-stream",
    headers: { "Access-Control-Allow-Origin": new URL(page.url()).origin, "Access-Control-Allow-Credentials": "true" },
    body: events.map(e => `id: ${e.seq}\nevent: ${e.event_type}\ndata: ${JSON.stringify(e.payload)}\n\n`).join(""),
  }));
  await page.route(`**/api/v1/chat/stream/${followupId}`, route => {
    const reply = [
      { event_type: "turn_started", payload: { session_id: sessionId, user_text: messages.at(-1), execution_generation: 1 } },
      { event_type: "final_answer", payload: { text: "该方案亏损 1500 元。", card_id: followupId } },
      { event_type: "done", payload: { status: "completed", response_kind: "chat" } },
    ];
    return route.fulfill({ contentType: "text/event-stream", body: reply.map((e, i) =>
      `id: ${i + 1}\nevent: ${e.event_type}\ndata: ${JSON.stringify({ ...e.payload, turn_id: followupId, seq: i + 1 })}\n\n`).join("") });
  });
  await page.route("**/api/v1/turns/*/events", route => route.fulfill({ json: { events: route.request().url().includes(turnId) ? events : [] } }));
  await page.route(`**/api/v1/sessions/${sessionId}`, route => route.fulfill({ json: {
    session: { id: sessionId, workspace_id: "ws_smoke", title: question, started_at: now, last_active_at: now, status: "completed", cost_usd: 0, tokens_total: 0, intents: [] },
    turns: older ? [first, { ...first, id: "t_later_text", seq: 2, user_text: "继续", final_answer: "好的。" }] : [first],
  } }));
  await page.goto("/");
  const composer = page.locator(".v2-composer");
  const input = composer.locator(richEditor ? '[contenteditable="true"]' : "textarea");
  const inputText = () => richEditor ? input.innerText() : input.inputValue();
  await input.fill(question);
  await composer.locator(".v2-send-btn").click();
  const region = page.getByRole("region", { name: "盈亏平衡试算" });
  const price = region.getByRole("textbox", { name: "销售单价" });
  const status = region.getByRole("status");
  await expect(status).toContainText("300", { timeout: 30_000 });
  const slider = region.getByRole("slider", { name: "调整销售单价" });
  await slider.focus();
  await slider.press("ArrowLeft");
  await expect(price).toHaveValue("99");
  await expect(status).toContainText("308");
  await expect(status).toContainText("+8");
  await region.getByRole("button", { name: "还原数值" }).click();
  await expect(price).toHaveValue("100");
  await price.focus();
  await price.press("ControlOrMeta+a");
  await price.press("Backspace");
  await expect(status).toContainText("请填写销售单价");
  await price.pressSequentially("90");
  await expect(status).toContainText("400");
  expect(await region.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  await expect(status).toContainText("+100");
  const quote = region.getByRole("button", { name: "引用当前结果" });
  const snapshot = "盈亏平衡试算：单价 90，单位变动成本 60，固定成本 12000。保本销量 400 件。";
  const ask = "如果只卖 350 件，利润是多少？";
  await input.fill(ask);
  await quote.click();
  await expect.poll(inputText).toContain(snapshot);
  await expect(input).toBeFocused();
  await quote.click();
  expect((await inputText()).split(snapshot)).toHaveLength(2);
  await region.getByRole("button", { name: "还原数值" }).click();
  await expect(status).toContainText("300");
  expect(await inputText()).toContain(ask);
  expect(await inputText()).toContain(snapshot);
  expect(messages).toEqual([question]);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(region).toBeVisible();
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await testInfo.attach(`calculator-${width}`, { body: await region.screenshot(), contentType: "image/png" });
  }
  await expect(page).toHaveURL(new RegExp(`session=${sessionId}`));
  older = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("好的。", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(price).toHaveValue("100");
  await expect.poll(inputText).toContain(snapshot);
  await expect(region).toHaveCount(1);
  await expect(status).toContainText("300");
  await input.fill("");
  await price.fill("90");
  await quote.click();
  await expect(input).toBeFocused();
  await page.keyboard.insertText(ask);
  await composer.locator(".v2-send-btn").click();
  await expect.poll(() => messages[1]).toBe(snapshot + "\n\n" + ask);
  await expect(page.getByText("该方案亏损 1500 元。", { exact: true })).toBeVisible();
  expect(messages).toHaveLength(2);
}
