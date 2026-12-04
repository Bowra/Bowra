import { expect, test, type Page } from "@playwright/test";

// The Results list (docs/sprints/results-pane-redesign-2026-11-29/tech-design.md §3–§5): the report shows on open
// (D3); ‹ Results opens the sectioned list; a row opens one level below it and ‹ Results / browser Back return to it;
// × closes from the list. Set RESULTS_LIST_SHOTS to a directory to keep screenshots of each screen.

const apiPort = process.env.PLAYWRIGHT_API_PORT ?? "18080";
const shots = process.env.RESULTS_LIST_SHOTS;

type Item = Record<string, unknown>;

function artifact(id: string, title: string, primary: string, secondary: string | null, size: number, extra: Item = {}): Item {
  return {
    key: `artifact:${id}`,
    object_type: "artifact",
    title,
    primary_group: primary,
    secondary_group: secondary,
    viewer_profile: title.endsWith(".pptx") ? "document" : "table",
    status: "ready",
    route: { type: "artifact", artifact_id: id, default_mode: "preview" },
    capabilities: ["download", "view_details", "view_raw"],
    relation_roles: [],
    execution: null,
    display_context: {
      source_role: "sandbox",
      output_role: null,
      execution_label: null,
      occurred_at: new Date(Date.now() - 45 * 60_000).toISOString(),
      duplicate_ordinal: null,
      duplicate_count: null,
    },
    position: 0,
    version: null,
    artifact_metadata: {
      mime: title.endsWith(".pptx") ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" : "text/csv",
      size,
      source: "python_sandbox",
      kind: "deliverable",
      origin: "compute",
      trust: "trusted",
      created_at: "2026-11-29T10:00:00Z",
      producer_kind: "python_sandbox",
    },
    ...extra,
  };
}

const REPORT: Item = {
  ...artifact("report", "E2E 报告", "deliverables", null, 0),
  key: "report:cv_s_e2e",
  object_type: "report",
  viewer_profile: "report",
  route: { type: "report" },
  capabilities: ["read_report", "edit_report", "export_report"],
  artifact_metadata: null,
};
const DELIVERABLES = [
  artifact("art_stdout", "门店结构.csv", "deliverables", null, 1229, { relation_roles: ["report_chart_data"] }),
  artifact("art_prov", "省份结构.csv", "deliverables", null, 166, { relation_roles: ["report_chart_data"] }),
  artifact("art_deck", "经营复盘.pptx", "deliverables", null, 482_000, { lineage: { number: 2, count: 2 } }),
];
const DATA = Array.from({ length: 8 }, (_, index) => artifact(
  `art_data_${index}`,
  `2026年1-11月营业额_按省份_${index}.csv`,
  "evidence",
  "data",
  2100 + index * 300,
  { display_context: { source_role: "sandbox", output_role: "run_output", execution_label: "Python 运行 3", occurred_at: new Date(Date.now() - 50 * 60_000).toISOString(), duplicate_ordinal: null, duplicate_count: null } },
));

async function installResultsApi(page: Page) {
  await page.route((url) => url.pathname === "/api/v1/results/capabilities", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ dto_version: 1, workspace: true, complete_list: true, scale_nav: true, max_page_size: 50 }),
  }));
  await page.route((url) => /^\/api\/v1\/sessions\/[^/]+\/results\/query$/.test(url.pathname), async (route) => {
    const request = route.request().postDataJSON() as { filters?: { secondary?: string }; query?: string };
    const all = [REPORT, ...DELIVERABLES, ...DATA];
    const items = request.filters?.secondary === "data"
      ? DATA
      : request.query?.trim()
        ? all.filter((item) => String(item.title).includes(request.query!.trim()))
        : all;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        dto_version: 1,
        capability: { complete_list: true, scale_nav: true },
        snapshot_token: "snapshot",
        items: items.map((item, index) => ({ ...item, position: index + 1 })),
        authorized_total: 305,
        matched_total: items === all ? 305 : items.length,
        group_counts: { deliverables: 4, evidence: 301, data: 299, code: 1, input: 1 },
        loaded_count: items.length,
        page_start: 0,
        next_cursor: null,
        previous_cursor: null,
        has_more: items === all,
        projection_status: { report_relations: "ready", execution_relations: "ready", export_relations: "ready" },
        projection_revision: "revision",
        new_results: { count: 0, projection_changed: false },
        resolved_current_key: null,
      }),
    });
  });
}

async function shoot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
}

/** Sends the scenario's question, then opens Results: its strip on a desktop, its tab on a phone. */
async function openConversation(page: Page, phone = false) {
  await page.goto("/");
  const textarea = page.locator("textarea").first();
  await expect(textarea).toBeVisible({ timeout: 15_000 });
  await textarea.fill("resultsworkspace");
  await textarea.press("Enter");
  await expect(page.getByText("完成。")).toBeVisible({ timeout: 20_000 });
  if (phone) await page.locator(".v2-ws-mobile-tab").last().click();
  else await page.locator(".v2-ws-edge--canvas").click();
  await expect(page.locator(".v2-ws-right")).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await page.request.post(`http://127.0.0.1:${apiPort}/api/v1/_test/reset`);
  await installResultsApi(page);
});

