/**
 * The "定时任务已设置" card (scheduled tasks optimization tech design §2.3): it words the saved snapshot in the
 * interface language, hides rows that do not apply, names the task's zone when it is not the viewer's, and its one
 * action opens the task's row on the Scheduled tasks page.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { scheduleZoneLabel } from "@/lib/schedule-cadence";
import type { ScheduledJobCreatedFacts } from "@/lib/step-facts";

import { ScheduledJobCard, ScheduledJobCards } from "./scheduled-job-card";

const push = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push, replace: vi.fn() }) }));
const zone = vi.hoisted(() => ({ current: "Asia/Shanghai" }));
vi.mock("@/lib/time-zone", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/time-zone")>()),
  useViewerTimeZone: () => zone.current,
}));

const MONTHLY: ScheduledJobCreatedFacts = {
  v: 1,
  kind: "scheduled_job_created",
  job_id: "sj_1",
  name: "月度经营复盘",
  cron: "0 9 1 * *",
  tz: "Asia/Shanghai",
  next_run_at: "2099-01-01T01:00:00+00:00",
  session_strategy: "fresh",
  notify_email_count: 1,
  bound_form: "personal_skill",
  bound_name: "weekly-report",
};

/** The value beside a fact label, or null when the row is hidden. */
function fact(label: string): string | null {
  const term = screen.queryByText(label, { selector: "dt" });
  return term ? (term.nextElementSibling?.textContent ?? "") : null;
}

afterEach(() => {
  cleanup();
  push.mockReset();
  zone.current = "Asia/Shanghai";
});

describe("ScheduledJobCard", () => {
  it("shows the saved snapshot and opens the task's row", () => {
    renderIntl(<ScheduledJobCard job={MONTHLY} />);
    expect(screen.getByText("定时任务已设置")).toBeTruthy();
    expect(screen.getByText("月度经营复盘")).toBeTruthy();
    expect(fact("频率")).toBe("每月 1 日 09:00");
    expect(fact("下次运行")).not.toContain("你的时间");
    expect(fact("步骤")).toBe("按技能「weekly-report」执行");
    expect(fact("结果")).toBe("每次生成一份独立报告");
    expect(fact("通知")).toBe("跑完发邮件到 1 个地址");
    fireEvent.click(screen.getByRole("button", { name: "在定时任务中查看" }));
    expect(push).toHaveBeenCalledWith("/scheduled/?job=sj_1");
  });

  it("names the task's zone when the viewer is elsewhere, and says the next run is in the viewer's time", () => {
    zone.current = "America/Los_Angeles";
    renderIntl(<ScheduledJobCard job={MONTHLY} />);
    const label = scheduleZoneLabel("Asia/Shanghai", "America/Los_Angeles", "zh-CN");
    expect(fact("频率")).toBe(`每月 1 日 09:00（${label}）`);
    // The zone and its brackets are one block, so a narrow card breaks before the brackets, not inside the name.
    expect(screen.getByText(`（${label}）`, { selector: ".schedule-zone-label" })).toBeTruthy();
    expect(fact("下次运行")).toContain("（你的时间）");
  });

  it("hides the rows a manual, Agent-bound task without email does not have", () => {
    renderIntl(
      <ScheduledJobCard
        job={{ ...MONTHLY, cron: "@manual", next_run_at: undefined, session_strategy: "anchor", notify_email_count: 0, bound_form: "team_subagent", bound_name: undefined }}
      />,
    );
    expect(fact("频率")).toBe("手动，只在你点「立即运行」时执行");
    expect(fact("下次运行")).toBeNull();
    expect(fact("步骤")).toBe("按绑定的智能体执行");
    expect(fact("结果")).toBe("续写同一个分析对话");
    expect(fact("通知")).toBeNull();
  });

  it("words a quarterly task in English with month names and a plural address count", () => {
    renderIntl(
      <ScheduledJobCard job={{ ...MONTHLY, cron: "0 18 L 1,4,7,10 *", notify_email_count: 2, bound_form: undefined, bound_name: undefined }} />,
      { locale: "en-US" },
    );
    expect(fact("Schedule")).toBe("Quarterly (Jan/Apr/Jul/Oct) on the last day at 6:00 PM");
    expect(fact("Steps")).toBeNull();
    expect(fact("Email")).toBe("Emails 2 addresses after each run");
  });

  it("renders one card per job and nothing without jobs", () => {
    const { container } = renderIntl(<ScheduledJobCards jobs={[]} />);
    expect(container.textContent).toBe("");
    cleanup();
    renderIntl(<ScheduledJobCards jobs={[MONTHLY, { ...MONTHLY, job_id: "sj_2", name: "季度复盘" }]} />);
    expect(screen.getAllByTestId("scheduled-job-card")).toHaveLength(2);
  });
});
