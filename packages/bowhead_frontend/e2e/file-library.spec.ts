import { test, expect } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

test.use({ locale: "en-US" });
test.setTimeout(150_000);
test.beforeEach(({ page }, testInfo) => {
  page.on("pageerror", (error) => {
    void testInfo.attach("page-error", {
      body: error.message,
      contentType: "text/plain",
    });
  });
});

for (const width of [1440, 390]) {
  test.describe("Files at " + width, () => {
    test.use({ viewport: { width, height: 900 }, locale: "en-US" });
    test("opens delivered content and loads storage only on entry", async ({ page }) => {
      await mockAuthedApp(page, {
        fileLibrary: true,
        subagentManagement: true,
      });
      const item = {
        file_id: "art_libbrowse001",
        lineage_id: "art_libbrowse001",
        kind: "deliverable",
        source: "sandbox_output",
        mime: "text/plain",
        mime_family: "text",
        filename: "Findings.txt",
        trust: "trusted",
        views: ["deliverables", "all"],
        size: 18,
        created_at: "2026-10-02T11:00:00Z",
        delivered_at: "2026-10-03T11:00:00Z",
        version_count: 1,
      };
      const other = {
        ...item,
        file_id: "art_libbrowse002",
        filename: "Notes.txt",
        lineage_id: "art_libbrowse002",
      };
      const allFiles = Array.from({ length: 50 }, (_, index) => ({
        ...item,
        file_id: "art_storage" + index,
        filename: "Storage file " + index + ".txt",
      }));
      let trashFiles = [item, other].map((file) => ({
        ...file,
        views: ["trash"],
        deleted_at: "2026-11-20T10:00:00Z",
        recover_until: "2026-12-20T10:00:00Z",
      }));
      const purgeRequests: string[][] = [];
      const allQueries: string[] = [];
      await page.route("**/api/v1/files/purge", (route) => {
        const ids = route.request().postDataJSON().artifact_ids;
        purgeRequests.push(ids);
        trashFiles = trashFiles.filter((file) => !ids.includes(file.file_id));
        return route.fulfill({ json: { purged: ids.length, kb_blocked: 0 } });
      });
      await page.route("**/api/v1/files/art_libbrowse002/restore", (route) => {
        trashFiles = trashFiles.filter((file) => file.file_id !== other.file_id);
        return route.fulfill({ json: other });
      });
      let deliverSearch: (() => void) | undefined;
      let searches = 0;
      let sourceReads = 0;
      await page.route("**/api/v1/files/library/sources?**", (route) => {
        sourceReads++;
        return route.fulfill({ json: [{ id: "s_archive", title: "Older conversation" }] });
      });
      let summaries = 0,
        previews = 0;
      await page.route("**/api/v1/files/library?**", async (route) => {
        searches++;
        const params = new URL(route.request().url()).searchParams;
        if (params.get("view") === "all") allQueries.push(params.get("sort") ?? "date");
        if (params.get("q") === "no such delivery")
          await new Promise<void>((resolve) => {
            deliverSearch = resolve;
          });
        return route.fulfill({
          json: {
            items: params.has("q")
              ? []
              : params.get("view") === "trash"
                ? trashFiles
                : params.get("view") === "all"
                  ? allFiles
                  : [item, other],
            next_cursor: null,
          },
        });
      });
      await page.route("**/api/v1/files/library/summary", (route) => {
        summaries++;
        return route.fulfill({
          json: {
            counts: { all: 50, deliverables: 35, uploads: 18, run: 5, trash: trashFiles.length },
            bytes: { assets: 16384, run: 8192, trash: 8 * trashFiles.length },
            storage_quota: { used_bytes: 24592, limit_bytes: 65536, remaining_bytes: 40944 },
          },
        });
      });
      await page.route("**/api/v1/files/art_libbrowse001/preview?**", (route) => {
        previews++;
        return route.fulfill({
          json: { family: "text", text: "Quarterly findings", mode: "text" },
        });
      });
      const openedAt = Date.now();
      await page.goto("/files/", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("link", { name: "Deliverables" })).toHaveAttribute("aria-current", "page", {
        timeout: 45_000,
      });
      const row = page.getByRole("button", { name: "Findings.txt" });
      await expect(row).toBeVisible();
      if (width === 390) {
        expect(previews).toBe(0);
        await row.click();
      }
      await expect(page.getByText("Quarterly findings", { exact: true })).toBeVisible();
      expect(previews).toBe(1);
      test.info().annotations.push({
        type: "content-visible-ms",
        description: String(Date.now() - openedAt),
      });
      expect(summaries).toBe(0);
      const reader = page.locator(".library-reader");
      await expect(reader.locator(".artifact-viewer-title strong")).toHaveText(item.filename);
      await expect(reader.locator(".dr-head")).toHaveCount(0);
      if (width === 390) {
        await reader.getByRole("button", { name: "Back to list", exact: true }).click();
        await expect(row).toBeFocused();
      }
      await page.screenshot({ animations: "disabled", path: test.info().outputPath("files-deliverables.png") });
      const search = page.getByRole("searchbox", {
        name: "Search files or conversations",
      });
      const count = searches;
      await search.fill(" ");
      await expect(row).toBeVisible();
      await search.press("Backspace");
      await expect(row).toBeVisible();
      expect(searches).toBe(count);
      const list = page.locator(".library-list");
      const top = await list.evaluate((node) => node.getBoundingClientRect().top);
      const tabs = page.getByRole("navigation", { name: "Files", exact: true }).getByRole("link");
      expect(
        await tabs.evaluateAll(
          (nodes) => nodes[1].getBoundingClientRect().left - nodes[0].getBoundingClientRect().right,
        ),
      ).toBeCloseTo(20, 0);
      const filters = page.getByRole("button", {
        name: "Filters",
        exact: true,
      });
      await filters.click();
      const dialog = page.getByRole("dialog", { name: "Filters" });
      await expect(dialog).toBeVisible();
      expect(await list.evaluate((node) => node.getBoundingClientRect().top)).toBe(top);
      expect(sourceReads).toBe(0);
      await page.screenshot({ animations: "disabled", path: test.info().outputPath("files-filters.png") });
      await dialog.getByRole("button", { name: /Type.*All/i }).click();
      await page.getByRole("menuitemradio", { name: "Text", exact: true }).click();
      expect(await list.evaluate((node) => node.getBoundingClientRect().top)).toBe(top);
      await dialog.getByRole("button", { name: /From session.*All/ }).click();
      await page.getByRole("searchbox", { name: "Search conversations" }).fill("Older");
      await page.getByRole("menuitemradio", { name: "Older conversation", exact: true }).click();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(filters).toBeFocused();
      expect(searches).toBe(count);
      await filters.click();
      await dialog.getByRole("button", { name: /From session.*All/ }).click();
      await page.getByRole("searchbox", { name: "Search conversations" }).fill("Older");
      await page.getByRole("menuitemradio", { name: "Older conversation", exact: true }).click();
      const applied = page.waitForRequest((r) => new URL(r.url()).searchParams.get("session_id") === "s_archive");
      await dialog.getByRole("button", { name: "Apply filters" }).click();
      expect(new URL((await applied).url()).searchParams.get("exact_source")).toBe("true");
      await page
        .getByRole("button", { name: /remove filter/i })
        .first()
        .click();
      await page.getByRole("button", { name: "Select files" }).click();
      await page.getByRole("checkbox", { name: /Notes.txt/ }).check();
      await expect(page.getByRole("status").filter({ hasText: "Selected: Notes.txt" })).toBeVisible();
      if (width !== 390) await expect(reader.locator(".artifact-viewer-title strong")).toHaveText(item.filename);
      await page.locator(".bulkbar").getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("checkbox", { name: /Notes.txt/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Select files" })).toBeFocused();
      const pending = page.waitForRequest(
        (request) => new URL(request.url()).searchParams.get("q") === "no such delivery",
      );
      await search.fill("no such delivery");
      await pending;
      await expect(row).toBeVisible();
      deliverSearch?.();
      await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      const storage = page.getByRole("link", { name: "Manage storage" });
      await expect(storage).toHaveAttribute("href", "/files/storage/");
      await storage.focus();
      await storage.press("Enter");
      await expect(page).toHaveURL(/\/files\/storage\/?$/);
      await expect(storage).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { name: "File counts" })).toBeVisible();
      await expect(page.locator('[data-stat-tile="all"] dd').first()).toHaveText("50");
      await expect(page.getByTestId("files-storage-quota")).toBeVisible();
      await expect.poll(() => summaries).toBe(1);
      expect(allQueries).toEqual([]);
      await page.screenshot({
        animations: "disabled",
        style: "nextjs-portal { display: none }",
        path: test.info().outputPath("storage-" + width + ".png"),
      });
      const trashLink = page.getByRole("link", { name: "Open Trash" });
      await expect(trashLink).toHaveAttribute("href", "/files/trash/");
      await trashLink.click();
      await expect(page).toHaveURL(/\/files\/trash\/?$/);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();
      const more = (name: string) => page.getByRole("button", { name: "More Actions for " + name, exact: true });
      await more(item.filename).click();
      await page.getByRole("menuitem", { name: /Delete Permanently/ }).click();
      await expect(page.getByTestId("purge-confirm")).toBeVisible();
      expect(purgeRequests).toEqual([]);
      await page.keyboard.press("Escape");
      await more(other.filename).click();
      await page.getByRole("menuitem", { name: "Restore" }).click();
      await expect(more(other.filename)).toHaveCount(0);
      await more(item.filename).click();
      await page.getByRole("menuitem", { name: /Delete Permanently/ }).click();
      await page.getByTestId("purge-confirm").click();
      await expect(more(item.filename)).toHaveCount(0);
      expect(purgeRequests).toEqual([[item.file_id]]);
      await page.locator(".library-trash-heading").getByRole("link", { name: "Manage storage", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Storage usage" })).toBeVisible();
      await page.getByRole("link", { name: "View largest files" }).click();
      await expect(page.getByRole("link", { name: "All files" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("button", { name: "Storage file 20.txt" })).toBeAttached();
      expect(allQueries).toEqual(["size"]);
      await page.reload();
      await expect(page.getByRole("link", { name: "All files" })).toHaveAttribute("aria-current", "page");
      expect(new URL(page.url()).searchParams.get("sort")).toBe("size");
    });
  });
}
test.describe("Chinese file controls", () => {
  test.use({ locale: "zh-CN" });
  test("keeps the localized tab strip and filters usable at both widths", async ({ page }) => {
    await mockAuthedApp(page, { fileLibrary: true });
    const item = {
      file_id: "art_library_report",
      lineage_id: "art_library_report",
      filename: "华东区门店销售分析周报_季度终审交付物_2026年11月_修订版_v1.txt",
      kind: "deliverable",
      source: "sandbox_output",
      mime: "text/plain",
      mime_family: "text",
      trust: "trusted",
      created_at: "2026-11-26T10:30:00Z",
      delivered_at: "2026-11-27T11:00:00Z",
      session_id: "s_library_report",
      session_title: "值班交接验收",
      views: ["deliverables", "all"],
      size: 128,
      version_count: 1,
    };
    await page.route("**/api/v1/files/library?**", (route) =>
      route.fulfill({ json: { items: [item], next_cursor: null } }),
    );
    await page.route("**/api/v1/files/art_library_report/preview?**", (route) =>
      route.fulfill({
        json: {
          family: "text",
          text: "华东销售复盘 · 第51期\n\n本次复核覆盖门店盘点、异常订单和次日交接。\n\n1. 上海门店已完成当日对账。\n2. 三项库存差异等待负责人确认。\n3. 次日跟进记录已归档。",
          mode: "text",
        },
      }),
    );
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/files/");
      const tabs = page.getByRole("navigation", { name: "文件" });
      await expect(tabs.getByRole("link", { name: "交付物" })).toHaveAttribute("aria-current", "page");
      const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: item.filename }) });
      await expect(row.getByRole("link", { name: item.session_title })).toBeVisible();
      await expect(row.locator("time")).toHaveAttribute("datetime", /2026-11-27/);
      if (width === 390) await row.getByRole("button", { name: item.filename }).click();
      const reader = page.locator(".library-reader");
      const text = reader.locator("pre").filter({ hasText: "华东销售复盘" });
      await expect(text).toBeVisible();
      const geometry = await reader.evaluate((node) => {
        const title = node.querySelector("strong")!;
        const range = document.createRange();
        range.selectNodeContents(title);
        const content = node.querySelector("pre")!;
        const rect = node.getBoundingClientRect();
        return {
          overflow: node.scrollWidth - node.clientWidth,
          end: range.getBoundingClientRect().right - rect.right,
          bodySize: parseFloat(getComputedStyle(content).fontSize),
          layers: getComputedStyle(content).borderTopWidth,
          inset: Math.abs(content.getBoundingClientRect().left - title.getBoundingClientRect().left),
        };
      });
      expect(geometry.overflow).toBeLessThanOrEqual(1);
      expect(geometry.end).toBeLessThanOrEqual(0);
      expect(geometry.bodySize).toBeGreaterThanOrEqual(14);
      expect(geometry.layers).toBe("0px");
      expect(geometry.inset).toBeLessThanOrEqual(1);
      await expect(
        reader.locator(".library-reader-actions").getByRole("button", { name: "在新会话中使用" }),
      ).toBeVisible();
      await expect(reader.getByRole("link", { name: item.session_title })).toHaveAttribute(
        "href",
        /session=s_library_report/,
      );
      expect(await reader.locator(".dr").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
      if (width >= 768) {
        const heights = await reader.evaluate((el) => [el.clientHeight, el.parentElement!.clientHeight]);
        expect(Math.abs(heights[0] - heights[1])).toBeLessThanOrEqual(1);
      } else {
        await expect(reader.getByRole("button", { name: "全屏查看" })).toBeHidden();
      }
      await expect(reader.getByRole("searchbox")).toHaveCount(0);
      await page.screenshot({
        animations: "disabled",
        style: "nextjs-portal { display: none }",
        path: test.info().outputPath("reader-" + width + ".png"),
      });
      await reader.getByRole("button", { name: "更多操作" }).click();
      await page.getByRole("menuitem", { name: "在内容中查找" }).click();
      await reader.getByRole("searchbox").fill("交接");
      await expect(reader.locator("mark")).toHaveText("交接");
      await reader.getByRole("button", { name: "更多操作" }).click();
      await page.getByRole("menuitem", { name: "详情" }).click();
      await expect(page.getByRole("dialog", { name: "详情" })).toBeVisible();
      await page.keyboard.press("Escape");
      if (width === 390) await reader.getByRole("button", { name: "返回列表", exact: true }).click();
      await page.screenshot({ animations: "disabled", path: test.info().outputPath("files-" + width + ".png") });
      const top = await row.evaluate((node) => node.getBoundingClientRect().top);
      await page.getByRole("button", { name: "筛选", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "筛选" })).toBeVisible();
      expect(
        await page
          .locator(".library-list .ui-list-row")
          .first()
          .evaluate((node) => node.getBoundingClientRect().top),
      ).toBe(top);
      await page.screenshot({ animations: "disabled", path: test.info().outputPath("filters-" + width + ".png") });
    }
  });
});

