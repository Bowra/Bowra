import { expect, test, type Page, type Route } from "@playwright/test";

import { parseResultsQueryResponse, type ResultItemDTO, type ResultsQueryRequest, type ResultsQueryResponse } from "../../lib/results-api";

// The mobile Results tab announces unseen output as `成果，有新内容`.
const RESULTS_TAB = /^成果(，有新内容)?$/;
// The Results list's accessible name.
const LIST_LABEL = "全部成果列表";

const apiPort = process.env.PLAYWRIGHT_API_PORT ?? "18080";

function artifact(id: string, secondary: "data" | "input", position: number): ResultItemDTO {
  return {
    key: `artifact:${id}`, object_type: "artifact", title: `${id}.csv`,
    primary_group: "evidence", secondary_group: secondary, viewer_profile: "table", status: "ready",
    route: { type: "artifact", artifact_id: id, default_mode: "preview" },
    capabilities: ["download", "view_details"], relation_roles: [], execution: null, version: null, position,
    display_context: {
      source_role: secondary === "input" ? "user_upload" : "data_query",
      output_role: null, execution_label: null, occurred_at: null, duplicate_ordinal: null, duplicate_count: null,
    },
    artifact_metadata: {
      mime: "text/csv", size: 10, source: "bi_fetch_rows", kind: "tool_data", origin: "query", trust: "trusted",
      created_at: "2026-09-08T00:00:00Z", producer_kind: null,
    },
  };
}

function fixtures(sessionId: string): ResultItemDTO[] {
  return [{
    ...artifact("report", "data", 1), key: `report:cv_${sessionId}`, object_type: "report",
    title: "E2E 报告", primary_group: "deliverables", secondary_group: null, viewer_profile: "report",
    route: { type: "report" }, capabilities: ["read_report"], artifact_metadata: null,
  }, artifact("analysis-data", "data", 2), artifact("uploaded-input", "input", 3)];
}

async function respond(route: Route) {
  const request = route.request().postDataJSON() as ResultsQueryRequest;
  const sessionId = new URL(route.request().url()).pathname.split("/")[4];
  const all = fixtures(sessionId);
  const items = all.filter((item) => (!request.query || item.title.includes(request.query))
    && (!request.filters || request.filters.primary === "all" || request.filters.primary === item.primary_group)
    && (!request.filters || request.filters.secondary === "all" || request.filters.secondary === item.secondary_group));
  const payload: ResultsQueryResponse = {
    dto_version: 1, capability: { complete_list: true, scale_nav: true }, snapshot_token: JSON.stringify(request.filters ?? {}),
    items, authorized_total: all.length, matched_total: items.length, loaded_count: items.length,
    group_counts: {
      deliverables: items.filter((item) => item.primary_group === "deliverables").length,
      evidence: items.filter((item) => item.primary_group === "evidence").length,
      data: items.filter((item) => item.secondary_group === "data").length,
      code: items.filter((item) => item.secondary_group === "code").length,
      input: items.filter((item) => item.secondary_group === "input").length,
    },
    page_start: 0, next_cursor: null, previous_cursor: null, has_more: false,
    projection_status: { report_relations: "ready", execution_relations: "unavailable", export_relations: "degraded" },
    projection_revision: "revision", new_results: { count: null, projection_changed: false }, resolved_current_key: null,
  };
  await route.fulfill({ json: parseResultsQueryResponse(payload) });
}

/** Sends the scenario's question and opens the Results list from the report's ‹ Results. */
async function openList(page: Page, handler: (route: Route) => Promise<void>) {
  await page.request.post(`http://127.0.0.1:${apiPort}/api/v1/_test/reset`);
  await page.route("**/api/v1/results/capabilities", (route) => route.fulfill({ json: {
    dto_version: 1, workspace: true, complete_list: true, scale_nav: true, max_page_size: 50,
  } }));
  await page.route("**/api/v1/sessions/*/results/query", handler);
  await page.goto("/");
  const composer = page.locator("textarea").first();
  await expect(composer).toBeVisible();
  await composer.fill("resultsworkspace");
  const sent = page.waitForResponse((response) => response.url().endsWith("/api/v1/chat/send"));
  await composer.press("Enter");
  const { turn_id: turnId, session_id: sessionId } = await (await sent).json();
  await expect(page.locator('[data-presentation="results-reading"]')).toHaveCount(1);
  // The mock stores Canvas, but its session-detail fixture otherwise has no turns.
  const detail = await (await page.request.get(`/api/v1/sessions/${sessionId}`)).json();
  await page.route(`**/api/v1/sessions/${sessionId}`, (route) => route.fulfill({ json: {
    ...detail, turns: [{ id: turnId, seq: 1, user_text: "resultsworkspace", intent: "analysis", status: "completed",
      started_at: "2026-09-08T00:00:00Z", ended_at: "2026-09-08T00:00:01Z", final_answer: "报告已生成",
      trace_steps: [], summary: null }],
  } }));
  // Results stays closed after a Turn: open it from its tab on a phone and from its strip on a desktop.
  if (page.viewportSize()!.width < 768) await page.getByRole("tab", { name: RESULTS_TAB }).click();
  else await page.locator(".v2-ws-edge--canvas").click();
  await page.getByRole("button", { name: "返回成果列表", exact: true }).first().click();
  await expect(page).toHaveURL(/results=all/);
  const pane = page.getByRole("region", { name: LIST_LABEL, exact: true });
  await expect(pane.getByRole("list", { name: LIST_LABEL, exact: true })).toHaveAttribute("aria-busy", "false");
  return pane;
}

for (const width of [412, 1280, 1440]) {
  test(`filter pending → failure → retry commits one coherent view (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    let delayed: Route | undefined;
    let failInput = true;
    const pane = await openList(page, async (route) => {
      const request = route.request().postDataJSON() as ResultsQueryRequest;
      if (failInput && request.surface === "explorer" && request.filters?.secondary === "input") delayed = route;
      else await respond(route);
    });
    const report = pane.getByRole("button", { name: /E2E 报告/ });
    await expect(report).toBeVisible();
    await pane.getByRole("button", { name: /类型：全部/ }).click();
    await page.getByRole("menuitemradio", { name: "输入文件", exact: true }).click();
    await expect.poll(() => Boolean(delayed)).toBe(true);
    // While the new view loads, the list keeps the view it had and says what it is changing to.
    await expect(pane).toContainText("正在更新为：输入文件");
    await expect(report).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`filter-pending-${width}.png`) });

    await delayed!.fulfill({ status: 503, json: { detail: { error: { code: "results_read_model_unavailable" } } } });
    await expect(pane).toContainText("未能更新为：输入文件");
    await expect(report).toBeVisible();
    failInput = false;
    await pane.getByRole("button", { name: "重试", exact: true }).click();
    await expect(pane.getByRole("button", { name: /uploaded-input\.csv/ })).toBeVisible();
    await expect(report).toHaveCount(0);
    await expect(pane).not.toContainText("正在更新为");
    await expect(pane).not.toContainText("未能更新为");
    await page.screenshot({ path: testInfo.outputPath(`filter-committed-${width}.png`) });

    // The filter lives in the list's history entry, so a reload shows the same view.
    await page.reload();
    if (width < 768) await page.getByRole("tab", { name: RESULTS_TAB }).click();
    await expect(pane.getByRole("button", { name: /uploaded-input\.csv/ })).toBeVisible();
    await expect(pane.getByRole("button", { name: /类型：输入文件/ })).toBeVisible();
    await expect(pane.getByRole("button", { name: /E2E 报告/ })).toHaveCount(0);
  });
}
