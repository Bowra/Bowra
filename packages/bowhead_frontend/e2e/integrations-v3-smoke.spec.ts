import { expect, test, type Route } from "@playwright/test";

import { mockAuthedApp } from "./_app-mocks";

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

test("integration overview keeps stopped, readiness, and runtime states independent", async ({
  page,
}) => {
  await mockAuthedApp(page, { subagentManagement: true });
  await page.route("**/api/v1/integrations/feishu/admin/connection", (route) =>
    route.fulfill(json({ revision: 1, app_id: "cli_example", enabled: false, event_ingress: "webhook" })),
  );
  await page.route(
    "**/api/v1/team-settings/integrations/overview",
    async (route: Route) => {
      await route.fulfill(
        json({
          items: [
            {
              provider: "feishu",
              available: true,
              configured: true,
              enabled: false,
              healthy: false,
            },
          ],
        }),
      );
    },
  );

  await page.goto("/team/settings/integrations/");

  await expect(
    page.getByRole("heading", { level: 1, name: "消息渠道" }),
  ).toBeVisible({ timeout: 30_000 });
  // A stopped integration is not listed as connected, keeps its saved
  // configuration state, and does not claim a healthy runtime.
  await expect(
    page.getByText("还没有已连接并正常运行的渠道。"),
  ).toBeVisible();
  const feishuCard = page
    .locator("article")
    .filter({ hasText: "在飞书私聊或群聊中与 Bowhead 对话。" });
  await expect(feishuCard).toContainText("已保存配置，可继续完成接入。");
  await expect(page.getByText("运行正常", { exact: true })).toHaveCount(0);

  await feishuCard.getByRole("button", { name: /继续接入/ }).click();
  await expect(page).toHaveURL(/\/team\/settings\/integrations\/feishu\/?$/, {
    timeout: 30_000,
  });
  await expect(page.getByRole("heading", { name: "飞书" })).toBeVisible();
  await expect(page.getByLabel("App ID")).toHaveValue("cli_example");
  await page.getByRole("tab", { name: "接入验证" }).click();
  await expect(page.getByText("已停用", { exact: true })).toBeVisible();
});
