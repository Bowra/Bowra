import { expect, test as base } from "@playwright/test";

const test = base.extend<{ localDirectory: boolean; departments: boolean }>({ localDirectory: [false, { option: true }], departments: [false, { option: true }] });

test.describe("admin access page", () => {
  test.beforeEach(async ({ page, localDirectory, departments }) => {
    await page.route("**/api/v1/auth/me", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "u_admin",
          email: "admin@example.com",
          display_name: "Admin",
          avatar_url: null,
          team_id: "team_1",
          capabilities: { local_directory: localDirectory, local_departments: departments },
          tier: "pro",
          role: "team_admin",
          status: "active",
          email_verified: true,
          credit_balance: 100,
          credit_quota: 100,
          locale: "zh-CN",
          timezone: "Asia/Shanghai",
          is_team_admin: true,
          workspace_count: 1,
          needs_onboarding: false,
        }),
      });
    });
    await page.route("**/api/v1/groups", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "grp_new",
            team_id: "team_1",
            workspace_id: "ws_sales",
            name: "Sales",
            description: "",
            status: "active",
            member_count: 0,
            created_by: "u_admin",
            created_at: "2026-06-05T00:00:00Z",
            updated_at: "2026-06-05T00:00:00Z",
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [{
            id: "grp_sales",
            team_id: "team_1",
            workspace_id: "ws_sales",
            name: "Sales",
            description: "",
            status: "active",
            member_count: 1,
            created_by: "u_admin",
            created_at: "2026-06-05T00:00:00Z",
            updated_at: "2026-06-05T00:00:00Z",
          }],
        }),
      });
    });
    await page.route("**/api/v1/groups/grp_sales/members", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [{
            group_id: "grp_sales",
            user_id: "u_sales",
            role: "member",
            email: "sales@example.com",
            display_name: "Sales",
            created_at: "2026-06-05T00:00:00Z",
          }],
        }),
      });
    });
    await page.route("**/api/v1/resource-grants", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      });
    });
    await page.route("**/api/v1/auth/me/workspaces", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      });
    });
    await page.route("**/api/v1/workspaces", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      });
    });
    await page.route("**/api/v1/admin/spaces?*", (route) => route.fulfill({ json: {
      items: [{ workspace_id: "ws_sales", name: "Sales Space", status: "active" }],
      next_cursor: null,
    } }));
    await page.route("**/api/v1/permissions/explain", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          allowed: true,
          reason: "allowed_by_grant",
          shadow: false,
          grant_id: "grant_1",
          access_context: {
            user_id: "u_admin",
            team_id: "team_1",
            workspace_id: "ws_sales",
            workspace_role: "ws_admin",
            group_ids: ["grp_sales"],
            policy_epoch: 2,
            is_team_admin: true,
          },
        }),
      });
    });
  });

  test.describe("local directory", () => {
    test.use({ localDirectory: true });

    test("deletes a local rule after confirmation and detects a changed rule", async ({ page }) => {
      let deleted = false;
      let revision = 2;
      const attempts: string[] = [];
      await page.route("**/api/v1/groups", route => route.fulfill({ json: {
        items: deleted ? [] : [{
          id: "grp_sales", team_id: "team_1", workspace_id: null, name: "Sales leads", status: "active",
          member_count: 1, membership_rule: { department: "Sales", title: "Lead", revision },
        }],
      } }));
      await page.route("**/api/v1/groups/grp_sales?revision=*", route => {
        const request = route.request();
        attempts.push([request.method(), request.headers()["x-team-id"], new URL(request.url()).search].join(" "));
        if (revision === 2) {
          revision++;
          return route.fulfill({ status: 409, json: { detail: { code: "stale_revision" } } });
        }
        deleted = true;
        return route.fulfill({ status: 204 });
      });
      await page.goto("/admin/access/");
      const open = page.getByRole("button", { name: /删除规则组|Delete rule-based group/ }).first();
      const confirm = page.getByRole("alertdialog", { name: /Sales leads/ });
      await open.click();
      await expect(confirm).toContainText(/个人授权和其他组不受影响|individual grants and other groups/);
      await confirm.getByRole("button", { name: /取消|Cancel/ }).click();
      expect(attempts).toEqual([]);
      await open.click();
      await confirm.getByRole("button", { name: /删除规则组|Delete rule-based group/ }).click();
      await expect(page.getByText(/规则已变化|The rule changed/)).toBeVisible();
      await page.reload();
      await open.click();
      await confirm.getByRole("button", { name: /删除规则组|Delete rule-based group/ }).click();
      await expect(confirm).toBeHidden();
      await expect(open).toHaveCount(0);
      await expect(page.getByText("Sales leads", { exact: true })).toHaveCount(0);
      expect(attempts).toEqual(["DELETE team_1 ?revision=2", "DELETE team_1 ?revision=3"]);
    });

    test("creates a rule-based group from Access control without a directory connection", async ({ page }) => {
      const conditions = { department: "East", title: "Manager" };
      await page.route("**/api/v1/team/directory-sync", route => route.fulfill({ status: 404 }));
      await page.route("**/api/v1/group-rules/preview", route => route.fulfill({
        json: { total: 1, items: [{ user_id: "reader", display_name: "Casey", email: "casey@example.org" }] },
      }));
      await page.goto("/admin/access/");
      await page.getByRole("button", { name: /新建规则组|Create rule-based group/ }).click();
      const editor = page.getByRole("dialog");
      await editor.getByLabel(/群组名称|Group name/).fill("East managers");
      await editor.getByLabel(/部门|Department/).fill(conditions.department);
      await editor.getByLabel(/职位|Job title/).fill(conditions.title);
      await expect(editor.getByText("Casey · casey@example.org")).toBeVisible();
      const save = page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname.endsWith("/groups"));
      await editor.getByRole("button", { name: /保存|Save/ }).click();
      expect((await save).postDataJSON()).toEqual({ name: "East managers", membership_rule: conditions });
      await expect(editor).toHaveCount(0);
      await page.getByRole("tab", { name: /资源授权|Resource grants/i }).click();
      await expect(page.getByRole("heading", { name: /资源授权|Resource grants/i })).toBeVisible();
    });
  });

  test.describe("department rules", () => {
    test.use({ localDirectory: true, departments: true });
    test("selects one of two identically named departments and saves the previewed group", async ({ page }) => {
      await page.route("**/api/v1/teams/team_1/departments", route => route.fulfill({
        json: { revision: "tree", items: [
          { id: "east", path: "East / Sales", name: "Sales" },
          { id: "west", path: "West / Sales", name: "Sales" },
        ] },
      }));
      await page.route("**/api/v1/group-rules/preview", route => route.fulfill({
        json: { total: 1, token: "current", items: [{ user_id: "reader", display_name: "Casey", email: "casey@example.org" }] },
      }));
      await page.goto("/admin/access/");
      await page.getByRole("button", { name: /新建规则组|Create rule-based group/ }).click();
      const editor = page.getByRole("dialog");
      await editor.getByLabel(/群组名称|Group name/).fill("East managers");
      await editor.getByRole("combobox", { name: /部门|Department/ }).selectOption({ label: "East / Sales" });
      await expect(editor.getByRole("checkbox", { name: /包含下级部门|Include subdepartments/ })).not.toBeChecked();
      await editor.getByLabel(/职位|Job title/).fill("Manager");
      await expect(editor.getByText("Casey · casey@example.org")).toBeVisible();
      const save = page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname.endsWith("/groups"));
      await editor.getByRole("button", { name: /保存|Save/ }).click();
      expect((await save).postDataJSON()).toEqual({
        name: "East managers", membership_rule: { department: "", department_id: "east", title: "Manager", include_descendants: false },
        preview_token: "current",
      });
      await expect(editor).toHaveCount(0);
    });
  });

  test("renders groups and explains a permission", async ({ page }) => {
    await page.goto("/admin/access/");
    await expect(
      page.getByRole("heading", { name: /访问控制|Access/, level: 1 }),
    ).toBeVisible();
    // The group's Space reads by name, not by ID.
    await expect(page.getByRole("button", { name: /Sales.*Sales Space/ })).toBeVisible();
    const explain = page.locator("section", { has: page.getByRole("heading", { name: /解释|Explain/ }) });
    await explain.getByRole("combobox", { name: /空间|Space/ }).click();
    await page.getByRole("listbox").getByRole("option", { name: /Sales Space/ }).click();
    await explain.getByPlaceholder("resource_id").fill("workspace:ws_sales");
    await explain.getByRole("button", { name: /解释|Explain/ }).click();
    await expect(explain.getByText(/一条适用于你的「允许」授权覆盖了这项权限|An allow grant that applies to you covers this permission/)).toBeVisible();
    await expect(explain.locator("code", { hasText: "allowed_by_grant" })).toHaveCount(0);
    await expect(page.getByText(/版本 2|epoch 2/i)).toBeVisible();
  });

  test("submits create group form", async ({ page }) => {
    let posted = false;
    await page.route("**/api/v1/groups", async (route) => {
      if (route.request().method() === "POST") {
        posted = true;
        const body = JSON.parse(route.request().postData() || "{}");
        expect(body.name).toBe("Finance");
        expect(body.workspace_id).toBe("ws_sales");
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "grp_finance",
            team_id: "team_1",
            workspace_id: "ws_finance",
            name: "Finance",
            description: "",
            status: "active",
            member_count: 0,
            created_by: "u_admin",
            created_at: "2026-06-05T00:00:00Z",
            updated_at: "2026-06-05T00:00:00Z",
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto("/admin/access/");
    // The explain form below has its own Space picker, so address the create-group form.
    const createGroup = page.locator("form.access-form").first();
    await createGroup.getByRole("textbox", { name: /名称|Name/ }).fill("Finance");
    await createGroup.getByRole("combobox", { name: /空间|Space/ }).click();
    await page.getByRole("listbox").getByRole("option", { name: /Sales Space/ }).click();
    await createGroup.getByRole("button", { name: /创建|Create/ }).click();
    await expect.poll(() => posted).toBe(true);
  });

  test("selects a resource and member by name and saves the reviewed grant", async ({ page }) => {
    await page.route("**/api/v1/team-subagents/tools", (route) => route.fulfill({ json: {
      native_tools: ["canvas_add_section"], team_tools: [],
    } }));
    await page.route("**/api/v1/admin/members?*", (route) => route.fulfill({ json: {
      items: new URL(route.request().url()).searchParams.get("q") === "Sales"
        ? [{ user_id: "u_sales", display_name: "Sales", email: "sales@example.com" }]
        : [],
    } }));
    let posted = false;
    await page.route("**/api/v1/resource-grants", async (route) => {
      if (route.request().method() === "POST") {
        posted = true;
        const body = JSON.parse(route.request().postData() || "{}");
        expect(body).toMatchObject({
          resource_kind: "tool",
          resource_id: "canvas_add_section",
          principal_type: "user",
          principal_id: "u_sales",
          permission: "use",
          effect: "deny",
        });
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "grant_tool",
            team_id: "team_1",
            resource_kind: "tool",
            resource_id: "canvas_add_section",
            principal_type: "user",
            principal_id: "u_sales",
            permission: "use",
            effect: "deny",
            created_by: "u_admin",
            created_at: "2026-06-05T00:00:00Z",
            updated_at: "2026-06-05T00:00:00Z",
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto("/admin/access/");
    const grants = page.locator(".access-wide", {
      has: page.getByRole("heading", { name: /资源授权|Resource Grants/ }),
    });
    const save = grants.getByRole("button", { name: /保存|Save/ });
    await expect(save).toBeDisabled();
    await grants.getByRole("combobox", { name: "资源类型", exact: true }).selectOption("tool");
    await grants.getByRole("combobox", { name: "资源", exact: true }).selectOption("canvas_add_section");
    await grants.getByRole("combobox", { name: "授权对象类型", exact: true }).selectOption("user");
    await grants.getByRole("searchbox", { name: "按名称搜索授权对象" }).fill("Sales");
    await grants.getByRole("combobox", { name: "授权对象", exact: true }).selectOption({ label: "Sales · sales@example.com" });
    await grants.getByRole("combobox", { name: "权限", exact: true }).selectOption("use");
    await grants.getByRole("combobox", { name: "效果", exact: true }).selectOption("deny");
    await expect(grants.locator(".resource-grant-summary")).toContainText("Sales · sales@example.com");
    await expect(grants.locator(".resource-grant-summary")).toContainText("canvas_add_section");
    expect(posted).toBe(false);
    await save.click();
    await expect.poll(() => posted).toBe(true);
  });

  test("keeps the mobile page and primary actions inside the viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/access/");

    for (const control of [
      page.getByRole("button", { name: /刷新|Refresh/ }),
      page.getByRole("button", { name: /创建|Create/ }),
      page.getByRole("button", { name: /添加|Add/ }),
      page.getByRole("button", { name: /保存|Save/ }),
      page.getByRole("button", { name: /解释|Explain/ }),
    ]) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }

    const dimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(dimensions.documentWidth).toBeLessThanOrEqual(
      dimensions.viewportWidth,
    );
  });
});
