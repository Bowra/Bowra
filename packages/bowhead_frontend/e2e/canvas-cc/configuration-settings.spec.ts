import { expect, test } from "@playwright/test";
import { mobilePaneTab } from "../_mobile-pane";
import { canvasWeek, chooseCanvasWeek, expectCanvasWeek } from "../_canvas-week";
import { mockAuthedApp } from "../_app-mocks";

for (const width of [412, 1440]) {
  for (const recover of [false, true]) {
  test(`settings Tool ${recover ? "replays with explicit saved review" : "opens the original page"} and confirmation reads back at ${width}`, async ({ page }) => {
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.message));
    // The development-only Next.js indicator overlaps the mobile confirmation action.
    // Keep normal pointer hit testing while checking runtime errors separately.
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = "nextjs-portal { display: none !important; }";
        document.head.appendChild(style);
      });
    });
    await page.setViewportSize({ width, height: 1000 });
    await mockAuthedApp(page);
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: {
      id: "u_smoke", email: "smoke@example.com", name: "Smoke User", tier: "pro", team_id: "team_smoke",
      auth_session_generation: "auth-generation-smoke-1", capabilities: { settings_pages_canvas: true, configuration_agent: true },
    } }));
    await page.route("**/api/v1/auth/me/workspaces", (route) => route.fulfill({ json: {
      items: [{ id: "ws_smoke", workspace_id: "ws_smoke", name: "Original Space", role: "admin" }], active_id: "ws_smoke",
    } }));
    await page.route("**/api/v1/workspace-settings/ws_smoke/metadata", (route) => route.fulfill({ json: { name: "Original Space", description: "", revision: 1 } }));
    let week = "monday";
    let writes = 0;
    let status = "proposed";
    await page.route("**/api/v1/workspace-settings/ws_smoke", (route) => route.fulfill({ json: { settings: { week_start_day: week } } }));
    const rows = [{ field: "week_start_day", from: "monday", to: "sunday", from_unset: false }];
    const receipt = () => ({ proposal_id: "ccd_browser", form_id: "workspace_i18n", owner_user_id: "u_smoke", team_id: "team_smoke", workspace_id: "ws_smoke", status });
    await page.route("**/api/v1/config-proposals/ccd_browser", (route) => route.fulfill({ json: receipt() }));
    await page.route("**/api/v1/config-proposals/ccd_browser/settings-review", (route) => route.fulfill({ json: { ...receipt(), turn_id: "t_settings", rows, notes: {}, settings_target: null } }));
    await page.route("**/api/v1/config-proposals/ccd_browser/apply", (route) => {
      writes += 1;
      week = "sunday";
      status = "applied";
      return route.fulfill({ json: receipt() });
    });
    await page.route("**/api/v1/chat/send", (route) => route.fulfill({ json: { turn_id: "t_settings", session_id: "s_settings", stream_url: "/api/v1/chat/stream/t_settings" } }));
    const target = { page: "workspace_i18n", user_id: "u_smoke", team_id: "team_smoke", workspace_id: "ws_smoke" };
    const frames: [string, Record<string, unknown>][] = [
      ["turn_started", { seq: 1, turn_id: "t_settings", session_id: "s_settings", user_text: "Set weeks to start on Sunday." }],
      ["configuration.canvas_open", { seq: 2, turn_id: "t_settings", target }],
      ["config.lite_propose", { seq: 3, turn_id: "t_settings", ...receipt(), rows, notes: {} }],
      ["final_answer", { seq: 4, turn_id: "t_settings", text: "Please confirm the suggestion." }],
      ["done", { seq: 5, turn_id: "t_settings" }],
    ];
    await page.route("**/api/v1/chat/stream/t_settings*", (route) => route.fulfill({ contentType: "text/event-stream", body: frames.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("") }));
    await page.route("**/api/v1/turns/t_settings/events", (route) => route.fulfill({ json: {
      events: frames.map(([event_type, payload]) => ({ seq: payload.seq, event_type, payload })),
    } }));
    await page.route("**/api/v1/sessions/s_settings", (route) => route.fulfill({ json: {
      session: { id: "s_settings", workspace_id: "ws_smoke", title: "Settings review", status: "completed" },
      turns: [{ id: "t_settings", seq: 1, user_text: "Set weeks to start on Sunday.", status: "completed", final_answer: "Please confirm the suggestion.", attachments: [] }],
      chat_execution: { write_protocol: "legacy_v0", config_generation: "test", readiness_generation: "test" },
    } }));
    await page.goto("/");
    const composer = page.locator("textarea").first();
    await expect(composer).toBeVisible();
    await composer.fill("Set weeks to start on Sunday.");
    await composer.press("Enter");
    const weekControl = canvasWeek(page);
    await expectCanvasWeek(page, "monday", { timeout: 20_000 });
    expect(writes).toBe(0);
    // The hosted page is the Canvas tab panel of the 空间偏好 object.
    const hosted = page.getByRole("tabpanel", { name: /^空间偏好/ });
    await expect(hosted.getByTestId("lite-propose")).toBeVisible();
    if (recover) {
      await page.reload();
      await expectCanvasWeek(page, "monday");
      await expect(page.getByTestId("lite-propose")).toHaveCount(0);
      expect(writes).toBe(0);
      const review = page.getByRole("button", { name: "重新审阅已保存建议", exact: true });
      // The saved card stays in Chat until explicitly admitted to the reopened page.
      if (width < 1024) await page.getByRole("tab", { name: "对话", exact: true }).click();
      await review.click();
      expect(writes).toBe(0);
      if (width < 1024) await mobilePaneTab(page).click();
      await expect(hosted.getByTestId("lite-propose")).toBeVisible();
    }
    const confirmation = width === 1440 ? page.getByTestId("lite-propose").first() : hosted.getByTestId("lite-propose");
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", { name: "应用", exact: true }).click();
    await expectCanvasWeek(page, "sunday");
    expect(writes).toBe(1);
    await expect(hosted.getByTestId("lite-applied")).toBeVisible();
    expect(runtimeErrors).toEqual([]);
  });
  }
}

