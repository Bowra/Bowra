import { expect, test, type Locator } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

async function expectSchemaPreviewFits(scope: Locator) {
  const argumentsPreview = scope.getByText("{}", { exact: true });
  await expect(argumentsPreview).toBeVisible();
  const layout = await argumentsPreview.evaluate((element) => {
    const result = element.nextElementSibling;
    if (!result) throw new Error("Expected a schema result after the arguments");
    return {
      argumentsFit: element.clientWidth >= element.scrollWidth,
      resultTruncates: result.clientWidth > 0 && result.clientWidth < result.scrollWidth && getComputedStyle(result).textOverflow === "ellipsis",
      sameLine: element.getBoundingClientRect().top === result.getBoundingClientRect().top,
    };
  });
  expect(layout).toEqual({ argumentsFit: true, resultTruncates: true, sameLine: true });
}

test("Turn Replay follows a running model, a workspace wait, and a resumed query across reloads", async ({ page }) => {
  test.setTimeout(90_000);
  const turnId = "t_execution_trace";
  const question = "上个月卖得怎么样";
  const answer = "上个月销售额增长了 8%。";
  const start = Date.now() + 5 * 60_000;
  const time = (seconds: number) => new Date(start + seconds * 1000).toISOString();
  const events: Array<{ seq: number; event_type: string; occurred_at: string; payload: Record<string, unknown> }> = [];
  const push = (event_type: string, second: number, payload: Record<string, unknown>) => {
    const seq = events.length + 1;
    events.push({ seq, event_type, occurred_at: time(second) + "#" + seq, payload });
  };
  push("turn_started", 0, { user_text: question, started_at: time(0) });
  push("llm.call_started", 1, { trace_call_id: "choice", started_at: time(1) });
  push("narrative.delta", 2, { trace_call_id: "choice", delta: "请先选择工作区。" });
  const running = events.length;
  push("llm.call_timing", 3, { trace_call_id: "choice", started_at: time(1), ended_at: time(3), duration_ms: 2000, ok: true });
  push("clarification_required", 3, { clarification_id: "workspace", options: [{ value: "14", label: "商超零售场景" }], fallback_text: "选择北极九章工作区" });
  push("done", 3, { status: "clarification_pending" });
  const waiting = events.length;
  push("clarification.resolved", 17, { request_id: "workspace", chosen_values: ["14"] });
  push("turn.resumed", 17, { request_id: "workspace", execution_generation: 2 });
  push("llm.call_started", 17, { trace_call_id: "query", started_at: time(17) });
  push("llm.call_timing", 18, { trace_call_id: "query", started_at: time(17), ended_at: time(18), ok: true, tool_call_count: 1, text_chars: 0 });
  const schema = { call_id: "schema", tool_name: "bi_schema", parent_agent_id: "compute" };
  const schemaResult = JSON.stringify({
    measures: Array.from({ length: 12 }, (_, index) => ({ name: `Sales measure ${index + 1}`, unit: "CNY" })),
    dimensions: [{ name: "Month" }],
  });
  push("step_started", 18, { ...schema, step_id: "schema", started_at: time(18), arguments_preview: "{}", input_preview: "商超零售场景" });
  push("tool_result", 22, { ...schema, result_preview: schemaResult });
  push("step_done", 22, { ...schema, step_id: "schema", duration_ms: 4000, state: "success", output_preview: "1 测度 + 1 维度" });
  push("configuration.membership_dispatch", 22, { outcome: "form_hint_ignored" });
  push("configuration.membership_dispatch", 22, {
    outcome: "tools_blocked", reason: "membership_settings_scope", tools: ["membership_import_preview"],
  });
  push("final_answer", 23, { text: answer });
  push("done", 23, { status: "completed", ended_at: time(23) });

  let visibleCount = running;
  await mockAuthedApp(page, { subagentManagement: true });
  await page.route("**/api/v1/turns?limit=200", (route) => route.fulfill({ json: { turn_ids: ["t_old"] } }));
  await page.route("**/api/v1/turns?limit=1", (route) => route.fulfill({ json: { turn_ids: [turnId] } }));
  await page.route("**/api/v1/admin/turns/" + turnId + "/trace", (route) => route.fulfill({
    json: {
      turn_id: turnId,
      server_now: time(12),
      events: events.slice(0, visibleCount),
      prompt_status: "available",
      prompts: [{
        call_seq: 2, request_id: "request_choice", sent_at: time(1), model: "lead", fingerprint: "choice", preview: "Select a data source before querying.",
        tool_names: ["membership_import_preview", "configuration_submit"], tool_choice: "auto",
      }],
    },
  }));
  await page.route("**/api/v1/admin/turns/" + turnId + "/trace/download", (route) => route.fulfill({
    contentType: "application/x-ndjson",
    body: JSON.stringify({ type: "manifest", version: 1, turn_id: turnId }) + "\n",
  }));
  await page.route("**/api/v1/admin/turns/" + turnId + "/memory-pack-snapshot", (route) => route.fulfill({ status: 204 }));
  await page.goto("/admin/turns/");
  await expect(page.getByRole("button", { name: "t_old" })).toBeVisible();
  await page.getByRole("button", { name: "查看最新" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("id") === turnId);
  const trace = page.getByRole("table", { name: "运行追踪" });
  const model = trace.locator("tr[data-kind=model]").first();
  await expect(model).toContainText("请先选择工作区。");
  await expect(trace.locator("tr[data-kind=prompt]").first()).toContainText("Select a data source before querying.");
  await expect(trace.locator("tr[data-kind=prompt]").first()).toContainText("调用策略：auto");
  await expect(trace.locator("tr[data-kind=prompt]").first()).toContainText("已发送的工具：membership_import_preview, configuration_submit");
  await expect(model).toContainText("进行中");

  visibleCount = waiting;
  const wait = trace.locator("tr[data-kind=wait]");
  await expect(wait).toContainText("选择北极九章工作区", { timeout: 15_000 });
  await expect(wait).toContainText("进行中");
  await expect(model.locator("td").last()).toHaveText("2 秒");
  await page.reload();
  await expect(wait).toContainText("进行中");
  await expect.poll(async () => {
    const elapsed = await wait.locator("td").last().innerText();
    return Number(elapsed.match(/([0-9.]+) 秒/)?.[1] ?? 0);
  }).toBeGreaterThanOrEqual(9);

  visibleCount = events.length;
  await expect(trace).toContainText(answer, { timeout: 15_000 });
  await expect(wait.locator("td").last()).toHaveText("14 秒");
  await expect(trace.locator("tr[data-kind=answer]")).toContainText("商超零售场景");
  await expect(trace.locator("tr[data-kind=resume]")).toContainText("继续执行");
  const tool = trace.locator("tr[data-kind=tool]");
  await expect(tool).toContainText("bi_schema");
  await expect(tool).toContainText(schemaResult);
  await expect(tool.locator("td").last()).toHaveText("4 秒");
  await expect(trace.locator("button, details")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载运行追踪" }).click();
  expect((await download).suggestedFilename()).toBe(`bowhead-turn-${turnId}.jsonl`);
  const beforeRefresh = await trace.innerText();
  await expect(trace).toContainText("已忽略与本次成员分配无关的设置表单参数。");
  await expect(trace).toContainText("成员工具在调用前已被阻止");
  await expect(trace).toContainText("本轮只处理指定的设置表单。请在普通对话中发起成员或空间管理任务。");
  await page.reload();
  await expect(trace).toHaveText(beforeRefresh, { useInnerText: true });
  await expectSchemaPreviewFits(tool);
  await page.setViewportSize({ width: 360, height: 800 });
  const list = page.getByRole("list", { name: "运行追踪" });
  await expect(list).toContainText(answer);
  await expect(list).toContainText("membership_import_preview, configuration_submit");
  await expectSchemaPreviewFits(list);
  expect(await list.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});
