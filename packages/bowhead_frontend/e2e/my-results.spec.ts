import { expect, test } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";
import { mockResultLibrary } from "./_result-library";

test.use({ locale: "zh-CN" });
test.setTimeout(180_000);

test("opens the delivered version without a conversation and filters without pushing the list", async ({ page }, testInfo) => {
  await mockAuthedApp(page, { fileLibrary: true, myResults: true });
  const time = "2026-12-10T11:00:00Z";
  const item = {
    file_id: "art_b_2",
    lineage_id: "art_b",
    kind: "tool_data",
    source: "sandbox_output",
    mime: "text/plain",
    mime_family: "text",
    filename: "销售分析周报.txt",
    trust: "trusted",
    views: ["deliverables", "run", "all"],
    size: 212,
    created_at: time,
    delivered_at: time,
    version_count: 2,
    version_no: 2,
  };
  const file = {
    kind: "artifact",
    key: "artifact:art_b",
    file_id: item.file_id,
    title: item.filename,
    version_no: 2,
    format: "TXT",
    mime: item.mime,
    event_at: time,
    created_at: time,
    capabilities: ["download"],
  };
  const report = {
    kind: "report",
    key: "report:cv_sample",
    canvas_id: "cv_sample",
    session_id: "s_sample",
    title: "2025 年经营会复盘",
    status: "active",
    effective_status: "active",
    shared: false,
    sections_count: 1,
    event_at: time,
    created_at: time,
    capabilities: ["open"],
  };
  await page.route("**/api/v1/results/library/query", (route) => {
    const body = route.request().postDataJSON();
    const items = (body.view === "reports" ? [report] : body.view === "deliverables" ? [file] : [file, report]).filter((row) =>
      row.title.includes(body.q),
    );
    return route.fulfill({ json: { items, issues: [], next_cursor: null, selection: null } });
  });
  await page.route("**/api/v1/files/library/items/art_b_2", (route) => route.fulfill({ json: item }));
  await page.route("**/api/v1/files/art_b_2/preview?**", (route) =>
    route.fulfill({
      json: {
        family: "text",
        text: "华东销售复盘 · 第51期\n\n重点事项：本次复核覆盖门店盘点、异常订单和次日交接。\n\n1. 上海门店已完成当日对账。\n2. 三项库存差异等待负责人确认。\n3. 次日跟进记录已归档。",
        mode: "text",
      },
    }),
  );
  await page.route("**/api/v1/canvas/by-session/s_sample**", (route) =>
    route.fulfill({
      json: {
        canvas: {
          id: "cv_sample",
          sessionId: "s_sample",
          workspaceId: "ws_smoke",
          title: report.title,
          createdAt: time,
          updatedAt: time,
          status: "active",
        },
        sections: [{ id: "sec_sample", kind: "narrative", markdown: "本年度经营复盘摘要" }],
      },
    }),
  );
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/results/", { waitUntil: "domcontentloaded", timeout: 100_000 });
    const first = page.getByRole("button", { name: item.filename });
    await expect(first).toBeVisible({ timeout: 60000 });
    if (width <= 768) {
      const choices = page.locator(".results-library-tools").getByRole("radiogroup");
      const group = (await choices.boundingBox())!;
      const last = (await choices.getByRole("radio").last().boundingBox())!;
      expect(Math.abs(group.x + group.width - last.x - last.width)).toBeLessThan(5);
    }
    const preview = page.getByText(/华东销售复盘/).first();
    if (width < 768) await expect(preview).toHaveCount(0);
    else await expect(preview).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("list-" + width + ".png") });
    const y = (await first.boundingBox())!.y;
    await page.getByRole("button", { name: "筛选", exact: true }).click();
    await expect(page.getByText("最早优先", { exact: true })).toBeVisible();
    expect((await first.boundingBox())!.y).toBe(y);
    await page.keyboard.press("Escape");
    await first.click();
    await expect(preview).toBeVisible();
    await expect(page.getByRole("link", { name: "下载", exact: true })).toHaveAttribute("href", /files\/art_b_2$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("reader-" + width + ".png") });
    await page.locator(".library-reader-back:visible, .library-reader-close:visible").first().click();
    await expect(first).toBeFocused();
    await page.getByRole("button", { name: report.title }).click();
    await expect(page.locator(".library-reader-head").getByText(report.title)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("report-" + width + ".png") });
  }
});