for (const width of [412, 1440]) {
  test(`membership review shows the same partial receipt after reload at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    }));
    await mockAuthedApp(page);
    const proposal = {
      proposal_id: "ccd_membership_browser", turn_id: "t_membership", form_id: "team_membership", team_id: "team_smoke",
      workspace_id: null, notes: { membership_review: JSON.stringify({
        mode: "sync",
        source_records: 102,
        source_sheet: "Directory",
        source_columns: { email: [4], nickname: [1], space: [3] },
        missing_spaces: [{ name: "CM", rows: 1 }],
        batches: [
          { number: 1, members: 100, artifact_id: "art_batch_one", filename: "team-members-01.xlsx", added: 1, removed: 0, retained: 99, issues: 0 },
          { number: 2, members: 1, artifact_id: "art_batch_two", filename: "team-members-02.xlsx", added: 0, removed: 1, retained: 0, issues: 0 },
        ],
        issues: [{ line: 103, code: "invalid_email" }],
      }) },
      rows: [
        { batch: 1, field: "membership_space_member_add", label: "member@example.com · A", from: null, to: "viewer", from_unset: true },
        { batch: 2, field: "membership_space_member_remove", label: "member@example.com · C", from: "admin", to: "removed", from_unset: true },
      ],
    };
    let writes = 0;
    const receipt = () => ({
      ...proposal,
      status: writes ? "applied" : "proposed",
      ...(writes ? { membership_result: { completed_batches: [1, 2], rows: [
        { batch: 1, label: proposal.rows[0].label, status: "space_added" },
        { batch: 2, label: proposal.rows[1].label, status: "failed", code: "space_archived" },
      ] } } : {}),
    });
    await page.route("**/api/v1/config-proposals/ccd_membership_browser", (route) => route.fulfill({ json: receipt() }));
    await page.route("**/api/v1/config-proposals/ccd_membership_browser/apply", (route) => {
      writes += 1;
      return route.fulfill({ json: { ...proposal, status: "applying" } });
    });
    await page.route("**/api/v1/chat/send", (route) => route.fulfill({ json: {
      turn_id: "t_membership", session_id: "s_membership", stream_url: "/api/v1/chat/stream/t_membership",
    } }));
    const frames: [string, Record<string, unknown>][] = [
      ["turn_started", { seq: 1, turn_id: "t_membership", session_id: "s_membership", user_text: "同步空间归属" }],
      ["config.lite_propose", { seq: 2, ...proposal }],
      ["final_answer", { seq: 3, turn_id: "t_membership", text: "请核对成员变更。" }],
      ["done", { seq: 4, turn_id: "t_membership" }],
    ];
    await page.route("**/api/v1/chat/stream/t_membership*", (route) => route.fulfill({
      contentType: "text/event-stream",
      body: frames.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(""),
    }));
    await page.route("**/api/v1/turns/t_membership/events*", (route) => route.fulfill({ json: {
      events: frames.map(([event_type, payload]) => ({ seq: payload.seq, event_type, payload })),
    } }));
    await page.route("**/api/v1/sessions/s_membership", (route) => route.fulfill({ json: {
      session: { id: "s_membership", workspace_id: "ws_smoke", title: "成员变更", status: "completed" },
      turns: [{ id: "t_membership", seq: 1, user_text: "同步空间归属", status: "completed", final_answer: "请核对成员变更。", attachments: [] }],
      chat_execution: { write_protocol: "legacy_v0", config_generation: "test", readiness_generation: "test" },
    } }));

    await page.goto("/");
    const composer = page.locator("textarea").first();
    await expect(composer).toBeVisible();
    await composer.fill("同步空间归属");
    await composer.press("Enter");
    const card = page.getByTestId("lite-propose");
    await expect(card.getByText("审阅成员变更")).toBeVisible();
    await expect(card.getByText("导入模式：按表同步")).toBeVisible();
    await expect(card.getByText("邮箱列 4 · 昵称列 1 · 空间列 3")).toBeVisible();
    await expect(card.getByText(/原表 102 行 · 2 批/)).toBeVisible();
    await card.getByText("找不到的空间（1 个）").click();
    await expect(card.getByText("CM", { exact: true })).toBeVisible();
    await card.getByText("第 1 批 · 100 名成员").click();
    await expect(card.getByRole("link", { name: "下载本批文件" })).toHaveAttribute("download", "team-members-01.xlsx");
    expect(writes).toBe(0);
    await card.getByRole("button", { name: "应用", exact: true }).click();
    await page.getByRole("button", { name: "刷新状态" }).click();
    await expect(page.getByText("成员变更结果")).toBeVisible();
    await page.getByText("第 2 批 · 1 名成员").click();
    await expect(page.getByText(/空间已归档，请恢复空间或选择启用中的空间/)).toBeVisible();
    await page.reload();
    await expect(page.getByText("成员变更结果")).toBeVisible();
    await expect(page.getByText("导入模式：按表同步")).toBeVisible();
    await expect(page.getByText("找不到的空间（1 个）")).toBeVisible();
    await page.getByText("第 1 批 · 100 名成员").click();
    await expect(page.getByText(/已加入空间/)).toBeVisible();
    await page.getByText("第 2 批 · 1 名成员").click();
    await expect(page.getByText(/空间已归档，请恢复空间或选择启用中的空间/)).toBeVisible();
    expect(writes).toBe(1);
  });
}
