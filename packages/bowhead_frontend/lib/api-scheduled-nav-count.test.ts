// @vitest-environment node
/**
 * The sidebar's 定时任务 count is a shared, TTL-cached value: creating, changing or deleting a task on the page
 * marks it stale so the sidebar agrees with the page's 已启用 n / 20; a refused request leaves it alone.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const apiJson = vi.hoisted(() => vi.fn());
const apiVoid = vi.hoisted(() => vi.fn());
vi.mock("./api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api-client")>()),
  apiJson,
  apiVoid,
}));

import { createScheduledJob, deleteScheduledJob, patchScheduledJob, type CreateScheduledJobPayload } from "./api";
import { onSettingsNavCountsChanged } from "./settings-nav-signal";

const JOB: CreateScheduledJobPayload = { name: "月度经营复盘", query: "上个月的经营复盘", cron: "0 9 1 * *", workspace_id: "ws_1", tz: "Asia/Shanghai" };
const changed = vi.fn();
const stop = onSettingsNavCountsChanged(changed);
afterAll(stop);

afterEach(() => {
  apiJson.mockReset();
  apiVoid.mockReset();
  changed.mockReset();
});

describe("scheduled job mutations and the sidebar count", () => {
  it("marks the count stale after a create, a change and a delete", async () => {
    apiJson.mockResolvedValue({ id: "sj_1" });
    apiVoid.mockResolvedValue(undefined);
    await createScheduledJob(JOB);
    await patchScheduledJob("sj_1", { status: "paused" });
    await deleteScheduledJob("sj_1");
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("leaves the count alone when the request is refused", async () => {
    apiJson.mockRejectedValue(new Error("scheduled_active_limit"));
    await expect(createScheduledJob(JOB)).rejects.toThrow();
    expect(changed).not.toHaveBeenCalled();
  });
});

