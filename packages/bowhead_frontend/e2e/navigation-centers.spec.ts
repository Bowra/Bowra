import { expect, test, type Page } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

async function prepare(page: Page, role = "member", marketplaceEnabled = true) {
  await mockAuthedApp(page);
  for (const target of [page, page.context()]) await target.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: "u_centers",
        email: "centers@example.com",
        display_name: "Centers",
        avatar_url: null,
        team_id: "team_centers",
        tier: "pro",
        role: "user",
        team_role: role,
        status: "active",
        email_verified: true,
        capabilities: {
          subagent_creator: true,
          subagent_management_v2: marketplaceEnabled,
          personal_mcp: true,
          workflow_creator: true,
          credit: { credits_read: role === "owner" },
        },
        credit_balance: 1000,
        credit_quota: 10000,
        locale: "zh-CN",
        timezone: "UTC",
        is_team_admin: role === "owner",
        workspace_count: 1,
        needs_onboarding: false,
      }),
    }),
  );
  await page.route("**/api/v1/capability-catalog", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        tools: [],
        capabilities: [
          {
            id: "tcap_1",
            name: "Research",
            description: "Read sources",
            tool_count: 2,
            skill_count: 1,
          },
        ],
      }),
    }),
  );
  // The Plugins list reads the Team Plugins and the built-in Plugins; the Tools page lists built-in Tools from their state.
  await page.route("**/api/v1/team-capabilities", (route) =>
    route.fulfill({
      json: [
        {
          id: "tcap_1",
          team_id: "team_1",
          name: "Research",
          description: "Read sources",
          status: "active",
          revision: 1,
          row_version: 1,
          content_hash: "h",
          tool_refs: ["web_search", "web_fetch"],
          skill_grants: [],
          agent_count: 0,
        },
      ],
    }),
  );
  await page.route("**/api/v1/builtin-plugins", (route) => route.fulfill({ json: { plugins: [] } }));
  await page.route("**/api/v1/builtin-tools", (route) => route.fulfill({ json: { tools: [{ name: "web_search", risk: "read", enabled: true }] } }));
  await page.route("**/api/v1/agents/catalog**", (route) => route.fulfill({ json: {
    kind: "agent_catalog_collection", schema_version: 1, items: [], collections: [],
    total_count: 0, facets: { capabilities: [], domains: [], jobs: [], team_tags: [] },
    actions: { create: true }, next_cursor: null,
  } }));
  await page.route("**/api/v1/agents/manage?**", (route) => route.fulfill({ json: {
    kind: "agent_management_collection", schema_version: 1,
    view: new URL(route.request().url()).searchParams.get("view"), items: [], total_count: 0, next_cursor: null,
    views: { hired: true, created: true, shared: true, archived: true, team: role === "owner" },
    actions: { create: true, manage_team_defaults: role === "owner" },
  } }));
}

// Group names only expand (2026-12-03); Overview and My Agents are the children that navigate.
async function openCapabilityOverview(page: Page) {
  const entry = page.getByTestId("unified-nav-capabilities");
  if (await entry.getAttribute("aria-haspopup") === "menu") {
    await entry.click();
    await page.getByRole("menuitem", { name: "概览", exact: true }).click();
    return;
  }
  if (await entry.getAttribute("aria-expanded") !== "true") await entry.click();
  await page.getByTestId("unified-nav-overview").click();
}

async function openMyAgents(page: Page) {
  const entry = page.getByTestId("unified-nav-agents");
  if (await entry.getAttribute("aria-expanded") !== "true") await entry.click();
  await page.getByTestId("unified-nav-my_agents").click();
}