test("the list is the pane's home and an object opens one level below it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openConversation(page);
  const back = page.getByRole("button", { name: "返回成果列表" });
  await expect(back).toBeVisible();
  await shoot(page, "1-report");

  await back.click();
  await expect(page).toHaveURL(/results=all/);
  await expect(page.getByRole("heading", { name: "成果", exact: true })).toBeVisible();
  await expect(page.getByText("305", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /分析依据/ })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: /门店结构\.csv/ })).toContainText("CSV · 1 KB");
  await shoot(page, "2-list");

  await page.getByRole("button", { name: /分析依据/ }).click();
  await expect(page.getByRole("button", { name: "显示全部 299 个" })).toBeVisible();
  await shoot(page, "3-list-evidence");

  await page.getByRole("button", { name: /经营复盘\.pptx/ }).click();
  await expect(page).toHaveURL(/result=art_deck/);
  await expect(page).not.toHaveURL(/results=all/);
  await shoot(page, "4-file");

  await page.getByRole("button", { name: "返回成果列表" }).click();
  await expect(page).toHaveURL(/results=all/);
  // Back at the row that was opened, and the list was not loaded again.
  await expect(page.getByRole("button", { name: /经营复盘\.pptx/ }).last()).toBeFocused();

  // Browser Back from an object opened in the list returns to the list as well.
  await page.getByRole("button", { name: /省份结构\.csv/ }).click();
  await expect(page).toHaveURL(/result=art_prov/);
  await page.goBack();
  await expect(page).toHaveURL(/results=all/);
  await expect(page.getByRole("button", { name: /省份结构\.csv/ }).last()).toBeFocused();

  await page.getByRole("button", { name: "显示全部 299 个" }).click();
  await expect(page.getByRole("button", { name: /类型：数据/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /2026年1-11月营业额_按省份_7\.csv/ })).toBeVisible();
  await shoot(page, "5-list-filtered");

  // Maximized, the list stays beside the open object (D5) and can be hidden.
  await page.getByRole("button", { name: /2026年1-11月营业额_按省份_3\.csv/ }).click();
  await expect(page).toHaveURL(/result=art_data_3/);
  await page.getByRole("button", { name: /^放大/ }).click();
  const column = page.getByRole("complementary", { name: "成果导航" });
  await expect(column).toBeVisible();
  await expect(column.getByRole("button", { name: /2026年1-11月营业额_按省份_3\.csv/ })).toHaveAttribute("aria-current", "true");
  await shoot(page, "8-maximized");
  await column.getByRole("button", { name: "收起成果列表" }).click();
  await expect(column).toBeHidden();
  await shoot(page, "9-maximized-hidden");
  await page.getByRole("button", { name: "显示成果列表" }).click();
  await expect(column).toBeVisible();

  await page.getByRole("button", { name: "关闭成果并返回对话独占视图" }).click();
  await expect(page).not.toHaveURL(/results=/);
  await expect(page.locator(".v2-ws-edge--canvas")).toBeVisible();
});

test("a phone shows the list and the viewer one at a time", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openConversation(page, true);
  const back = page.getByRole("button", { name: "返回成果列表" }).first();
  await expect(back).toBeVisible({ timeout: 10_000 });
  await back.click();
  await expect(page.getByRole("heading", { name: "成果", exact: true })).toBeVisible();
  const row = page.getByRole("button", { name: /门店结构\.csv/ }).first();
  await expect(row).toBeVisible();
  await shoot(page, "6-phone-list");
  await row.click();
  await expect(page).toHaveURL(/result=art_stdout/);
  // One pane at a time on a phone: no maximize.
  await expect(page.getByRole("button", { name: /^放大|退出放大/ })).toHaveCount(0);
  // The file's toolbar takes the header's place under the top bar; toasts start below it.
  const toolbarBottom = await page.locator(".result-file-toolbar").evaluate((element) => Math.ceil(element.getBoundingClientRect().bottom));
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--toast-top-clearance")))
    .toBe(`${toolbarBottom}px`);
  await shoot(page, "7-phone-file");
});

test("an export failure's toast leaves the Results header reachable", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // The export cannot start (116, 1.8.9: the page no longer showed the saved report). Its error toast stays until
  // closed, so it must not sit on the header's buttons. The mock has no V2 export, so its copy is covered by
  // lib/use-canvas-export.test.tsx instead.
  await page.route(/\/api\/v1\/canvas\/[^/]+\/exports?$/, (route) => (
    route.request().method() === "POST" ? route.fulfill({ status: 409, json: { detail: "conflict" } }) : route.fallback()
  ));
  await openConversation(page);
  await page.locator(".v2-ws-right .ws-export").click();
  await page.getByRole("menuitem", { name: /Excel 表格/ }).click();
  await expect(page.locator(".rho-toast-error")).toBeVisible();
  await shoot(page, "10-export-failed");

  // The toast stack starts below the Results header, so its buttons are not covered.
  const clearance = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--toast-top-clearance"));
  expect(await clearance()).not.toBe("");
  for (const name of ["编辑此报告", "分享报告", "更多操作", "放大成果（隐藏对话）", "关闭成果并返回对话独占视图"]) {
    const box = (await page.locator(".v2-ws-right-head").getByRole("button", { name, exact: true }).boundingBox())!;
    const hit = await page.evaluate(([x, y]) => {
      const button = document.elementFromPoint(x, y)?.closest("button");
      return button?.getAttribute("aria-label") ?? button?.textContent?.trim();
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    expect(hit, name).toBe(name);
  }

  // With Results closed there is no header to clear and the stack returns under the top bar.
  await page.getByRole("button", { name: "关闭成果并返回对话独占视图" }).click();
  await expect.poll(clearance).toBe("");
});
