import { expect, test } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";
import { routeTerminalChatExecution } from "./_composer-recovery-fixtures";

/**
 * A returned answer is held in place until its replacement arrives (2026-11-30,
 * docs/sprints/answer-withdrawal-jump-2026-11-30). On 116 the figure check sent a long answer back
 * and the page dropped by its height (-2,599 px) twice. A fake EventSource replays a synthetic Turn
 * at a compressed pace and the Turn block's height is logged every frame.
 */
type Ev = { seq: number; event_type: string; ms: number; payload: Record<string, unknown> };

const turnId = "t_held_reply";
const sessionId = "s_held_reply";
const question = "写一篇门店季度复盘，每节举一个例子";

function chunks(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${i % 6 === 0 ? `\n\n## ${prefix}第 ${i / 6 + 1} 节\n\n` : ""}${prefix}示例段落，说明复盘时先看目标完成度再看结构变化。`);
}

function buildEvents(): Ev[] {
  const events: Omit<Ev, "seq">[] = [];
  let ms = 0;
  const push = (event_type: string, payload: Record<string, unknown>, gap = 0) => {
    ms += gap;
    events.push({ event_type, ms, payload: { ...payload, turn_id: turnId, card_id: turnId } });
  };
  push("turn_started", { user_text: question, session_id: sessionId, execution_generation: 1 });
  push("step_list_card_created", { plan: null }, 20);
  const first = chunks("初稿", 60);
  for (const delta of first) push("narrative.delta", { delta }, 25);
  push("llm.call_timing", { profile: "lead", iter: 0 }, 20);
  push("llm.stream_restarted", {
    profile: "lead",
    reason: "answer_returned",
    cause: "zero_evidence_numbers",
    discarded_narrative_chars: Array.from(first.join("")).length,
    discarded_partial_answer_chars: 0,
    discarded_step_ids: [],
  }, 10);
  const second = chunks("改稿", 56);
  for (const delta of second) push("narrative.delta", { delta }, 25);
  push("llm.call_timing", { profile: "lead", iter: 1 }, 20);
  const answer = second.join("");
  push("final_answer", { text: answer }, 30);
  push("step_list_card_finalized", { state: "completed", step_count: 0 }, 30);
  push("done", { status: "completed", duration_ms: ms, narrative_superseded: true }, 20);
  return events.map((event, index) => ({ ...event, seq: index + 1, payload: { ...event.payload, seq: index + 1 } }));
}

test("a returned answer stays in place until the rewrite replaces it", async ({ page }) => {
  const events = buildEvents();
  const doneAt = events[events.length - 1]!.ms;
  const answer = String(events.find((e) => e.event_type === "final_answer")!.payload.text);
  await page.setViewportSize({ width: 1280, height: 860 });
  await mockAuthedApp(page);
  await routeTerminalChatExecution(page, () => "legacy_v0");
  await page.addInitScript(({ events }) => {
    const Real = window.EventSource;
    const w = window as unknown as { __log: number[][]; __doneAt: number | null };
    w.__log = [];
    w.__doneAt = null;
    class Replay extends EventTarget {
      url: string; readyState = 0; withCredentials = false;
      onopen: ((e: Event) => void) | null = null; onerror: ((e: Event) => void) | null = null; onmessage: ((e: MessageEvent) => void) | null = null;
      constructor(url: string) {
        super();
        this.url = url;
        setTimeout(() => {
          this.readyState = 1;
          this.onopen?.(new Event("open"));
          const t0 = performance.now();
          const frame = () => {
            const blocks = document.querySelectorAll(".chat-content-frame > .bh-bot-block");
            const block = blocks[blocks.length - 1] as HTMLElement | undefined;
            w.__log.push([
              performance.now() - t0,
              block ? block.getBoundingClientRect().height : -1,
              document.querySelector("[data-testid=held-reply]") ? 1 : 0,
            ]);
            if (performance.now() - t0 < events[events.length - 1]!.ms + 1000) requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
          for (const e of events) {
            setTimeout(() => {
              if (this.readyState === 2) return;
              if (e.event_type === "done") w.__doneAt = performance.now() - t0;
              this.dispatchEvent(new MessageEvent(e.event_type, { data: JSON.stringify(e.payload), lastEventId: String(e.seq) }));
            }, e.ms);
          }
        }, 30);
      }
      close() { this.readyState = 2; }
    }
    window.EventSource = function (url: string | URL, init?: EventSourceInit) {
      return String(url).includes("/chat/stream/") ? new Replay(String(url)) : new Real(url, init);
    } as unknown as typeof EventSource;
  }, { events });
  await page.route("**/api/v1/chat/send", (route) =>
    route.fulfill({ json: { session_id: sessionId, turn_id: turnId, stream_url: `/api/v1/chat/stream/${turnId}`, status: "started", execution_generation: 1 } }));
  await page.route("**/api/v1/turns/*/events", (route) =>
    route.fulfill({ json: { events: events.map((e) => ({ seq: e.seq, event_type: e.event_type, occurred_at: "2026-11-30T00:00:00Z", payload: e.payload })) } }));
  await page.route((url) => /^\/api\/v1\/sessions\/[^/]+$/.test(url.pathname), (route) => route.fulfill({ json: {
    session: { id: sessionId, workspace_id: "ws_smoke", title: "Held reply", started_at: "2026-11-30T00:00:00Z", last_active_at: "2026-11-30T00:00:00Z", status: "completed", cost_usd: 0, tokens_total: 0, intents: [] },
    turns: [{ id: turnId, seq: 1, user_text: question, intent: "open_qa", status: "completed", execution_generation: 1, started_at: "2026-11-30T00:00:00Z", ended_at: "2026-11-30T00:00:05Z", final_answer: answer, trace_steps: [], summary: null }],
  } }));

  await page.goto("/");
  const composer = page.locator(".v2-composer");
  await composer.locator("textarea").fill(question);
  await composer.locator(".v2-send-btn").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __doneAt: number | null }).__doneAt), { timeout: doneAt + 15_000 }).not.toBeNull();
  await page.waitForTimeout(1200);

  const log = await page.evaluate(() => (window as unknown as { __log: number[][] }).__log);
  const ended = await page.evaluate(() => (window as unknown as { __doneAt: number }).__doneAt);
  const running = log.filter(([t]) => t < ended);
  expect(running.length).toBeGreaterThan(30);
  // The rewrite happened while the returned text stayed on screen.
  expect(running.some(([, , held]) => held === 1)).toBe(true);
  // No frame drops the Turn by more than 100 px before it ends (the old behaviour dropped by the answer's height).
  const drops = running.slice(1).map(([, h], i) => h - running[i]![1]).filter((d) => d < -100);
  expect(drops).toEqual([]);
  await expect(page.locator("[data-testid=held-reply]")).toHaveCount(0);
  await expect(page.getByText("初稿示例段落", { exact: false })).toHaveCount(0);
  await expect(page.locator(".bh-bot-block").last()).toContainText("改稿第 1 节");
});