test("personal tool bindings show a single setup entry on desktop and phone", async ({ page }, testInfo) => {
  await prepare(page);
  await page.route("**/api/v1/personal-mcp/capabilities", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/personal-mcp", (route) => route.fulfill({ json: { connections: [] } }));
  await page.route("**/api/v1/personal-mcp/agents/bindings", (route) => route.fulfill({ json: {
    agents: Array.from({ length: 18 }, (_, i) => ({
      id: `osa_${i}`, display_name: `Private agent ${i}`, revision_id: "rev_1", tool_ids_json: "[]", binding_version: 0,
    })),
  } }));
  await page.goto("/connections/");
  await page.getByRole("tab", { name: "我的智能体工具" }).click();
  const panel = page.getByRole("tabpanel", { name: "我的智能体工具" });
  await expect(panel.getByRole("heading", { name: "还没有可绑定的工具" })).toHaveCount(1);
  await expect(panel.getByText("Private agent 0")).toHaveCount(0);
  for (const width of [1380, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const add = panel.getByRole("button", { name: /添加.*连接/ });
    await expect(add).toBeVisible();
    expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`personal-tools-${width}.png`) });
  }
  await panel.getByRole("button", { name: /添加.*连接/ }).click();
  await expect(page.getByRole("dialog", { name: /添加.*连接/ })).toBeVisible();
});

test("My Connections adds a connection through the team's add wizard", async ({ page }, testInfo) => {
  await prepare(page);
  const saved = {
    id: "pcm_docs", name: "Docs", endpoint: "https://docs.example/mcp", auth_type: "api_key", status: "ready", version: 1,
    tools: [
      { id: "pmt_search", remote_name: "search", description: "", risk: "unknown", selected: 0, schema_digest: "a" },
      { id: "pmt_fetch", remote_name: "fetch", description: "", risk: "unknown", selected: 0, schema_digest: "b" },
    ],
  };
  const requests: Array<[string, unknown]> = [];
  let connections: unknown[] = [];
  await page.route("**/api/v1/personal-mcp/capabilities", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/personal-mcp/agents/bindings", (route) => route.fulfill({ json: { agents: [] } }));
  await page.route("**/api/v1/personal-mcp/calls/history", (route) => route.fulfill({ json: { calls: [] } }));
  await page.route("**/api/v1/personal-mcp/presets", (route) => route.fulfill({ json: { items: [
    { id: "deepwiki", name: "DeepWiki", icon: "search", kind: "mcp", auth: "none", blurb: "GitHub 仓库文档问答", mcp_url: "https://mcp.deepwiki.com/mcp" },
  ] } }));
  await page.route("**/api/v1/personal-mcp/preview", (route) => {
    requests.push(["preview", route.request().postDataJSON()]);
    return route.fulfill({ json: { endpoint: saved.endpoint, tools: [
      { remote_name: "search", description: "Search the docs", risk: "unknown" },
      { remote_name: "fetch", description: "Fetch a page", risk: "unknown" },
    ] } });
  });
  await page.route("**/api/v1/personal-mcp", (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { connections } });
    requests.push(["create", route.request().postDataJSON()]);
    connections = [saved];
    return route.fulfill({ json: { connection_id: saved.id, connections, changes: { added: [], removed: [], changed: [] } } });
  });
  await page.route("**/api/v1/personal-mcp/pcm_docs", (route) => {
    requests.push(["select", route.request().postDataJSON()]);
    connections = [{ ...saved, tools: saved.tools.map((tool) => ({ ...tool, selected: 1 })) }];
    return route.fulfill({ json: { connections } });
  });

  await page.goto("/connections/");
  await page.getByRole("button", { name: /添加连接/ }).click();
  const wizard = page.getByRole("dialog", { name: "添加连接" });
  await expect(wizard.getByRole("heading", { name: "添加连接" })).toBeVisible();
  await expect(wizard.getByText("DeepWiki")).toBeVisible();
  await expect(wizard.getByRole("tab")).toHaveCount(0);

  await wizard.getByPlaceholder("https://mcp.example.com/mcp").fill(saved.endpoint);
  await wizard.getByLabel("访问令牌").fill("docs-key");
  await wizard.getByRole("radio", { name: "API Key" }).click();
  await wizard.getByLabel("API Key 请求头名称").fill("X-Docs-Key");
  for (const width of [1380, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await wizard.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    // On a phone the dialog becomes a bottom sheet that fades in; a mid-fade picture shows the page through it.
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".ui-dialog-sheet")].every((sheet) => sheet.getAnimations().every((animation) => animation.playState === "finished")),
    );
    await page.screenshot({ path: testInfo.outputPath(`add-wizard-source-${width}.png`) });
  }
  await page.setViewportSize({ width: 1380, height: 900 });
  await wizard.getByRole("button", { name: /读取工具/ }).click();

  await expect(wizard.getByLabel("连接名称")).toBeVisible();
  await expect(wizard.getByRole("checkbox", { name: /search/ })).toHaveAttribute("aria-checked", "true");
  await wizard.getByLabel("连接名称").fill("Docs");
  await page.screenshot({ path: testInfo.outputPath("add-wizard-configure.png") });
  await wizard.getByRole("button", { name: "添加连接" }).click();

  await expect(wizard.getByText("已添加连接「Docs」· 已选择 2 个工具")).toBeVisible();
  expect(requests).toEqual([
    ["preview", { endpoint: saved.endpoint, auth_type: "api_key", value: "docs-key", header: "X-Docs-Key" }],
    ["create", { name: "Docs", endpoint: saved.endpoint, auth_type: "api_key", value: "docs-key", header: "X-Docs-Key" }],
    ["select", { version: 1, status: "ready", selected_tool_ids: ["pmt_search", "pmt_fetch"] }],
  ]);
  await wizard.getByRole("button", { name: "完成" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "已保存的连接" }).getByText("Docs", { exact: true })).toBeVisible();
});