test("reviews policy before applying its exact inventory", async ({ page }) => {
  await mockAuthedApp(page, { fileLibrary: true, subagentManagement: true });
  const writes: unknown[] = [];
  await page.route("**/api/v1/team-settings/file-retention", (route) => {
    if (route.request().method() === "PUT") writes.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        days: writes.length ? 90 : null,
        effective_days: writes.length ? 90 : 30,
        version: writes.length,
      },
    });
  });
  await page.route("**/api/v1/team-settings/file-retention/review", (route) =>
    route.fulfill({
      json: {
        review_id: "12345678901234567890123456789012",
        impact: { eligible: { count: 2, bytes: 1024 } },
      },
    }),
  );
  await page.goto("/team/settings/file-retention/");
  await expect(page.getByText("Set how long the team keeps run data.", { exact: false })).toBeVisible();
  await page.getByRole("combobox", { name: "Run data retention" }).selectOption("90");
  await page.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByText("Eligible for cleanup", { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  // Including the existing files moves them to Trash, so applying asks first with the reviewed counts.
  await page.getByRole("checkbox", { name: "Include the eligible existing files in this preview" }).check();
  await page.getByRole("button", { name: "Apply policy…" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Move the eligible existing files to Trash?" });
  await expect(confirm).toContainText("the 2 eligible existing files in this preview (1.0 KB)");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Apply policy…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Apply and clean up existing files" }).click();
  await expect(page.getByText("Policy saved.", { exact: true })).toBeVisible();
  expect(writes).toEqual([{ review_id: "12345678901234567890123456789012", include_existing: true }]);
});

test("applies a reviewed policy without existing files at once", async ({ page }) => {
  await mockAuthedApp(page, { fileLibrary: true, subagentManagement: true });
  const writes: unknown[] = [];
  await page.route("**/api/v1/team-settings/file-retention", (route) => {
    if (route.request().method() === "PUT") writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { days: writes.length ? 30 : null, effective_days: 30, version: writes.length } });
  });
  await page.route("**/api/v1/team-settings/file-retention/review", (route) =>
    route.fulfill({ json: { review_id: "12345678901234567890123456789012", impact: { eligible: { count: 2, bytes: 1024 } } } }),
  );
  await page.goto("/team/settings/file-retention/");
  await page.getByRole("combobox", { name: "Run data retention" }).selectOption("30");
  await page.getByRole("button", { name: "Preview impact" }).click();
  await page.getByRole("button", { name: "Apply policy", exact: true }).click();
  await expect(page.getByText("Policy saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(writes).toEqual([{ review_id: "12345678901234567890123456789012", include_existing: false }]);
});

test("keeps an unavailable exact link out of the viewer", async ({ page }) => {
  await mockAuthedApp(page, { fileLibrary: true });
  let previews = 0;
  await page.route("**/api/v1/files/library?**", (route) => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.route("**/api/v1/files/library/items/art_unavailable", (route) =>
    route.fulfill({ status: 404, json: { detail: "File unavailable" } }),
  );
  await page.route("**/api/v1/files/*/preview?**", (route) => {
    previews++;
    return route.abort();
  });
  await page.goto("/files/?focus=art_unavailable");
  await expect(page.getByRole("alert").filter({ hasText: "This file is unavailable" })).toBeVisible();
  await expect(page.locator(".library-reader")).toHaveCount(0);
  expect(previews).toBe(0);
});

test("keeps paging, focus links, scoped searches and cross-page selections consistent", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  await mockAuthedApp(page, { fileLibrary: true });
  const files = Array.from({ length: 53 }, (_, i) => ({
    file_id: "art_page" + i,
    lineage_id: "art_page" + i,
    filename: "Delivery " + i + ".txt",
    mime: "text/plain",
    mime_family: "text",
    kind: "deliverable",
    source: "sandbox_output",
    trust: "trusted",
    views: ["deliverables", "all"],
    size: 20,
    in_kb: i === 1,
    has_canvas_ref: i === 0,
    created_at: "2026-11-20T10:00:00Z",
    delivered_at: "2026-11-20T10:00:00Z",
  }));
  const requests: URLSearchParams[] = [];
  await page.route("**/api/v1/files/library?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const locating = params.get("locate") === "art_page50";
    const second = params.has("cursor") || locating;
    return route.fulfill({
      json: {
        items: params.has("q") ? [] : files.slice(second ? 50 : 0, second ? 53 : 50),
        previous_cursors: locating ? ["after50"] : null,
        next_cursor: second ? null : "after50",
      },
    });
  });
  await page.route("**/api/v1/files/library/items/art_page50", (route) => route.fulfill({ json: files[50] }));
  await page.route("**/api/v1/files/art_page*/preview?**", (route) =>
    route.fulfill({ json: { family: "text", text: "Body" } }),
  );
  await page.goto("/files/");
  await expect(page.locator(".library-reader pre")).toHaveText("Body");
  expect(requests.filter((p) => p.has("cursor"))).toHaveLength(0);
  expect(requests.some((p) => p.get("initial_preview") === "true")).toBeTruthy();
  await page.getByRole("button", { name: files[1].filename, exact: true }).click();
  await page.getByRole("button", { name: "Select files" }).click();
  await page.getByRole("button", { name: "Select this page (50)" }).click();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.getByText("Showing 51–53")).toBeVisible();
  const firstRow = page.getByRole("button", { name: files[50].filename, exact: true });
  await expect(firstRow).toBeFocused();
  await expect(page.locator(".library-list [aria-current]")).toContainText(files[50].filename);
  await expect(page.locator(".library-reader strong").first()).toHaveText(files[50].filename);
  await expect(page).toHaveURL(/focus=art_page50/);
  const link = page.url();
  await page.getByRole("checkbox", { name: "Select " + files[50].filename, exact: true }).check();
  await expect(page.locator(".bulkbar")).toContainText("51");
  await page
    .locator(".bulkbar")
    .getByRole("button", { name: /delete/i })
    .click();
  await expect(page.getByRole("dialog")).toContainText("51");
  await expect(page.getByRole("dialog")).toContainText("1 of them belong to the knowledge base and will be skipped.");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Previous page", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Select " + files[1].filename, exact: true })).toBeChecked();
  await expect(page.getByRole("button", { name: files[0].filename, exact: true })).toBeInViewport();
  await page.goto(link);
  await expect(page.locator(".library-list [aria-current]")).toContainText(files[50].filename);
  await expect(page.getByText("Showing 51–53")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search files or conversations" });
  await search.fill("quarterly");
  await page.getByRole("button", { name: /Search all files for/ }).click();
  await expect(page.getByRole("link", { name: "All files" })).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("quarterly");
  await expect.poll(() => requests.at(-1)?.get("q")).toBe("quarterly");
});

