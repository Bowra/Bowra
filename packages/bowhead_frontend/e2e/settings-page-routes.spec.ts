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
    await expect(page.getByRole("combobox", { name: "周首日", exact: true })).toHaveValue("monday");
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
      ["general", "Space 常规设置"],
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
      await expect(page.getByRole("heading", { name: next === "general" ? "Space 常规设置" : "AI 工作说明", level: 1, exact: true })).toBeVisible();
      await expectSpaceContent(page, next);
    }
    await page.goto(routePath("/space/settings/"), { waitUntil: "commit" });
    await expectSettingsPath(page, "/space/settings/general/");
    await expectSpaceContent(page, "general");
    await page.goto(routePath("/team/settings/"), { waitUntil: "commit" });
    await expectSettingsPath(page, "/team/settings/people/");
    expect(errors).toEqual([]);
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
        ...empty, revision: 1, app_id: credentials.app_id, event_url: eventUrl,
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
  await expect(page.getByRole("textbox", { name: "消息事件地址" })).toHaveValue(eventUrl);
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
      long_connection: savedMode === "long_connection" ? { phase: "connected" } : null,
    } });
  });
  await page.route(connection + "/bindings", (route) => route.fulfill({ json: [
    { user_id: "u_smoke", name: "Example Owner", version: "2026-11-30T08:00:00Z" },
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
  await expect(page.getByText("已连接", { exact: true })).toBeVisible();
  await expectSettingsPath(page, "/team/settings/integrations/feishu/");
  await page.getByRole("tab", { name: "成员绑定" }).click();
  await expect(page.getByText("Example Owner", { exact: true })).toBeVisible();
});