test("member discovery and personal resources retain capability context on desktop", async ({
  page,
}) => {
  await prepare(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/capabilities/plugins/");
  await expect(page.getByTestId("plugins-table").getByText("Research", { exact: true })).toBeVisible();
  await expect(page.getByTestId("unified-sidebar").getByRole("navigation", { name: "主导航" })).toBeVisible();
  await expect(page.getByRole("link", { name: "管理团队插件", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("unified-nav-capabilities_catalog")).toHaveAttribute("aria-current", "page");
  await openCapabilityOverview(page);
  const center = page.getByTestId("capability-center");
  await center.getByRole("link", { name: /打开工具/ }).click();
  await expect(page).toHaveURL(/capabilities\/tools\/?$/);
  await expect(page.getByTestId("tools-table").getByText("网络搜索", { exact: true })).toBeVisible();
  await openCapabilityOverview(page);
  await expect(page.locator('a[href^="/connections/team/"]')).toHaveCount(0);
  // Agents and scheduled tasks have their own sidebar entries, not overview tiles (P1 S4).
  await expect(center.getByRole("link", { name: "我的智能体", exact: true })).toHaveCount(0);
  await expect(center.getByTestId("capability-tile-scheduled")).toHaveCount(0);
});

test("old catalog links open the catalogs' own pages", async ({ page }) => {
  await prepare(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/capabilities/?type=plugins");
  await expect(page).toHaveURL(/capabilities\/plugins\/?$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "插件" })).toBeVisible();
  await expect(page.getByTestId("unified-nav-capabilities_catalog")).toHaveAttribute("aria-current", "page");
  await page.goto("/capabilities/?type=tools&view=my");
  await expect(page.getByTestId("capability-center")).toBeVisible();
  await expect(page).toHaveURL(/type=tools&view=my$/);
});

test("compact capability directory retains personal destinations", async ({ page }) => {
  await prepare(page);
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/capabilities/?view=my");
  await page.getByRole("button", { name: "收起侧栏", exact: true }).click();
  await expect(page.getByTestId("unified-sidebar").getByRole("navigation", { name: "主导航" })).toBeVisible();
  await page.getByTestId("unified-nav-capabilities").click();
  await expect(page.getByRole("menuitem", { name: "连接", exact: true })).toHaveAttribute("href", "/connections/");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("unified-nav-capabilities")).toBeFocused();
  await page.getByTestId("unified-nav-capabilities").press("Enter");
  await page.getByRole("menuitem", { name: "工具", exact: true }).click();
  await expect(page).toHaveURL(/capabilities\/tools\/?$/);
  await page.getByTestId("unified-nav-capabilities").click();
  await expect(page.getByRole("menuitem", { name: "工具", exact: true })).toHaveAttribute("aria-current", "page");
});

test("phone drawer presents personal capabilities with the same ownership boundary", async ({
  page,
}) => {
  await prepare(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/capabilities/?view=my");
  await expect(page.getByTestId("capability-center")).toBeVisible();
  await page.getByTestId("mobile-topbar-hamburger").click();
  const drawer = page.getByTestId("sessions-drawer");
  await expect(drawer.getByRole("navigation", { name: "主导航" })).toBeVisible();
  await expect(drawer.getByTestId("unified-drawer-nav-scheduled")).toBeVisible();
  await expect(drawer.getByTestId("unified-drawer-nav-connections")).toHaveAttribute("href", "/connections/");
  await page.getByTestId("sessions-drawer-close").click();
  await page.goto("/agents/");
  await expect(page).toHaveURL(/agents\/manage\/hired\/?$/);
  await expect(page.getByRole("navigation", { name: "智能体管理视图" })).toBeVisible();
  await page.getByTestId("mobile-topbar-hamburger").click();
  const primary = drawer.locator('nav[aria-label="主导航"]');
  await expect(primary.locator(':scope > a, :scope > button, :scope > div > .unified-drawer-nav-group-row > :is(button,a):first-child')).toHaveText(["新工作", "我的报告", "定时任务", "资料库", "智能体", "能力中心"]);
  await expect(drawer.getByTestId("unified-drawer-nav-my_agents")).toHaveAttribute("aria-current", "page");
  await drawer.getByTestId("unified-drawer-nav-capabilities").click();
  await drawer.getByTestId("unified-drawer-nav-overview").click();
  await expect(page).toHaveURL(/\/capabilities\/?$/);
  await expect(page.getByTestId("sessions-drawer")).toHaveCount(0);
});

test("owner administration and settings have separate directories", async ({ page }) => {
  await prepare(page, "owner");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/approvals/");
  await expect(
    page.locator('.unified-settings[data-context="administration"][data-surface="sidebar"]'),
  ).toBeVisible();
  await expect(page.getByTestId("settings-nav-admin:approvals")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByTestId("settings-nav-tab:profile")).toHaveCount(0);
  await page
    .getByTestId("unified-sidebar")
    .getByRole("button", { name: "账户", exact: true })
    .click();
  await expect(page.getByRole("menuitem", { name: "管理控制台", exact: true })).toHaveAttribute(
    "href",
    "/admin/",
  );
  await page.getByRole("menuitem", { name: "设置", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/profile\/?$/);
  await expect(
    page.locator('.unified-settings[data-context="settings"][data-surface="sidebar"]'),
  ).toBeVisible();
  await expect(page.getByTestId("settings-nav-tab:people")).toBeVisible();
  await expect(page.getByTestId("settings-nav-admin:approvals")).toHaveCount(0);
});

const agent = {
  kind: "agent_catalog_item", schema_version: 1, agent_id: "osa_navigation",
  display_name: "Navigation Agent", summary: "Explains monthly performance.",
  source: { kind: "team", owner_label: "Centers", owner_user_id: "u_centers" },
  facets: { domains: [], jobs: [], outputs: [] }, capabilities: [],
  risk: { level: "low", reasons: [] }, safety: { status: "pass", checked_subject: "release", reasons: [] },
  assignment: { status: "active", source: "user_hired", row_version: 1 },
  team_default: { enabled: false, policy_version: null, row_version: null },
  availability: { discoverable: true, hireable: false, runnable: true, reasons: [] },
  actions: { view_detail: true, hire: false, enable: false, disable: false, unhire: false, manage: false, manage_team_default: false, create: true },
  action_reasons: {}, relationship: "created", updated_label: { kind: "saved_at", at: "2026-10-02T00:00:00Z" }, manager_url: null,
};

test("Agent tabs and detail returns stay under the same sidebar resource", async ({ page }) => {
  await prepare(page, "owner");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/v1/agents/manage?**", (route) => {
    const view = new URL(route.request().url()).searchParams.get("view");
    return route.fulfill({ json: {
      kind: "agent_management_collection", schema_version: 1, view,
      items: view === "archived" ? [] : [agent], total_count: view === "archived" ? 0 : 1, next_cursor: null,
      views: { hired: true, created: true, shared: true, archived: true, team: true }, actions: { create: true, manage_team_defaults: true },
    } });
  });
  await page.route("**/api/v1/agents/osa_navigation", (route) => route.fulfill({ json: agent }));
  await page.route("**/api/v1/agents/osa_navigation/capabilities?**", (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto("/agents/manage/created/");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Navigation Agent", exact: true })).toBeVisible();
  const activeResource = page.getByTestId("unified-nav-my_agents");
  for (const [name, path] of [["我聘用的", "hired"], ["我创建的", "created"], ["分享给我的", "shared"], ["已归档", "archived"], ["待审批", "governance"], ["团队智能体", "team"], ["内置智能体", "builtin"]]) {
    const tab = page.getByRole("navigation", { name: "智能体管理视图" }).getByRole("link", { name, exact: true });
    await expect(tab).toHaveAttribute("href", `/agents/manage/${path}/`);
    await tab.click();
    await expect(page).toHaveURL(new RegExp(`/agents/manage/${path}/?$`));
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(activeResource).toHaveAttribute("aria-current", "page");
  }
  await page.getByRole("navigation", { name: "智能体管理视图" }).getByRole("link", { name: "我创建的", exact: true }).click();
  await expect(page).toHaveURL(/manage\/created\/?$/);
  // The previous view's rows stay until the created view's rows arrive; open the row once it belongs to 我创建的.
  const createdRow = page.locator(".am-management-identity").first();
  await expect(createdRow).toHaveAttribute("href", /return_view=created/);
  await createdRow.click();
  // The first visit to the detail route can wait for the dev server to compile it.
  await expect(page).toHaveURL(/return_view=created/, { timeout: 15_000 });
  // Drill-down breadcrumb "‹ 我的智能体" (polish spec D1).
  await page.locator(".ui-back-link").getByText("我的智能体", { exact: true }).click();
  await expect(page).toHaveURL(/manage\/created\/?$/);
  await expect(page.getByRole("navigation", { name: "智能体管理视图" }).getByRole("link", { name: "我创建的", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(activeResource).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page).toHaveURL(/detail/);
  await page.goForward();
  await expect(page.getByRole("navigation", { name: "智能体管理视图" }).getByRole("link", { name: "我创建的", exact: true })).toHaveAttribute("aria-current", "page");
});

test("the Tools page's 管理团队连接 opens the Connections page's 团队连接 tab", async ({ page }) => {
  await prepare(page, "owner");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/capabilities/tools/");
  // The header action; administrators may also get it beside the note about sources that are not on.
  await page.getByRole("link", { name: "管理团队连接", exact: true }).first().click();
  // `next dev` compiles the team connections page on its first visit.
  await expect(page).toHaveURL(/\/connections\/team\/?$/, { timeout: 30_000 });
  await expect(page.getByTestId("unified-nav-connections")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "连接视图" }).getByRole("link", { name: "团队连接" })).toHaveAttribute("aria-current", "page");
});

test("My Agents opens hired agents and keeps built-in configuration in the same area", async ({ page }) => {
  await prepare(page, "owner");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/reports/");
  const primary = page.getByTestId("unified-sidebar").getByRole("navigation", { name: "主导航", exact: true });
  await expect(primary.locator(':scope > a, :scope > button, :scope > div > .unified-sidebar-nav-group-row > :is(button,a):first-child')).toHaveText(["新工作", "我的报告", "定时任务", "资料库", "智能体", "能力中心"]);
  await openMyAgents(page);
  await page.waitForURL(/agents\/manage\/hired\/?$/);
  await expect(page.getByTestId("unified-nav-my_agents")).toHaveAttribute("aria-current", "page");
  const sidebar = page.getByTestId("unified-sidebar");
  await expect(sidebar).toHaveAttribute("data-presentation", "expanded");
  // Built-in Agents are My Agents' 内置智能体 tab (IA P3 B1), so My Agents' header ⋯ no longer repeats the entry.
  await page.locator(".ui-page-header").getByRole("button", { name: "更多操作", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "智能体概览", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "管理内置智能体", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "内置智能体", exact: true }).click();
  await page.waitForURL(/agents\/manage\/builtin\/?$/);
  await expect(page.getByTestId("unified-nav-my_agents")).toHaveAttribute("aria-current", "page");
  // The marketplace's header ⋯ opens the same tab.
  await page.getByTestId("unified-nav-agent_marketplace").click();
  await page.waitForURL(/agents\/marketplace\/?$/);
  await page.locator(".ui-page-header").getByRole("button", { name: "更多操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "管理内置智能体", exact: true }).click();
  await page.waitForURL(/agents\/manage\/builtin\/?$/);
  await expect(page.getByTestId("unified-nav-my_agents")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "内置智能体", exact: true })).toHaveAttribute("aria-current", "page");
  await openMyAgents(page);
  await page.waitForURL(/agents\/manage\/hired\/?$/);
  await expect(page.getByTestId("unified-nav-my_agents")).toHaveAttribute("aria-current", "page");
  await expect(sidebar).toHaveAttribute("data-presentation", "expanded");
  await openCapabilityOverview(page);
  await page.waitForURL(/\/capabilities\/?$/);
});

test("existing Owner deep links keep their primary entry when the market is unavailable", async ({ page }) => {
  await prepare(page, "member", false);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/v1/team-subagents/osa_owned?detail=manager", (route) => route.fulfill({ json: {
    kind: "team_owner_manager_detail", schema_version: 1, id: "osa_owned", definition_mode: "revisioned",
  } }));
  await page.goto("/agents/manage/configure/?agent_id=osa_owned");
  const entry = page.getByTestId("unified-nav-agents");
  await expect(entry).toHaveAttribute("aria-current", "page");
  await expect(entry).toHaveAttribute("href", "/agents/manage/configure/?agent_id=osa_owned");
  await expect(page.locator(".ui-banner")).toContainText("尚未开放版本管理");
  await openCapabilityOverview(page);
  await expect(page).toHaveURL(/\/capabilities\/?$/);
});

