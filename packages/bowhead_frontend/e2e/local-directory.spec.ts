import { expect, test, type Page } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

async function mockPeople(page: Page) {
  await mockAuthedApp(page, { subagentManagement: true });
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        id: "u_smoke",
        team_id: "team_smoke",
        team_role: "owner",
        is_team_admin: true,
        email: "owner@example.org",
        capabilities: { local_directory: true, local_departments: true },
      },
    }),
  );
  await page.route("**/api/v1/auth/capabilities", (route) =>
    route.fulfill({
      json: {
        deployment_mode: "local",
        auth_methods: ["password"],
        public_registration: false,
      },
    }),
  );
  const members = ["Sam", "Lee"].map((name) => ({
    user_id: "u_" + name,
    email: name + "@example.org",
    display_name: name,
    team_role: "member",
    tier: "pro",
    is_owner: false,
    created_at: "2026-12-10T00:00:00Z",
  }));
  await page.route(/\/api\/v1\/admin\/members\?/, (route) =>
    route.fulfill({
      json: {
        your_role: "owner",
        owner_id: "u_smoke",
        items: members,
        total: members.length,
      },
    }),
  );
  await page.route("**/api/v1/admin/members/*/workspace-grants", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v1/teams/team_smoke/departments", (route) =>
    route.fulfill({
      json: {
        revision: "tree",
        items: [{ id: "dept_a", name: "East", path: "East", parent_id: null, depth: 0, member_count: 0 }],
      },
    }),
  );
  return members;
}

test("member account editors never stack drawers across saves, cancel and Back", async ({ page }) => {
  const members = await mockPeople(page);
  const writes: string[] = [];
  await page.route("**/api/v1/teams/team_smoke/members/*/organization", (route) => {
    if (route.request().method() === "PUT") writes.push(route.request().url().split("/").at(-2)!);
    return route.fulfill({
      json: { title: "Lead", department: "", department_ids: [], revision: 1, manager_id: null },
    });
  });
  await page.route("**/api/v1/teams/team_smoke/members/*/organization/preview", (route) =>
    route.fulfill({
      json: { added: [], removed: [], retained_by_name: [] },
    }),
  );
  await page.goto("/team/settings/people/");
  const drawers = page.locator('[role="dialog"]');
  for (const member of members) {
    await page.getByText(member.display_name, { exact: true }).first().click();
    await page.getByRole("tab", { name: "资料与账号" }).click();
    const edit = page.getByRole("button", { name: "编辑", exact: true });
    await edit.click();
    const profile = page.getByRole("dialog", { name: /任职资料/ });
    await expect(profile).toBeVisible();
    await profile.getByRole("button", { name: "取消" }).click();
    await expect(drawers).toHaveCount(1);
    await edit.click();
    await profile.getByRole("checkbox", { name: "East" }).check();
    await profile.getByRole("button", { name: "保存" }).click();
    await expect(profile).toBeHidden();
    await expect(drawers).toHaveCount(1);
    if (member === members[0]) await page.getByRole("button", { name: "关闭", exact: true }).click();
    else await page.goBack();
    await expect(drawers).toHaveCount(0);
  }
  expect(writes).toEqual(["u_Sam", "u_Lee"]);
});

test("retiring a department reconciles interrupted responses without repeating a committed change", async ({
  page,
}) => {
  await mockPeople(page);
  let online = true;
  let writes = 0;
  await page.route("**/api/v1/teams/team_smoke/departments", (route) => {
    if (route.request().method() === "POST") {
      writes++;
      if (writes === 1) online = false;
      return route.abort();
    }
    if (!online) return route.abort();
    if (writes === 2) return route.fulfill({ json: { revision: "new", items: [] } });
    return route.fallback();
  });
  await page.goto("/team/settings/people/");
  await page.getByRole("tab", { name: "部门" }).click();
  const dialog = page.getByRole("alertdialog");
  async function retire() {
    await page.getByRole("button", { name: "East 的操作" }).click();
    await page.getByRole("menuitem", { name: /停用部门/ }).click();
    await dialog.getByRole("button", { name: "停用部门" }).click();
  }
  await retire();
  await expect(dialog).toContainText("无法确认部门是否已停用");
  await expect(dialog.getByRole("button", { name: "停用部门" })).toBeDisabled();
  expect(writes).toEqual(1);
  online = true;
  await dialog.getByRole("button", { name: "重新加载" }).click();
  await retire();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/暂无部门/)).toBeVisible();
  expect(writes).toEqual(2);
});
