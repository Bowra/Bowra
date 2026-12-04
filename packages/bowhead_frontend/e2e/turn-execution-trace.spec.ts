import { expect, test } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";
import { routeTerminalChatExecution } from "./_composer-recovery-fixtures";

test("the Timeline shows the same read-only Turn trace during execution and after refresh", async ({ page }) => {
  const sessionId = "s_execution_trace";
  const turnId = "t_execution_trace";
  const question = "上个月卖得怎么样？";
  const answer = "上个月销售额增长了 8%。";
  const start = Date.now();
  const time = (seconds: number) => new Date(start + seconds * 1000).toISOString();
  const events: Array<{ seq: number; event_type: string; occurred_at: string; payload: Record<string, unknown> }> = [];
  const push = (event_type: string, second: number, payload: Record<string, unknown>) => {
    const seq = events.length + 1;
    events.push({
      seq, event_type, occurred_at: time(second),
      payload: { seq, card_id: turnId, turn_id: turnId, trace_at: time(second), ...payload },
    });
  };
  push("turn_started", 0, { session_id: sessionId, user_text: question, started_at: time(0) });
  push("step_list_card_created", 0, {});
  push("llm.call_started", 1, { trace_call_id: "choice", started_at: time(1) });
  push("narrative.delta", 2, { trace_call_id: "choice", delta: "请先选择工作区。" });
  push("llm.call_timing", 3, { trace_call_id: "choice", started_at: time(1), ended_at: time(3), ok: true });
  push("clarification_required", 3, { clarification_id: "workspace", candidates: ["商超零售场景"], fallback_text: "选择工作区" });
  push("clarification.resolved", 17, { request_id: "workspace", chosen_values: ["商超零售场景"] });
  push("turn.resumed", 17, { request_id: "workspace", execution_generation: 2 });
  push("llm.call_started", 17, { trace_call_id: "query", started_at: time(17) });
  push("llm.call_timing", 18, { trace_call_id: "query", started_at: time(17), ended_at: time(18), ok: true, tool_call_count: 1, text_chars: 0 });
  push("step_started", 18, { step_id: "query", started_at: time(18), step_type: "tool_run", tool_name: "bi_query", input_preview: "销售额" });
  push("step_done", 22, { step_id: "query", duration_ms: 4000, ok: true, output_preview: "找到一行" });
  push("final_answer", 23, { text: answer });
  push("step_list_card_finalized", 23, { state: "completed", step_count: 1 });
  push("done", 23, { status: "completed", ended_at: time(23), duration_ms: 6000 });

  await mockAuthedApp(page);
  await routeTerminalChatExecution(page, () => "legacy_v0");
  await page.route("**/api/v1/user-settings", (route) => route.fulfill({ json: { settings: { running_view_style: "timeline" } } }));
  await page.route("**/api/v1/clarifications/session/" + sessionId + "/pending", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/chat/send", (route) => route.fulfill({ json: {
    session_id: sessionId, turn_id: turnId, stream_url: "/api/v1/chat/stream/" + turnId, status: "started", execution_generation: 1,
  } }));
  await page.route("**/api/v1/turns/" + turnId + "/events", (route) => route.fulfill({ json: { events } }));
  await page.route("**/api/v1/sessions/" + sessionId, (route) => route.fulfill({ json: {
    session: { id: sessionId, workspace_id: "ws_smoke", title: question, started_at: time(0), last_active_at: time(23), status: "completed", cost_usd: 0, tokens_total: 0, intents: [] },
    turns: [{ id: turnId, seq: 1, user_text: question, intent: "open_qa", status: "completed", execution_generation: 2, started_at: time(0), ended_at: time(23), final_answer: answer, trace_steps: [], summary: null }],
  } }));
  await page.addInitScript(({ events, turnId }) => {
    const RealEventSource = window.EventSource;
    const fixture = window as Window & { finishExecutionTrace?: () => void };
    class TraceStream extends EventTarget {
      readyState = 0;
      onopen: (() => void) | null = null;
      constructor() {
        super();
        window.setTimeout(() => {
          this.readyState = 1;
          this.onopen?.();
          const emit = ({ event_type, payload, seq }: typeof events[number]) => {
            this.dispatchEvent(new MessageEvent(event_type, { data: JSON.stringify(payload), lastEventId: String(seq) }));
          };
          events.slice(0, 4).forEach(emit);
          fixture.finishExecutionTrace = () => events.slice(4).forEach(emit);
        }, 30);
      }
      close() { this.readyState = 2; }
    }
    window.EventSource = function (url: string | URL, init?: EventSourceInit) {
      return String(url).includes("/chat/stream/" + turnId) ? new TraceStream() : new RealEventSource(url, init);
    } as unknown as typeof EventSource;
  }, { events, turnId });

  await page.goto("/");
  const composer = page.locator(".v2-composer");
  await composer.locator("textarea").fill(question);
  await composer.locator(".v2-send-btn").click();
  const trace = page.getByTestId("turn-execution-trace");
  await expect(trace).toContainText("请先选择工作区。");
  await expect(trace.locator(".bh-track__slot[data-kind=model] .is-active")).toBeVisible();

  await page.evaluate(() => (window as Window & { finishExecutionTrace?: () => void }).finishExecutionTrace?.());
  await expect(trace).toContainText(answer);
  await expect(trace.locator(".bh-execution-trace__row[data-kind=wait]")).toContainText("14 秒");
  await expect(trace.locator(".bh-execution-trace__row[data-kind=tool]")).toContainText("4 秒");
  await expect(trace.locator(".bh-execution-trace__rows button")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp("session=" + sessionId));
  const beforeRefresh = await trace.locator(".bh-execution-trace__rows").innerText();
  await page.reload();
  await expect(trace).toContainText(answer);
  await expect(trace.locator(".bh-execution-trace__rows")).toHaveText(beforeRefresh, { useInnerText: true });
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await trace.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});