test("a release review opens directly and keeps My Agents selected", async ({ page }) => {
  await prepare(page, "owner");
  await page.setViewportSize({ width: 1440, height: 1000 });
  const detailEndpoint = "**/api/v1/agents/osa_owned/release-candidates/arc_1";
  await page.route(detailEndpoint, (route) => route.fulfill({
    status: 404, json: { detail: "这份发布候选已不可用" },
  }));
  const detailResponse = page.waitForResponse((response) => response.url().endsWith("/agents/osa_owned/release-candidates/arc_1"));
  await page.goto("/agents/manage/review/?release_candidate=arc_1&agent_id=osa_owned");
  expect((await detailResponse).status()).toBe(404);
  await expect(page.getByTestId("unified-nav-my_agents")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "待审批" })).toHaveAttribute("href", "/agents/manage/governance/");
});

test("team connections are the Connections page's 团队连接 tab, reached from the overview, the tabs and the old routes", async ({ page }) => {
  await prepare(page, "owner");
  await page.route("**/api/v1/team-tool-sources", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v1/team-builtin-tools", (route) => route.fulfill({ json: [] }));
  // The 团队连接 tab hosts the Datarc data sources and the overview counts them for admins.
  await page.route("**/api/v1/datarc-connections**", (route) => route.fulfill({ json: { items: [] } }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/capabilities/");
  const entry = page.getByTestId("capability-tile-connections").getByRole("link", { name: "管理团队连接", exact: true });
  await expect(entry).toHaveAttribute("href", "/connections/team/");
  await entry.click();
  // `next dev` compiles a management page on its first visit (the team connections page took 7.5 s locally).
  await expect(page).toHaveURL(/\/connections\/team\/?$/, { timeout: 30_000 });
  const tabs = page.getByRole("navigation", { name: "连接视图" });
  await expect(tabs.getByRole("link", { name: "团队连接" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("unified-nav-connections")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "＋ 添加连接" })).toBeVisible();
  await expect(page.getByTestId("tools-manager").getByRole("alert")).toHaveCount(0);
  await tabs.getByRole("link", { name: "我的连接" }).click();
  await expect(page).toHaveURL(/\/connections\/?$/, { timeout: 30_000 });
  await expect(page.getByRole("navigation", { name: "连接视图" }).getByRole("link", { name: "我的连接" })).toHaveAttribute("aria-current", "page");
  // Sign-in returns issued before the move, bookmarks and earlier links carry the Team settings route; it opens the tab
  // with its query.
  await page.goto("/team/settings/tools/?from_agent=osa_1&dependency=uploadFile");
  await expect(page).toHaveURL(/\/connections\/team\/?\?from_agent=osa_1&dependency=uploadFile$/, { timeout: 30_000 });
  await page.goto("/settings/tools/");
  await expect(page).toHaveURL(/\/connections\/team\/?$/, { timeout: 30_000 });
});

test("team Skills are the Skills page's 团队技能 tab, reached from the overview, the tabs and the old route", async ({ page }) => {
  await prepare(page, "owner");
  await page.route("**/api/v1/team-skills", (route) => route.fulfill({ json: { items: [] } }));
  await page.goto("/capabilities/");
  const entry = page.getByTestId("capability-center").getByRole("link", { name: "管理团队技能", exact: true });
  await expect(entry).toHaveAttribute("href", "/skills/team/");
  await entry.click();
  await expect(page).toHaveURL(/\/skills\/team\/?$/, { timeout: 30_000 });
  const tabs = page.getByRole("navigation", { name: "技能视图" });
  await expect(tabs.getByRole("link", { name: "团队技能" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("unified-nav-skills")).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "全部技能" }).click();
  await expect(page).toHaveURL(/\/skills\/?$/);
  await expect(page.getByRole("navigation", { name: "技能视图" }).getByRole("link", { name: "全部技能" })).toHaveAttribute("aria-current", "page");
  // Notifications and bookmarks still carry the Team settings route; it opens the tab with its query.
  await page.goto("/team/settings/workflows/?focus=oskill_a");
  await expect(page).toHaveURL(/\/skills\/team\/?\?focus=oskill_a$/, { timeout: 30_000 });
});

test("team Plugins are managed on the Plugins list's Team group, reached from the overview and the former addresses", async ({ page }) => {
  await prepare(page, "owner");
  await page.goto("/capabilities/");
  const entry = page.getByTestId("capability-center").getByRole("link", { name: "管理团队插件", exact: true });
  await expect(entry).toHaveAttribute("href", "/capabilities/plugins/?source=team");
  await entry.click();
  await expect(page).toHaveURL(/\/capabilities\/plugins\/\?source=team$/, { timeout: 30_000 });
  await expect(page.getByTestId("plugins-table").getByRole("link", { name: "Research", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "插件视图" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "新建插件", exact: true })).toHaveAttribute("href", "/capabilities/plugins/new/?from=list");
  await expect(page.getByTestId("unified-nav-capabilities_catalog")).toHaveAttribute("aria-current", "page");
  // Bookmarks and earlier links still carry the former addresses; they open the Team group with their query.
  for (const old of ["/team/settings/plugins/?focus=tcap_a", "/capabilities/plugins/team/?focus=tcap_a"]) {
    await page.goto(old);
    await expect(page).toHaveURL(/\/capabilities\/plugins\/\?source=team&focus=tcap_a$/, { timeout: 30_000 });
  }
});

test("native management links preserve the overview in a new browser tab", async ({ page }) => {
  await prepare(page, "owner");
  await page.goto("/capabilities/");
  const link = page.getByTestId("capability-center").getByRole("link", { name: "管理团队连接", exact: true });
  const opened = page.context().waitForEvent("page");
  await link.click({ modifiers: ["ControlOrMeta"] });
  const popup = await opened;
  await expect(popup).toHaveURL(/\/connections\/team\/?$/);
  await popup.close();
  await expect(page).toHaveURL(/capabilities\/?$/);
});

for (const width of [900, 390]) {
  test(`capability resource navigation remains reachable at width ${width}`, async ({ page }, testInfo) => {
    await prepare(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/capabilities/tools/");
    await page.getByTestId("mobile-topbar-hamburger").click();
    const surface = width < 768 ? page.getByTestId("sessions-drawer") : page.getByTestId("unified-sidebar");
    const prefix = width < 768 ? "unified-drawer-nav" : "unified-nav";
    await expect(surface.getByRole("navigation", { name: "主导航" })).toBeVisible();
    await expect(surface.getByTestId(`${prefix}-tools_catalog`)).toHaveAttribute("aria-current", "page");
    await page.screenshot({ path: `/tmp/capability-organize-${width}-${testInfo.project.name}.png` });
    await surface.getByTestId(`${prefix}-capabilities_catalog`).click();
    await expect(page).toHaveURL(/capabilities\/plugins\/?$/);
    await expect(page.getByTestId("plugins-table").getByText("Research", { exact: true })).toBeVisible();
    if (width < 768) await expect(page.getByTestId("sessions-drawer")).toHaveCount(0);
  });
}

for (const width of [1440, 900, 390]) {
  test(`Agent sidebar pages and default destination at width ${width}`, async ({ page }) => {
    await prepare(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/agents/");
    await expect(page).toHaveURL(/agents\/manage\/hired\/?$/);
    const tabs = page.getByRole("navigation", { name: "智能体管理视图" });
    await expect(tabs.getByRole("link", { name: "我聘用的", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(tabs.getByRole("link", { name: "团队治理", exact: true })).toHaveCount(0);
    const prefix = width < 768 ? "unified-drawer-nav" : "unified-nav";
    const open = async () => {
      if (width < 1024) await page.getByTestId("mobile-topbar-hamburger").click();
    };
    await open();
    // The group name only expands; My Agents is the child that opens Hired by me.
    await expect(page.getByTestId(`${prefix}-agents`)).not.toHaveAttribute("href", /./);
    for (const [id, path] of [["agent_marketplace", "marketplace"], ["agent_charts", "charts"], ["my_agents", "manage/hired"]]) {
      await expect(page.getByTestId(`${prefix}-${id}`)).toHaveAttribute("href", `/agents/${path}/`);
    }
    await page.getByTestId(`${prefix}-agent_marketplace`).click();
    await expect(page).toHaveURL(/agents\/marketplace\/?$/);
    await open();
    await expect(page.getByTestId(`${prefix}-agent_marketplace`)).toHaveAttribute("aria-current", "page");
    await page.getByTestId(`${prefix}-agent_charts`).click();
    await expect(page).toHaveURL(/agents\/charts\/?$/);
    await open();
    await expect(page.getByTestId(`${prefix}-agent_charts`)).toHaveAttribute("aria-current", "page");
    await page.getByTestId(`${prefix}-my_agents`).click();
    await expect(page).toHaveURL(/agents\/manage\/hired\/?$/);
    await expect(tabs.getByRole("link", { name: "我聘用的", exact: true })).toHaveAttribute("aria-current", "page");
    if (width === 1440) await page.screenshot({ path: "/tmp/agent-navigation-desktop.png" });
  });
}

test("Agent sidebar compact menu keeps all three destinations", async ({ page }) => {
  await prepare(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/agents/manage/hired/");
  await expect(page.getByRole("navigation", { name: "智能体管理视图" })).toBeVisible();
  await page.getByRole("button", { name: "收起侧栏", exact: true }).click();
  await page.getByTestId("unified-nav-agents").click();
  const menu = page.getByRole("menu", { name: /^智能体/ });
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  await expect(menu.getByRole("menuitem", { name: "市场", exact: true })).toHaveAttribute("href", "/agents/marketplace/");
  await expect(menu.getByRole("menuitem", { name: "我的智能体", exact: true })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("unified-nav-agents")).toBeFocused();
  await page.getByTestId("unified-nav-agents").press("Enter");
  await menu.getByRole("menuitem", { name: "市场", exact: true }).click();
  await expect(page).toHaveURL(/agents\/marketplace\/?$/);
});