test("keeps report and delivery bookmarks distinct from file management", async ({ page }) => {
  await mockAuthedApp(page, { fileLibrary: true, myResults: true });
  await page.route("**/api/v1/results/library/query", (route) =>
    route.fulfill({ json: { items: [], issues: [], next_cursor: null, selection: null } }),
  );
  await page.route("**/api/v1/files/library?**", (route) => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.goto("/reports/?q=week");
  await expect(page).toHaveURL(/\/results\/\?view=reports&q=week/, { timeout: 45000 });
  await page.goto("/files/?view=deliverables&session_id=ses_week&source_title=old");
  await expect(page).toHaveURL(/\/results\/\?view=deliverables&source_session_id=ses_week/, { timeout: 45000 });
  const request = page.waitForRequest((req) => req.url().includes("/api/v1/files/library?"));
  await page.goto("/files/");
  expect(new URL((await request).url()).searchParams.get("view")).toBe("all");
  await expect(page).toHaveURL(/\/files\/\?view=all$/);
});

test("lets a phone reader return during a slow detail request without discarding later pages", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAuthedApp(page, { fileLibrary: true, myResults: true });
  const requests: string[] = [];
  await page.route("**/api/v1/results/library/query", (route) => {
    const body = route.request().postDataJSON();
    requests.push(body.cursor ?? "start");
    const key = body.cursor ? "second" : "first";
    return route.fulfill({
      json: {
        items: [
          {
            kind: "artifact",
            key: "artifact:" + key,
            file_id: key,
            title: key + ".txt",
            mime: "text/plain",
            format: "TXT",
            version_no: 1,
            event_at: "2026-12-10T11:00:00Z",
            capabilities: ["download"],
          },
        ],
        issues: [],
        next_cursor: body.cursor ? null : "more",
        selection: null,
      },
    });
  });
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/v1/files/library/items/second", async (route) => {
    await slow;
    await route.abort();
  });
  await page.goto("/results/");
  const list = page.locator(".library-list");
  await list.getByRole("button", { name: /加载更多|查看更多/ }).click({ timeout: 15000 });
  const second = list.getByRole("button", { name: "second.txt" });
  const loaded = requests.slice();
  expect(loaded.at(-1)).toBe("more");
  await second.click();
  await expect(page).toHaveURL(/artifact_id=second/);
  await page.getByRole("button", { name: "返回列表" }).click();
  await expect(second).toBeFocused();
  await expect(page).toHaveURL(/\/results\/$/);
  expect(requests).toEqual(loaded);
  finish();
});

