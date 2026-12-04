import { expect, test, type Page } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

const prefix = process.env.BOWHEAD_ROUTE_TEST_PREFIX ?? "";
const routePath = (path: string) => `${prefix}${path}`;

async function expectSettingsPath(page: Page, path: string) {
  await expect(page).toHaveURL((url) => url.pathname.replace(/\/$/, "") === routePath(path).replace(/\/$/, ""));
}

async function expectSpaceContent(page: Page, section: string) {
  if (section === "general") {
    await expect(page.locator("#space-general-name")).toHaveValue("Example Space");
    await expect(page.getByRole("combobox", { name: "周起始日", exact: true })).toHaveValue("monday");
  } else if (section === "instructions") {
    await expect(page.locator("textarea")).toHaveValue("Explain your sources.");
    await expect(page.locator(".ui-page-desc")).toContainText("适用于本空间的所有成员");
    await expect(page.locator(".ui-page-desc")).toContainText("描述”用于介绍空间用途");
    await expect(page.locator(".ui-page-desc")).toContainText("下一条消息");
  } else {
    await expect(page.getByText("Example Owner", { exact: true }).last()).toBeVisible();
  }
}

async function mockSettings(page: Page) {
  await mockAuthedApp(page, { subagentManagement: true });
  await page.route("**/api/v1/auth/me/workspaces", (route) =>
    route.fulfill({
      json: {
        items: [{ id: "ws_smoke", workspace_id: "ws_smoke", name: "Example Space", role: "admin" }],
        active_id: "ws_smoke",
      },
    }),
  );
  await page.route("**/api/v1/workspace-settings/ws_smoke/metadata", (route) =>
    route.fulfill({ json: { name: "Example Space", description: "Example description", revision: 1 } }),
  );
  await page.route("**/api/v1/workspace-settings/ws_smoke", (route) => route.fulfill({ json: { settings: {} } }));
  await page.route("**/api/v1/space-instructions/ws_smoke", (route) =>
    route.fulfill({
      json: {
        workspace_id: "ws_smoke",
        version: 1,
        content: "Explain your sources.",
        updated_by_name: "Owner",
        updated_at: "2026-10-19T00:00:00Z",
        max_chars: 10000,
        can_edit: true,
        archived: false,
        administrators: ["Owner"],
      },
    }),
  );
  await page.route("**/api/v1/space-instructions/ws_smoke/versions", (route) => route.fulfill({ json: { versions: [] } }));
  await page.route("**/api/v1/workspaces/ws_smoke/members", (route) =>
    route.fulfill({
      json: {
        members: [
          { user_id: "u_smoke", role: "admin", display_name: "Example Owner", email: "owner@example.test", joined_at: "2026-10-19T00:00:00Z" },
        ],
      },
    }),
  );
  await page.route("**/api/v1/workspaces/ws_smoke/member-candidates", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v1/admin/llm-config", (route) =>
    route.fulfill({
      json: {
        version: 1,
        features: { model_discovery_v2: true },
        config: {
          schema_version: 2,
          providers: {
            example: {
              type: "openai_compatible",
              base_url: "https://models.example.test/v1",
              models: [{ id: "example-chat", capabilities: ["chat", "tool"] }],
            },
          },
          tiers: { primary: { provider: "example", model: "example-chat" } },
          kb: { models: {}, active: {} },
        },
        providers: [],
      },
    }),
  );
  await page.route("**/api/v1/admin/llm-config/validate", (route) =>
    route.fulfill({ json: { valid: true, version: 1, issues: [], has_changes: false } }),
  );
  await page.route("**/api/v1/admin/llm-config/outbound-adaptations", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v1/admin/llm-config/verification-batches?**", (route) => route.fulfill({ json: { batches: [] } }));
}

for (const width of [412, 1440]) {
  test(`Space pages render on direct navigation and through the settings sidebar at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockSettings(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const [section, title] of [
      ["general", "空间常规设置"],
      ["instructions", "AI 工作说明"],
      ["members", "空间访问"],
    ]) {
      await page.goto(routePath(`/space/settings/${section}/`));
      await expect(page.getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
      await expectSpaceContent(page, section);
      await page.reload();
      await expect(page.getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
      await expectSpaceContent(page, section);
      if (width < 768)
        await page
          .getByRole("button", { name: /打开.*导航|打开侧栏|Open.*navigation|Open sidebar|菜单/ })
          .first()
          .click();
      const link = page.locator(`nav a[href$="/space/settings/${section}/"]`).first();
      await expect(link).toHaveAttribute("aria-current", "page");
      const next = section === "general" ? "instructions" : "general";
      await page.locator(`nav a[href$="/space/settings/${next}/"]`).first().click();
      await expectSettingsPath(page, `/space/settings/${next}/`);
      await expect(page.getByRole("heading", { name: next === "general" ? "空间常规设置" : "AI 工作说明", level: 1, exact: true })).toBeVisible();
      await expectSpaceContent(page, next);
    }
    await page.goto(routePath("/space/settings/"), { waitUntil: "commit" });
    await expectSettingsPath(page, "/space/settings/general/");
    await expectSpaceContent(page, "general");
    await page.goto(routePath("/team/settings/"), { waitUntil: "commit" });
    await expectSettingsPath(page, "/team/settings/people/");
    expect(errors).toEqual([]);
  });

  test(`member import previews and applies a file on the members page at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockSettings(page);
    await page.route("**/api/v1/auth/capabilities", (route) => route.fulfill({ json: {
      deployment_mode: "saas", auth_methods: ["password"], public_registration: false,
    } }));
    const phases: string[] = [];
    const source = "邮箱,空间\nnew@example.com,Example Space；Missing Space\n";
    await page.route("**/api/v1/admin/members/import/**", (route) => {
      const url = new URL(route.request().url());
      expect(url.searchParams.get("team_id")).toBe("team_smoke");
      const phase = url.pathname.split("/").at(-1);
      if (phase === "template") {
        expect(url.searchParams.get("locale")).toBe("zh-CN");
        expect(route.request().method()).toBe("GET");
        if (url.searchParams.get("file_format") === "csv") {
          return route.fulfill({ body: "\uFEFF邮箱,昵称,空间\r\n", contentType: "text/csv; charset=utf-8" });
        }
        expect(url.searchParams.get("file_format")).toBe("xlsx");
        return route.fulfill({ body: Buffer.from("workbook fixture"), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      }
      phases.push(phase ?? "");
      expect(url.searchParams.get("file_format")).toBe("csv");
      expect(url.searchParams.getAll("space_checks")).toEqual(phase === "apply" ? ["a".repeat(32)] : []);
      expect(route.request().postData()).toBe(source);
      return route.fulfill({ json: {
        space_checks: ["a".repeat(32)],
        counts: { created: 1, existing: 0, joined: 0, invited: 0, spaces: 1, skipped_spaces: 1, errors: 0 },
        rows: [{ line: 2, email: "new@example.com", space: "Example Space；Missing Space", member_status: "created", spaces: [
          { name: "Example Space", status: "space_added" }, { name: "Missing Space", status: "space_missing" },
        ] }],
      } });
    });

    await page.goto(routePath("/team/settings/people/?size=25"));
    await expect(page.getByRole("button", { name: "邀请成员" })).toBeVisible();
    await page.getByRole("button", { name: "批量导入" }).click();
    const dialog = page.getByRole("dialog", { name: "批量导入" });
    const templates = dialog.getByRole("button", { name: /下载 (Excel|CSV) 模板/ });
    await expect(templates).toHaveText(["下载 Excel 模板（推荐）", "下载 CSV 模板"]);
    const download = page.waitForEvent("download");
    await templates.first().click();
    expect((await download).suggestedFilename()).toBe("team-members.xlsx");
    const csvDownload = page.waitForEvent("download");
    await templates.last().click();
    expect((await csvDownload).suggestedFilename()).toBe("team-members.csv");
    await dialog.getByTestId("team-member-import-file").setInputFiles({
      name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(source),
    });
    await expect(dialog.getByRole("list", { name: "导入预览" })).toContainText("Example Space · 授予只读成员权限");
    await expect(dialog.getByRole("list", { name: "导入预览" })).toContainText("Missing Space · 找不到空间");
    expect(phases).toEqual(["preview"]);
    await dialog.getByRole("button", { name: "开始导入" }).click();
    await expect(dialog.getByRole("list", { name: "导入结果" })).toContainText("new@example.com");
    await expect(dialog.getByText(/通过邮箱自行设置密码/)).toBeVisible();
    expect(phases).toEqual(["preview", "apply"]);
    await expect.poll(() => new URL(page.url()).searchParams.get("size")).toBe("25");
  });

  test(`model external capabilities and its editors use real page routes at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockSettings(page);
    await page.goto(routePath("/team/settings/models/"));
    const assignments = page.getByRole("tab", { name: "模型分工", exact: true });
    await assignments.click();
    await page.getByRole("link", { name: "外部能力", exact: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("from")).toBe("assignments");
    await expectSettingsPath(page, "/team/settings/models/external/");
    await expect(page.getByRole("heading", { name: "外部能力", exact: true, level: 1 })).toBeVisible();
    await page.reload();
    await expect(page.getByText("图片生成", { exact: true })).toBeVisible();
    await expect(page.getByText("联网搜索", { exact: true })).toBeVisible();
    for (const [index, section, title] of [
      [0, "image", "图像生成配置"],
      [1, "search", "联网搜索配置"],
    ] as const) {
      await page.getByRole("button", { name: "配置", exact: true }).nth(index).click();
      await expectSettingsPath(page, `/team/settings/models/external/${section}/`);
      await expect(page.getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
      await page.getByRole("button", { name: "返回概览", exact: true }).click();
      await expectSettingsPath(page, "/team/settings/models/external/");
      await expect(page.getByRole("heading", { name: "外部能力", exact: true, level: 1 })).toBeVisible();
    }
    await page.getByRole("button", { name: "返回概览", exact: true }).click();
    await expectSettingsPath(page, "/team/settings/models/");
    await expect(assignments).toHaveAttribute("aria-selected", "true");
  });
}

test("a built-in Agent opens its own page from the list, survives a reload and returns to the list", async ({ page }) => {
  await mockAuthedApp(page, { subagentManagement: true, agentReleaseBar: true });
  const builtin = {
    name: "consultant", enabled: true, model: "analyst", description: "Internal routing text", display_name: "",
    max_iterations: 100, primary_capability: "cap_presentation", primary_capability_options: ["cap_presentation"],
    skills: [], prompt_append: "", overridden_fields: [], override: null, row_version: 0, etag: '"builtin:consultant:0"',
    defaults: { model: "analyst", description: "Internal routing text", max_iterations: 100, primary_capability: "cap_presentation" },
    team_overrides: ["enabled", "display_name", "description", "model", "skills", "prompt_append", "primary_capability"],
    tools: ["bi_query", "python_exec", "subagent_return"], disable_warning: null,
  };
  await page.route("**/api/v1/team-subagents/builtins", (route) => route.fulfill({ json: { items: [builtin], manageable: true } }));
  await page.route("**/api/v1/agents/authoring-catalog", (route) =>
    route.fulfill({ json: { kind: "agent_authoring_catalog", schema_version: 2, tools: [], skills: [], plugins: { builtin: [], team: [] } } }),
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(routePath("/team/settings/subagents/"));
  const row = page.getByTestId("builtin-row-consultant");
  await expect(row).toContainText("工具 2 · 技能 0");
  await row.getByRole("link").click();
  await expectSettingsPath(page, "/team/settings/subagents/consultant/");
  const uses = page.getByRole("heading", { name: "它能用什么", level: 2, exact: true });
  await expect(uses).toBeVisible();
  const title = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
  expect(title).toContain("顾问");

  await page.reload();
  await expect(uses).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();

  await page.getByRole("link", { name: "内置智能体", exact: true }).click();
  await expectSettingsPath(page, "/team/settings/subagents/");
  await expect(page.getByTestId("builtin-row-consultant")).toBeVisible();
  expect(errors).toEqual([]);
});

test("Feishu connection setup saves a new app and preserves input after a rejected save", async ({ page }) => {
  await mockSettings(page);
  const endpoint = "**/api/v1/integrations/feishu/admin/connection";
  const empty = { revision: 0, app_id: "", enabled: false, event_ingress: "webhook" };
  const credentials = {
    app_id: "cli_test-app",
    app_secret: "mock-application-secret",
    verification_token: "mock-verification-token",
    encrypt_key: "mock-encrypt-key",
  };
  const eventUrl = "https://bowhead.example.test/api/v1/integrations/feishu/connections/fcn_test/events";
  const cardUrl = "https://bowhead.example.test/api/v1/integrations/feishu/connections/fcn_test/card-callback";
  let attempts = 0;
  await page.route(endpoint, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: empty });
      return;
    }
    expect(request.method()).toBe("PATCH");
    expect(request.headers()["content-type"]).toBe("application/json");
    expect(request.postDataJSON()).toEqual({
      ...credentials, revision: 0, event_ingress: "webhook", group_public_answers_enabled: true,
    });
    if (++attempts === 1) {
      await route.fulfill({ status: 422, json: { detail: "Open settings from the Team HTTPS entry reachable by Feishu, then save again." } });
      return;
    }
    await route.fulfill({
      json: {
        ...empty, revision: 1, app_id: credentials.app_id, event_url: eventUrl, card_url: cardUrl,
        app_secret_configured: true, verification_token_configured: true, encrypt_key_configured: true,
        group_public_answers_enabled: true,
      },
    });
  });

  await page.goto(routePath("/team/settings/integrations/feishu/"));
  const save = page.getByRole("button", { name: "保存配置", exact: true });
  await expect(save).toBeEnabled();
  const application = page.getByRole("region", { name: "应用凭据" });
  const reception = page.getByRole("region", { name: "事件接收" });
  const group = page.getByRole("region", { name: "群聊行为" });
  await application.getByLabel("App ID").fill(` ${credentials.app_id} `);
  const secret = application.getByLabel("App Secret");
  await secret.fill(credentials.app_secret);
  await reception.getByLabel("Verification Token").fill(credentials.verification_token);
  await reception.getByLabel("Encrypt Key").fill(credentials.encrypt_key);
  await group.getByRole("checkbox").check();
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Team HTTPS entry reachable by Feishu" })).toBeVisible();
  await expect(secret).toHaveValue(credentials.app_secret);
  await save.click();

  await expect(page.getByRole("tab", { name: "接入验证", selected: true })).toBeVisible();
  await expect(page.getByText(/^只有用 Webhook 接入时/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "事件配置 → 请求地址" })).toHaveValue(eventUrl);
  await expect(page.getByRole("textbox", { name: "回调配置 → 请求地址" })).toHaveValue(cardUrl);
  await page.getByRole("tab", { name: "连接配置" }).click();
  await expect(secret).toHaveValue("");
  await expect(application.getByLabel("App ID")).toHaveValue(credentials.app_id);
  await expect(save).toBeDisabled();
});

test("Feishu connection settings show only the selected transport and retain the Team route", async ({ page }) => {
  await mockSettings(page);
  let savedMode = "webhook";
  const connection = "**/api/v1/integrations/feishu/admin/connection";
  await page.route(connection, async (route) => {
    if (route.request().method() === "PATCH") {
      const input = route.request().postDataJSON();
      expect(input).toEqual({ revision: 1, app_id: "cli_example", event_ingress: "long_connection", group_public_answers_enabled: false });
      savedMode = input.event_ingress;
    }
    await route.fulfill({ json: {
      revision: savedMode === "webhook" ? 1 : 2,
      app_id: "cli_example",
      enabled: true,
      event_ingress: savedMode,
      app_secret_configured: true,
      verification_token_configured: true,
      encrypt_key_configured: true,
      api_verified: true,
      event_url: "https://bowhead.example.test/api/v1/integrations/feishu/connections/fcn_test/events",
      card_url: "https://bowhead.example.test/api/v1/integrations/feishu/connections/fcn_test/card-callback",
      long_connection: savedMode === "long_connection" ? { phase: "connected" } : null,
    } });
  });
  await page.route(connection + "/bindings", (route) => route.fulfill({ json: [
    { user_id: "u_smoke", name: "Example Owner", email: "owner@example.test", version: "2026-11-30T08:00:00Z", invalid: false },
    { user_id: "usr_email_only", name: "usr_email_only", email: "yunhao.long.account.name@example.test", version: "2026-11-30T08:00:00Z", invalid: true },
    { user_id: "usr_unbound", name: "Never linked", version: null },
  ] }));
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 950 });
    await page.goto(routePath("/team/settings/integrations/feishu/"));
    await expect(page.getByRole("tab", { name: "连接配置" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "接入验证" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "成员绑定" })).toBeVisible();
    await expect(page.getByLabel("Verification Token")).toBeVisible();
    const form = page.getByRole("tabpanel", { name: "连接配置" }).locator("form");
    expect(await form.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(await form.evaluate((node) => node.clientWidth));
  }
  await page.getByLabel("事件接入方式").selectOption("long_connection");
  await expect(page.getByLabel("Verification Token")).toHaveCount(0);
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(page.getByRole("tab", { name: "接入验证" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/^用长连接时，不用填写请求地址/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: /请求地址/ })).toHaveCount(0);
  await expect(page.getByText("已连接", { exact: true })).toBeVisible();
  await expectSettingsPath(page, "/team/settings/integrations/feishu/");
  await page.getByRole("tab", { name: "成员绑定" }).click();
  const roster = page.getByRole("list", { name: "成员绑定" });
  const linkedMember = roster.getByRole("listitem").filter({ hasText: "Example Owner" });
  await expect(linkedMember.getByText("owner@example.test", { exact: true })).toBeVisible();
  const linkedStatus = linkedMember.getByText("已绑定", { exact: true });
  await expect(linkedStatus).toBeVisible();
  const emailOnlyMember = roster.getByRole("listitem").filter({ hasText: "yunhao.long.account.name@example.test" });
  await expect(emailOnlyMember.getByText("已失效", { exact: true })).toBeVisible();
  await expect(roster.getByRole("listitem")).toHaveCount(2);
  expect(await roster.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(await roster.evaluate((node) => node.clientWidth));
  const unlink = linkedMember.getByRole("button", { name: "解除绑定" });
  expect((await unlink.boundingBox())!.y).toBeGreaterThan((await linkedStatus.boundingBox())!.y);
  await emailOnlyMember.getByRole("button", { name: "解除绑定" }).click();
  await expect(page.getByRole("dialog").getByText(/yunhao\.long\.account\.name@example\.test/)).toBeVisible();
});