test("opens the last previewable delivery in a ten-thousand-file library with one list read", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  await mockAuthedApp(page, { fileLibrary: true });
  const pageItems = Array.from({ length: 50 }, (_, i) => ({
    file_id: "art_tail" + i,
    lineage_id: "art_tail" + i,
    filename: i === 49 ? "Last report.txt" : "Archive " + i + ".bin",
    mime: i === 49 ? "text/plain" : "application/octet-stream",
    mime_family: i === 49 ? "text" : "other",
    kind: "deliverable",
    source: "sandbox_output",
    trust: "trusted",
    views: ["deliverables", "all"],
    size: 8,
    created_at: "2026-11-20T10:00:00Z",
    delivered_at: "2026-11-20T10:00:00Z",
  }));
  const reads: URLSearchParams[] = [];
  await page.route("**/api/v1/files/library?**", (route) => {
    reads.push(new URL(route.request().url()).searchParams);
    return route.fulfill({
      json: {
        items: pageItems,
        next_cursor: null,
        previous_cursors: Array.from({ length: 199 }, (_, i) => "cursor" + i),
      },
    });
  });
  const previews: string[] = [];
  await page.route("**/api/v1/files/art_tail*/preview?**", (route) => {
    previews.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: { family: "text", text: "Last readable delivery" } });
  });
  await page.goto("/files/");
  await expect(page.locator(".library-reader pre")).toHaveText("Last readable delivery");
  await expect(page.getByRole("listitem").filter({ hasText: "Last report.txt" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByRole("button", { name: "Last report.txt" })).toBeInViewport();
  await expect(page.getByText(/Showing 9,?951–10,?000/)).toBeAttached();
  expect(reads).toHaveLength(1);
  expect(reads[0].get("initial_preview")).toBe("true");
  expect(previews).toEqual(["/api/v1/files/art_tail49/preview"]);
});