test.describe("Touch search", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("keeps the search term while changing views and recovers an incomplete list", async ({ page }) => {
    await mockAuthedApp(page, { fileLibrary: true, myResults: true });
    const common = { event_at: "2026-12-10T11:00:00Z", created_at: "2026-12-10T11:00:00Z", capabilities: [] };
    const report = { ...common, kind: "report", key: "report:cv_year", canvas_id: "cv_year", title: "年度复盘" };
    const slides = {
      ...common,
      kind: "artifact",
      key: "artifact:art_year",
      file_id: "art_year",
      title: "年度复盘.pptx",
      format: "PPTX",
      mime: "application/vnd.ms-powerpoint",
    };
    const plan = { ...slides, key: "artifact:art_plan", file_id: "art_plan", title: "周末备货计划.xlsx", format: "XLSX" };
    let fail = true;
    await page.route("**/api/v1/results/library/query", (route) => {
      const body = route.request().postDataJSON();
      const partial = body.q === report.title && fail;
      if (partial) fail = false;
      const items = (partial || body.view === "deliverables" ? [slides, plan] : [report, slides, plan]).filter((row) =>
        row.title.includes(body.q),
      );
      return route.fulfill({
        json: {
          items,
          issues: partial ? [{ source: "reports", code: "results_source_unavailable" }] : [],
          next_cursor: null,
          selection: null,
        },
      });
    });
    await page.goto("/results/");
    const search = page.locator(".results-library-tools input");
    const list = page.locator(".library-list");
    const deliveries = page.getByRole("radio", { name: "交付文件" });
    await expect(deliveries).toBeVisible({ timeout: 30000 });
    expect((await deliveries.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await search.fill(report.title);
    await expect(page.getByText(/报告暂时无法加载/)).toBeVisible();
    await expect(list.getByRole("button")).toHaveCount(1);
    await page.getByRole("button", { name: "重试", exact: true }).tap();
    await expect(list.getByRole("button")).toHaveCount(2);
    await deliveries.tap();
    await expect(search).toHaveValue(report.title);
    await expect(list.getByRole("button")).toHaveCount(1);
    await search.fill("周末备货计划");
    await expect(list.getByText(plan.title)).toBeVisible();
    await search.fill("Missing");
    await expect(list.getByRole("link", { name: "在全部文件中搜索" })).toHaveAttribute("href", "/files/?view=all&q=Missing");
  });
});

test("keeps the reviewed report selected after sorting, then closes the archived report", async ({ page }) => {
  await mockResultLibrary(page);
  await page.goto("/results/?view=reports&sort=oldest");
  const reader = page.locator(".library-reader");
  const list = page.locator(".library-list");
  const south = list.getByRole("button", { name: /南区经营报告/ });
  await expect(south).toBeVisible({ timeout: 30000 });
  await south.focus();
  await south.press("Enter");
  await expect(reader).toBeFocused();
  const more = reader.locator(".ui-row-more");
  await expect(more).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(reader.getByRole("link", { name: "在会话中编辑" })).toBeFocused();
  await more.click();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await more.click();
  await page.getByRole("menuitem", { name: "标记为已核对" }).click();
  await expect(list.getByRole("button").first()).toHaveAccessibleName(/北区/);
  await expect(reader.locator("strong").first()).toHaveText("南区经营报告");
  await expect(reader.locator(".rc-badge").first()).toContainText("已核对");
  await expect(list.locator('[aria-current="true"]')).toContainText("已核对");
  await page.keyboard.press("Escape");
  await expect(south).toBeFocused();
  const icon = list.locator(".ui-list-row-leading").last();
  const box = (await icon.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(/canvas_id=cv_0/);
  await more.click();
  await page.getByRole("menuitem", { name: "归档", exact: true }).click();
  await expect(reader).toHaveCount(0);
  await expect(list.getByRole("button")).toHaveCount(1);
  await expect(page).not.toHaveURL(/canvas_id/);
  await page.locator(".ui-filter-chip-remove").press("Enter");
  await expect(page.locator(".results-library-tools .ui-filter-menu-button")).toBeFocused();
});

test("distinguishes repeated names and retries history and pagination in place", async ({ page }, testInfo) => {
  const calls = await mockResultLibrary(page, true);
  await page.goto("/results/?scope=all_spaces&view=deliverables");
  const list = page.locator(".library-list");
  const reader = page.locator(".library-reader");
  await expect(list.getByRole("button", { name: /南区.*商超/ })).toHaveCount(1);
  await expect(list.getByRole("button", { name: /南区.*零售/ })).toHaveCount(1);
  await expect(list.getByRole("button", { name: /北区/ })).toHaveCount(1);
  await expect(reader.locator(".library-reader-source")).toContainText("保存");
  await expect(reader.locator(".library-reader-source")).toContainText("南区");
  await page.screenshot({ path: testInfo.outputPath("dense.png") });
  const before = calls.queries;
  await reader.locator(".ui-row-more").click();
  await expect(page.locator(".ui-row-menu [role=separator]")).toHaveCount(2);
  await page.getByRole("menuitem", { name: "版本历史" }).click();
  const dialog = page.getByRole("dialog", { name: "版本历史" });
  await dialog.getByRole("button", { name: "重试" }).click();
  const received = dialog.getByRole("button", { name: /第 1 版.*交付/ });
  await expect(received).toBeVisible();
  await expect(dialog.getByRole("button", { name: /第 2 版.*保存/ })).toBeFocused();
  expect(calls.versions).toBe(2);
  expect(calls.queries).toBe(before);
  await page.screenshot({ path: testInfo.outputPath("versions.png") });
  await received.press("Enter");
  await expect(reader.getByRole("link", { name: "下载" })).toHaveAttribute("href", /files\/art_old$/);
  await expect(reader.locator(".library-reader-source")).toContainText("交付");
  await list.getByRole("button", { name: /加载更多|查看更多/ }).click();
  await expect(list.getByRole("alert")).toContainText("后续成果加载失败");
  await expect(list.getByRole("listitem")).toHaveCount(50);
  await expect(reader.locator(".library-reader-source")).toContainText("交付");
  await list.getByRole("button", { name: "重试" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(51);
  expect(calls.pages).toBe(2);
  await expect(list.getByRole("button").last()).toBeFocused();
  await expect(list.getByRole("status")).toContainText("51");
  await reader.locator(".ui-row-more").click();
  await page.getByRole("menuitem", { name: "版本历史" }).click();
  await dialog.getByRole("button", { name: /第 2 版.*保存/ }).press("Enter");
  await expect(reader.getByRole("link", { name: "下载" })).toHaveAttribute("href", /files\/art_0$/);
  await expect(reader).toBeFocused();
  await expect(list.getByRole("listitem")).toHaveCount(51);
  await page.keyboard.press("Escape");
  await expect(list.getByRole("button").first()).toBeFocused();
});

test("drops the list and preview when paging loses access, preserving filters", async ({ page }) => {
  await mockResultLibrary(page);
  await page.goto("/results/?view=deliverables&sort=oldest");
  await expect(page.locator(".library-reader-source")).toBeVisible();
  await page.route("**/api/v1/results/library/query", (route) =>
    route.fulfill({ status: 403, json: { detail: { code: "results_space_unavailable" } } }),
  );
  await page
    .locator(".library-list")
    .getByRole("button", { name: /加载更多|查看更多/ })
    .click();
  await expect(page.getByText(/无法确认空间访问权限/)).toBeVisible();
  await expect(page.locator(".library-reader, .library-list .ui-list-row")).toHaveCount(0);
  await expect(page.locator(".ui-filter-chip-label")).toHaveText("最早优先");
});

test.describe("Narrow reading controls", () => {
  test.use({ locale: "de-DE", viewport: { width: 320, height: 780 }, hasTouch: true });
  test("keeps filters tappable and reader commands available after scrolling", async ({ page }, testInfo) => {
    await mockResultLibrary(page);
    await page.goto("/results/?view=reports&sort=oldest");
    const tabs = page.locator(".results-library-tools .ui-segmented");
    await expect(tabs).toBeVisible();
    expect(await tabs.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    for (const selector of [".ui-filter-chip-remove", ".ui-filter-chips-clear"]) {
      const bounds = (await page.locator(selector).boundingBox())!;
      expect(Math.min(bounds.height, bounds.width)).toBeGreaterThanOrEqual(44);
    }
    for (const kind of ["report", "file"]) {
      if (kind === "file") await tabs.getByRole("radio").nth(2).tap();
      await page.locator(".library-list .ui-list-row-open").first().tap();
      const reader = page.locator(".library-reader");
      await expect(reader.locator(".ui-row-more")).toBeVisible();
      await expect.poll(() => reader.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(900);
      await reader.evaluate((node) => {
        node.scrollTop = 1200;
      });
      const back = reader.locator(".library-reader-back");
      await expect(back).toBeInViewport({ ratio: 1 });
      await expect(reader.locator(".ui-row-more")).toBeInViewport({ ratio: 1 });
      await expect(reader.locator(".artifact-viewer-title")).not.toBeInViewport();
      expect(await reader.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(kind + "-scrolled.png") });
      await back.tap();
      await expect(page.locator(".library-list .ui-list-row-open").first()).toBeFocused();
    }
  });
});
