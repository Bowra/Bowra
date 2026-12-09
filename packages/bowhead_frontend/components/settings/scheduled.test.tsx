import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, expectConfirmGate, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import { ApiError } from "@/lib/api-client";
import deMessages from "@/messages/de-DE.json";
import enMessages from "@/messages/en-US.json";
import zhMessages from "@/messages/zh-CN.json";

const fetchScheduledJobsMock = vi.fn();
const createScheduledJobMock = vi.fn();
const patchScheduledJobMock = vi.fn();
const deleteScheduledJobMock = vi.fn();
const fetchScheduledJobRunsMock = vi.fn();
const runScheduledJobNowMock = vi.fn();
const fetchBindableWorkflowsMock = vi.fn();
const readSpacesMock = vi.fn();

vi.mock("@/lib/api", () => ({
  fetchScheduledJobs: (...args: unknown[]) =>
    fetchScheduledJobsMock(...args),
  createScheduledJob: (...args: unknown[]) =>
    createScheduledJobMock(...args),
  patchScheduledJob: (...args: unknown[]) =>
    patchScheduledJobMock(...args),
  deleteScheduledJob: (...args: unknown[]) =>
    deleteScheduledJobMock(...args),
  fetchScheduledJobRuns: (...args: unknown[]) =>
    fetchScheduledJobRunsMock(...args),
  runScheduledJobNow: (...args: unknown[]) =>
    runScheduledJobNowMock(...args),
  fetchBindableWorkflows: (...args: unknown[]) =>
    fetchBindableWorkflowsMock(...args),
}));

const authSession = vi.hoisted(() => ({ value: null as null | { me: { capabilities: { routine_notify?: boolean } } } }));
vi.mock("@/lib/auth/auth-session-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/auth-session-context")>()),
  useOptionalAuthSession: () => authSession.value,
}));

vi.mock("@/lib/use-space", () => ({
  readSpaces: (...args: unknown[]) => readSpacesMock(...args),
}));

// The bound Skill's name is an AppLink (PRD FR21); these tests render without the Next app router.
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { createTranslator } from "next-intl";

import {
  SCHEDULED_ERROR_MESSAGE_KEYS,
  SettingsScheduled,
} from "./scheduled";
import { cronToHuman, scheduleZoneLabel } from "@/lib/schedule-cadence";
import { resetViewerTimeZoneForTests } from "@/lib/time-zone";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { SettingsHeaderHost } from "./settings-shell";

/** The page as its route draws it: the route's head carries the page's count and New action. */
function HeadedScheduled() {
  return (
    <SettingsHeaderHost header={<SettingsPageHeader title="Scheduled" />}>
      <SettingsScheduled />
    </SettingsHeaderHost>
  );
}

const JOB = {
  id: "job_1",
  user_id: "user_1",
  workspace_id: "ws_1",
  name: "Daily review",
  cron: "0 9 * * *",
  tz: "Asia/Shanghai",
  query: "Summarize revenue",
  session_strategy: "fresh" as const,
  notify_channels: {},
  status: "active" as const,
  failure_count: 1,
  next_run_at: "2026-07-31T01:00:00+00:00",
  last_run_at: "2026-07-30T01:00:00+00:00",
  created_at: "2026-07-29T01:00:00+00:00",
  updated_at: "2026-07-30T01:00:00+00:00",
};

beforeEach(() => {
  // Binding defaults to absent backend endpoint/flag off = empty list, keeping existing case DOM unchanged.
  fetchBindableWorkflowsMock.mockResolvedValue({ items: [] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  authSession.value = null;
  window.history.replaceState({}, "", "/");
});

describe("SettingsScheduled progressive error disclosure", () => {
  it("shows the account-wide quota and enables creation after pausing an active task", async () => {
    readSpacesMock.mockResolvedValue({ items: [] });
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB], active_count: 20, max_active: 20 });
    patchScheduledJobMock.mockResolvedValue({ ...JOB, status: "paused" });
    renderIntl(<HeadedScheduled />);
    expect(await screen.findByText("当前账号已启用 20 / 20 个定时任务。暂停一个已启用的任务即可腾出名额。")).toBeTruthy();
    const create = screen.getByRole<HTMLButtonElement>("button", { name: "新建定时任务" });
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "定位已启用任务" }));
    const task = screen.getByRole("group", { name: JOB.name });
    expect(document.activeElement).toBe(task);
    fireEvent.click(screen.getAllByRole("switch")[0]);
    await waitFor(() => expect(create.disabled).toBe(false));
    expect(patchScheduledJobMock).toHaveBeenCalledWith(JOB.id, { status: "paused" });
  });

  it("maps every scheduled backend code to both locale catalogs", () => {
    const backendCodes = [
      "authz_lookup_failed",
      "authz_unavailable",
      "clock_tamper",
      "feature_unlicensed",
      "needs_license",
      "orchestrator_not_ready",
      "over_grace",
      "scheduled_anchor_session_deleted",
      "scheduled_datarc_context_failed",
      "scheduled_invalid_cron",
      "scheduled_job_create_failed",
      "scheduled_job_delete_failed",
      "scheduled_job_limit_reached",
      "scheduled_job_load_failed",
      "scheduled_job_not_found",
      "scheduled_job_run_active",
      "scheduled_job_update_failed",
      "scheduled_owner_lost_datarc_access",
      "scheduled_public_entry_mismatch",
      "scheduled_run_conflict",
      "scheduled_run_dispatch_failed",
      "scheduled_run_interrupted",
      "scheduled_runs_load_failed",
      "scheduled_store_unavailable",
      "scheduled_turn_cancelled",
      "scheduled_turn_failed",
      "scheduled_turn_requires_approval",
      "scheduled_turn_requires_input",
      "scheduled_input_timeout",
      "scheduled_input_superseded",
      "scheduled_recipe_lost",
      "scheduled_recipe_changed",
      "scheduled_recipe_rejected",
      "scheduled_team_model_unconfigured",
      "seat_exceeded",
      "suspended",
      "tamper",
      "team_pool_exhausted",
      "user_credit_exhausted",
      "user_not_active",
      "workspace_archived",
      "workspace_required",
      "workspace_role_unknown",
      "workspace_unavailable",
      "ws_access_denied",
    ] as const;
    const zhErrors = zhMessages.settings.scheduled.errors;
    const enErrors = enMessages.settings.scheduled.errors;

    for (const code of backendCodes) {
      const key = SCHEDULED_ERROR_MESSAGE_KEYS[code];
      expect(key, code).toMatch(/^errors\./);
      const messageKey = key.slice("errors.".length) as keyof typeof zhErrors;
      expect(zhErrors[messageKey], `zh-CN ${code}`).toBeTruthy();
      expect(enErrors[messageKey], `en-US ${code}`).toBeTruthy();
    }
  });

  it("has a message in both locales for every mapped key", () => {
    // backendCodes above is a manually copied contract snapshot; a new backend code missing here would still pass.
    // This starts from **mapping itself**, preventing internal FE drift: any SCHEDULED_ERROR_MESSAGE_KEYS addition
    // must also add Chinese/English wording, or users see keys rather than messages.
    const zhErrors = zhMessages.settings.scheduled.errors as Record<string, string>;
    const enErrors = enMessages.settings.scheduled.errors as Record<string, string>;

    for (const [code, key] of Object.entries(SCHEDULED_ERROR_MESSAGE_KEYS)) {
      const messageKey = key.slice("errors.".length);
      expect(zhErrors[messageKey], `zh-CN missing copy for ${code}`).toBeTruthy();
      expect(enErrors[messageKey], `en-US missing copy for ${code}`).toBeTruthy();
    }
  });

  it("shows the German license message in the German interface, not the Chinese one", async () => {
    // Previous English/other binary branching used Chinese authorization-error catalog for German UI.
    fetchScheduledJobsMock.mockRejectedValue(
      new ApiError(403, "seat limit", { code: "seat_exceeded" }),
    );
    readSpacesMock.mockResolvedValue({ items: [] });

    renderIntl(<HeadedScheduled />, { locale: "de-DE" });

    expect(
      await screen.findByText(deMessages.entitlement_error.codes.seat_exceeded),
    ).toBeTruthy();
    expect(screen.queryByText(zhMessages.entitlement_error.codes.seat_exceeded)).toBeNull();
  });

  it("localizes a typed load error and never renders raw exception text", async () => {
    const requestId = "0123456789abcdef0123456789abcdef";
    const raw =
      "postgresql://internal.example password=upstream-secret";
    fetchScheduledJobsMock.mockRejectedValue(
      new ApiError(503, raw, {
        code: "scheduled_job_load_failed",
        requestId,
        diagnostics: {
          schemaVersion: 1,
          disclosure: "authenticated",
          status: 503,
          code: "scheduled_job_load_failed",
          diagnosticCode: "scheduled_failure",
          requestId,
          safeDetail: "phase=load; failure_class=storage",
          retryable: true,
        },
      }),
    );
    readSpacesMock.mockResolvedValue({ items: [] });

    renderIntl(<HeadedScheduled />);

    expect(
      await screen.findByText(
        "暂时无法加载定时任务，请刷新页面后重试。",
      ),
    ).toBeTruthy();
    expect(screen.getByText("查看技术详情")).toBeTruthy();
    expect(screen.getByText(requestId)).toBeTruthy();
    expect(document.body.textContent).not.toContain(raw);
  });

  it("normalizes a legacy persisted run error before progressive disclosure", async () => {
    const raw = "RuntimeError: token=legacy-secret";
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB] });
    fetchScheduledJobRunsMock.mockResolvedValue({
      items: [
        {
          id: "run_legacy",
          job_id: JOB.id,
          started_at: "2026-07-30T01:00:00+00:00",
          finished_at: "2026-07-30T01:00:01+00:00",
          status: "failed",
          error: raw,
        },
      ],
    });
    readSpacesMock.mockResolvedValue({ items: [] });

    renderIntl(<HeadedScheduled />);
    expect((await screen.findAllByText("Daily review")).length).toBe(2);
    fireEvent.click(screen.getByTitle("运行历史"));

    expect(
      await screen.findByText(
        "本次运行未能完成，请展开技术详情并携错误码联系支持。",
      ),
    ).toBeTruthy();
    expect(screen.getByText("scheduled_turn_failed")).toBeTruthy();
    expect(screen.getByText("run_legacy")).toBeTruthy();
    expect(screen.queryByText("浏览器观测时间")).toBeNull();
    expect(document.body.textContent).not.toContain(raw);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// scheduled-recipe-runs S1 · binding (PRD FR-3).
// ════════════════════════════════════════════════════════════════════════════

const WORKFLOWS = [
  {
    form: "personal_skill" as const,
    id_or_name: "weekly-report",
    display_name: "周报生成",
    description: "汇总本周经营数据",
    author: null,
    is_own: true,
  },
  {
    form: "team_skill" as const,
    id_or_name: "sk_month",
    display_name: "月度复盘",
    description: "团队共享的月度复盘流程",
    author: "组长",
    is_own: false,
  },
];

const SPACES = { items: [{ id: "ws_1", name: "商超零售", desc: "" }] };

const openNewDrawer = async () => {
  // Empty state/header both show “新建定时任务”; click first (header).
  fireEvent.click((await screen.findAllByText("新建定时任务"))[0]);
};

const fillRequiredFields = () => {
  fireEvent.change(screen.getByPlaceholderText("例如：每日 GMV 复盘"), {
    target: { value: "每周复盘" },
  });
  fireEvent.change(
    screen.getByPlaceholderText("用自然语言描述要跑的分析…"),
    { target: { value: "汇总上周经营情况" } },
  );
};

const workflowSelect = () =>
  document.querySelector<HTMLSelectElement>("select[data-testid='bound-workflow']");

describe("绑定面文案守卫", () => {
  it("绑定/失效态的新键在中英两份词表都有文案", () => {
    // Same purpose as bilingual mapping-key coverage: missing vocabulary makes users see keys instead of messages.
    const keys = [
      "field_workflow",
      "field_workflow_help",
      "workflow_none",
      "workflow_group_personal_skill",
      "workflow_group_team_skill",
      "workflow_group_team_subagent",
      "workflow_author",
      "workflow_clear",
      "workflow_unavailable",
      "rebind",
      "pause_reason_unknown",
    ];
    const zh = zhMessages.settings.scheduled as Record<string, unknown>;
    const en = enMessages.settings.scheduled as Record<string, unknown>;
    for (const key of keys) {
      expect(zh[key], `zh-CN ${key}`).toBeTruthy();
      expect(en[key], `en-US ${key}`).toBeTruthy();
    }
    // Solidification-card entry uses its own namespace (whole card uses create_workflow).
    expect(zhMessages.create_workflow.schedule_it).toBeTruthy();
    expect(enMessages.create_workflow.schedule_it).toBeTruthy();
  });
});

describe("SettingsScheduled 绑定固化流程选择器", () => {
  it("端点 404（flag 关/未部署）时整块不渲染，表单照常提交且不带 recipe_ref", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    fetchBindableWorkflowsMock.mockRejectedValue(
      new ApiError(404, "not found", { code: "not_found" }),
    );
    createScheduledJobMock.mockResolvedValue({ ...JOB, id: "job_new" });

    renderIntl(<HeadedScheduled />);
    await openNewDrawer();
    await waitFor(() => expect(fetchBindableWorkflowsMock).toHaveBeenCalled());

    expect(screen.queryByText("绑定技能或智能体")).toBeNull();
    expect(workflowSelect()).toBeNull();

    fillRequiredFields();
    fireEvent.click(screen.getByText("保存"));

    await waitFor(() => expect(createScheduledJobMock).toHaveBeenCalled());
    const payload = createScheduledJobMock.mock.calls[0][0];
    expect(payload.name).toBe("每周复盘");
    expect("recipe_ref" in payload).toBe(false);
  });

  it("列出可绑流程、标注他人作者，提交时带结构化 recipe_ref", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    fetchBindableWorkflowsMock.mockResolvedValue({ items: WORKFLOWS });
    createScheduledJobMock.mockResolvedValue({ ...JOB, id: "job_new" });

    renderIntl(<HeadedScheduled />);
    await openNewDrawer();

    const select = await waitFor(() => {
      const el = workflowSelect();
      expect(el).toBeTruthy();
      return el!;
    });
    // Unbound by default.
    expect(select.value).toBe("");

    fireEvent.change(select, { target: { value: "team_skill:sk_month" } });
    // One in option, one in selected-value display.
    expect((await screen.findAllByText("月度复盘")).length).toBe(2);
    expect(screen.getByText("作者：组长")).toBeTruthy();
    // The bound Skill links to its drawer in a new tab, so the unsaved form stays.
    const link = screen.getByTestId("bound-workflow-link");
    expect(link.getAttribute("href")).toBe("/skills/?skill=sk_month");
    expect(link.getAttribute("target")).toBe("_blank");

    fillRequiredFields();
    fireEvent.click(screen.getByText("保存"));

    await waitFor(() => expect(createScheduledJobMock).toHaveBeenCalled());
    expect(createScheduledJobMock.mock.calls[0][0].recipe_ref).toEqual({
      form: "team_skill",
      id_or_name: "sk_month",
    });
  });

  it("可清除绑定：新建时清掉即不带 recipe_ref", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    fetchBindableWorkflowsMock.mockResolvedValue({ items: WORKFLOWS });
    createScheduledJobMock.mockResolvedValue({ ...JOB, id: "job_new" });

    renderIntl(<HeadedScheduled />);
    await openNewDrawer();
    const select = await waitFor(() => {
      const el = workflowSelect();
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.change(select, { target: { value: "personal_skill:weekly-report" } });
    fireEvent.click(await screen.findByText("清除"));

    fillRequiredFields();
    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(createScheduledJobMock).toHaveBeenCalled());
    expect("recipe_ref" in createScheduledJobMock.mock.calls[0][0]).toBe(false);
  });

  it("?bind=form:id 自动开新建抽屉并预选该流程，随后清掉 query", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    fetchBindableWorkflowsMock.mockResolvedValue({ items: WORKFLOWS });
    window.history.replaceState(
      {},
      "",
      "/scheduled/?bind=team_skill%3Ask_month",
    );

    renderIntl(<HeadedScheduled />);

    const select = await waitFor(() => {
      const el = workflowSelect();
      expect(el).toBeTruthy();
      return el!;
    });
    expect(select.value).toBe("team_skill:sk_month");
    expect((await screen.findAllByText("月度复盘")).length).toBe(2);
    expect(window.location.search).toBe("");
  });

  it("列表行显示绑定的流程名（116 dogfood P2-1：此前行上完全看不出绑没绑）", async () => {
    fetchScheduledJobsMock.mockResolvedValue({
      items: [{
        ...JOB,
        recipe_ref: JSON.stringify({ form: "team_skill", id_or_name: "sk_month" }),
        bound_display_name: "月度复盘",
      }],
    });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);

    expect(await screen.findAllByText("月度复盘")).toBeTruthy();
  });

  it("他人作者的流程连作者一起标（US-6 借权可见性）", async () => {
    fetchScheduledJobsMock.mockResolvedValue({
      items: [{
        ...JOB,
        recipe_ref: JSON.stringify({ form: "team_skill", id_or_name: "sk_month" }),
        bound_display_name: "月度复盘",
        bound_author: "张三",
      }],
    });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);

    expect(await screen.findAllByText("· 张三")).toBeTruthy();
  });

  it("未绑定的行不出绑定标记", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB] });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);

    await screen.findAllByText("Daily review");
    expect(screen.queryByText("月度复盘")).toBeNull();
  });

  it("@manual 任务的启用态不说「运行中」（它什么都没在跑）", async () => {
    fetchScheduledJobsMock.mockResolvedValue({
      items: [{ ...JOB, cron: "@manual", next_run_at: null }],
    });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);

    expect(await screen.findAllByText("待手动运行")).toBeTruthy();
    expect(screen.queryByText("运行中")).toBeNull();
  });

  it("an enabled recurring task says 已启用: it is switched on, not running right now", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB] });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);

    expect(await screen.findAllByText("已启用")).toBeTruthy();
    expect(screen.queryByText("运行中")).toBeNull();
  });

  it("解绑：编辑已绑定任务、清除后 PATCH 送 {unbind:true}", async () => {
    const bound = {
      ...JOB,
      recipe_ref: JSON.stringify({ form: "team_skill", id_or_name: "sk_month" }),
    };
    fetchScheduledJobsMock.mockResolvedValue({ items: [bound] });
    readSpacesMock.mockResolvedValue(SPACES);
    fetchBindableWorkflowsMock.mockResolvedValue({ items: WORKFLOWS });
    patchScheduledJobMock.mockResolvedValue(bound);

    renderIntl(<HeadedScheduled />);
    await chooseRowAction("Daily review 的更多操作", "编辑");
    const select = await waitFor(() => {
      const el = workflowSelect();
      expect(el).toBeTruthy();
      return el!;
    });
    expect(select.value).toBe("team_skill:sk_month");

    fireEvent.click(screen.getByText("清除"));
    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(patchScheduledJobMock).toHaveBeenCalled());
    expect(patchScheduledJobMock.mock.calls[0][1].recipe_ref).toEqual({ unbind: true });
  });
});

describe("SettingsScheduled run deliveries", () => {
  it("shows what happened to each run's email and how to fix a failure", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB] });
    fetchScheduledJobRunsMock.mockResolvedValue({
      items: [
        {
          id: "run_1",
          job_id: JOB.id,
          started_at: "2026-07-30T01:00:00+00:00",
          finished_at: "2026-07-30T01:00:01+00:00",
          status: "success",
          deliveries: [
            { kind: "result", status: "sent", attempts: 1 },
            { kind: "alert", status: "skipped", outcome_code: "smtp_unconfigured", diagnostic_ref: "ndg_abc", attempts: 0 },
          ],
        },
      ],
    });
    readSpacesMock.mockResolvedValue({ items: [] });

    renderIntl(<HeadedScheduled />);
    expect((await screen.findAllByText("Daily review")).length).toBe(2);
    fireEvent.click(screen.getByTitle("运行历史"));

    expect(await screen.findByText("结果邮件：已发送")).toBeTruthy();
    const failed = screen.getByText(/提醒邮件：未发送/);
    expect(failed.textContent).toContain("团队尚未配置邮件服务");
    expect(failed.textContent).toContain("ndg_abc");
  });
});

describe("SettingsScheduled delivery mode", () => {
  const delivering = { ...JOB, notify_channels: { email: [], deliver_on_success: true } };

  it("offers only-when-flagged delivery and saves it", async () => {
    authSession.value = { me: { capabilities: { routine_notify: true } } };
    fetchScheduledJobsMock.mockResolvedValue({ items: [delivering] });
    readSpacesMock.mockResolvedValue(SPACES);
    patchScheduledJobMock.mockResolvedValue(delivering);

    renderIntl(<HeadedScheduled />);
    await chooseRowAction("Daily review 的更多操作", "编辑");
    fireEvent.click(await screen.findByText("仅在标记时"));
    fireEvent.click(screen.getByText("保存"));

    await waitFor(() => expect(patchScheduledJobMock).toHaveBeenCalled());
    expect(patchScheduledJobMock.mock.calls[0][1].notify_channels).toEqual({ email: [], deliver_on_success: true, deliver: "on_alert" });
  });

  it("without the switch shows no choice and keeps a saved mode", async () => {
    const flagged = { ...JOB, notify_channels: { email: [], deliver_on_success: true, deliver: "on_alert" as const } };
    fetchScheduledJobsMock.mockResolvedValue({ items: [flagged] });
    readSpacesMock.mockResolvedValue(SPACES);
    patchScheduledJobMock.mockResolvedValue(flagged);

    renderIntl(<HeadedScheduled />);
    await chooseRowAction("Daily review 的更多操作", "编辑");
    await screen.findByText("保存");
    expect(screen.queryByText("仅在标记时")).toBeNull();
    fireEvent.click(screen.getByText("保存"));

    await waitFor(() => expect(patchScheduledJobMock).toHaveBeenCalled());
    expect(patchScheduledJobMock.mock.calls[0][1].notify_channels.deliver).toBe("on_alert");
  });
});

describe("SettingsScheduled 失效态", () => {
  const pausedJob = (pause_reason: string) => ({
    ...JOB,
    id: `job_${pause_reason}`,
    status: "paused" as const,
    failure_count: 0,
    pause_reason,
  });

  it.each([
    ["scheduled_recipe_lost", zhMessages.settings.scheduled.errors.recipe_lost],
    ["scheduled_recipe_changed", zhMessages.settings.scheduled.errors.recipe_changed],
    ["scheduled_recipe_rejected", zhMessages.settings.scheduled.errors.recipe_rejected],
  ])("%s 渲染人话而非原始 code，并给「重新绑定」", async (code, copy) => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [pausedJob(code)] });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);
    expect(await screen.findByText(copy)).toBeTruthy();
    expect(document.body.textContent).not.toContain(code);
    expect(screen.getByText("重新绑定")).toBeTruthy();
  });

  it("非绑定类 pause_reason 也出人话、且不给「重新绑定」", async () => {
    // Backend writes bare code without scheduled_ prefix; fallback must still translate it.
    fetchScheduledJobsMock.mockResolvedValue({
      items: [pausedJob("team_model_unconfigured")],
    });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);
    expect(
      await screen.findByText(
        zhMessages.settings.scheduled.errors.team_model_unconfigured,
      ),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("team_model_unconfigured");
    expect(screen.queryByText("重新绑定")).toBeNull();
  });

  it("完全没见过的 pause_reason 落到兜底文案，绝不显示 code", async () => {
    fetchScheduledJobsMock.mockResolvedValue({
      items: [pausedJob("something_we_never_shipped")],
    });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);
    expect(
      await screen.findByText(zhMessages.settings.scheduled.pause_reason_unknown),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("something_we_never_shipped");
  });

  it("「重新绑定」打开该任务的编辑抽屉并聚焦选择器", async () => {
    fetchScheduledJobsMock.mockResolvedValue({
      items: [pausedJob("scheduled_recipe_changed")],
    });
    readSpacesMock.mockResolvedValue(SPACES);
    fetchBindableWorkflowsMock.mockResolvedValue({ items: WORKFLOWS });

    renderIntl(<HeadedScheduled />);
    fireEvent.click(await screen.findByText("重新绑定"));

    // One each in eyebrow and title.
    expect((await screen.findAllByText("编辑定时任务")).length).toBe(2);
    await waitFor(() => {
      const el = workflowSelect();
      expect(el).toBeTruthy();
      expect(document.activeElement).toBe(el);
    });
  });

  it("active 的任务即便库里留着旧 pause_reason 也不显示失效行", async () => {
    fetchScheduledJobsMock.mockResolvedValue({
      items: [{ ...JOB, pause_reason: "scheduled_recipe_lost" }],
    });
    readSpacesMock.mockResolvedValue(SPACES);

    renderIntl(<HeadedScheduled />);
    expect((await screen.findAllByText("Daily review")).length).toBe(2);
    expect(
      screen.queryByText(zhMessages.settings.scheduled.errors.recipe_lost),
    ).toBeNull();
  });
});

describe("SettingsScheduled 行尾「⋯」（外观段第四批）", () => {
  const setup = () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB] });
    readSpacesMock.mockResolvedValue(SPACES);
    runScheduledJobNowMock.mockResolvedValue({ run_id: "run_1", status: "running" });
    fetchScheduledJobRunsMock.mockResolvedValue({ items: [] });
    deleteScheduledJobMock.mockResolvedValue(undefined);
    renderIntl(<HeadedScheduled />);
  };

  it("orders the menu Run now, Edit, Delete; Edit opens the edit drawer", async () => {
    setup();
    const menu = await openRowMenu("Daily review 的更多操作");
    expect(menuItemNames(menu)).toEqual(["立即运行", "编辑", "删除…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "编辑" }));
    expect((await screen.findAllByText("编辑定时任务")).length).toBeGreaterThan(0);
    expect(deleteScheduledJobMock).not.toHaveBeenCalled();
    expect(runScheduledJobNowMock).not.toHaveBeenCalled();
  });

  it("offers Run now, Edit and Delete on the phone card; Edit opens the drawer without running", async () => {
    setup();
    const openMobileMenu = async () => {
      const mobileTrigger = (await screen.findAllByRole("button", { name: "Daily review 的更多操作", hidden: true }))
        .find((el) => el.closest(".r-row-mobile"));
      expect(mobileTrigger).toBeTruthy();
      fireEvent.click(mobileTrigger!);
      return screen.getByRole("menu", { name: "Daily review 的更多操作", hidden: true });
    };
    expect(menuItemNames(await openMobileMenu())).toEqual(["立即运行", "编辑", "删除…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "编辑" }));
    expect((await screen.findAllByText("编辑定时任务")).length).toBeGreaterThan(0);
    expect(runScheduledJobNowMock).not.toHaveBeenCalled();
  });

  it("deletes from the phone card only after the confirmation", async () => {
    setup();
    const mobileTrigger = (await screen.findAllByRole("button", { name: "Daily review 的更多操作", hidden: true }))
      .find((el) => el.closest(".r-row-mobile"));
    fireEvent.click(mobileTrigger!);
    fireEvent.click(screen.getByRole("menuitem", { name: "删除…", hidden: true }));
    await expectConfirmGate({
      action: deleteScheduledJobMock,
      dialogName: "删除这个定时任务？",
      confirmName: "删除",
      reopen: () => {
        const trigger = screen.getAllByRole("button", { name: "Daily review 的更多操作", hidden: true })
          .find((el) => el.closest(".r-row-mobile"));
        fireEvent.click(trigger!);
        fireEvent.click(screen.getByRole("menuitem", { name: "删除…", hidden: true }));
      },
    });
    await waitFor(() => expect(deleteScheduledJobMock).toHaveBeenCalledWith("job_1"));
  });

  it("only runs the job from Run now on the phone card", async () => {
    setup();
    const mobileTrigger = (await screen.findAllByRole("button", { name: "Daily review 的更多操作", hidden: true }))
      .find((el) => el.closest(".r-row-mobile"));
    fireEvent.click(mobileTrigger!);
    fireEvent.click(screen.getByRole("menuitem", { name: "立即运行" }));
    await waitFor(() => expect(runScheduledJobNowMock).toHaveBeenCalledWith("job_1"));
    expect(deleteScheduledJobMock).not.toHaveBeenCalled();
  });

  it("only runs the job from Run now", async () => {
    setup();
    await chooseRowAction("Daily review 的更多操作", "立即运行", { danger: false });
    await waitFor(() => expect(runScheduledJobNowMock).toHaveBeenCalledWith("job_1"));
    expect(deleteScheduledJobMock).not.toHaveBeenCalled();
  });

  it("marks Delete as danger and confirms first; cancel keeps the job", async () => {
    setup();
    await chooseRowAction("Daily review 的更多操作", "删除…", { danger: true });
    await expectConfirmGate({
      action: deleteScheduledJobMock,
      dialogName: "删除这个定时任务？",
      confirmName: "删除",
      reopen: () => chooseRowAction("Daily review 的更多操作", "删除…"),
    });
    await waitFor(() => expect(deleteScheduledJobMock).toHaveBeenCalledWith("job_1"));
  });
});

describe("SettingsScheduled default time zone", () => {
  const stubBrowserZone = (zone: string | undefined) => {
    resetViewerTimeZoneForTests();
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: zone } as Intl.ResolvedDateTimeFormatOptions;
    });
  };

  afterEach(() => {
    vi.restoreAllMocks();
    resetViewerTimeZoneForTests();
  });

  const createWithDefaultZone = async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    createScheduledJobMock.mockResolvedValue({ ...JOB, id: "job_new" });
    renderIntl(<HeadedScheduled />);
    await openNewDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(createScheduledJobMock).toHaveBeenCalled());
    return createScheduledJobMock.mock.calls[0][0].tz as string;
  };

  it("creates a new job in the viewer's browser zone", async () => {
    stubBrowserZone("Europe/Berlin");
    expect(await createWithDefaultZone()).toBe("Europe/Berlin");
  });

  it("falls back to UTC when the browser reports no zone", async () => {
    stubBrowserZone(undefined);
    expect(await createWithDefaultZone()).toBe("UTC");
  });
});

describe("cronToHuman", () => {
  it.each([
    { locale: "zh-CN", messages: zhMessages, cron: "0 9 1 * *", expected: "每月 1 日 09:00" },
    { locale: "zh-CN", messages: zhMessages, cron: "0 9 L * *", expected: "每月最后一天 09:00" },
    { locale: "zh-CN", messages: zhMessages, cron: "0 9 1 1,4,7,10 *", expected: "每季度（1/4/7/10 月）1 日 09:00" },
    { locale: "zh-CN", messages: zhMessages, cron: "0 18 L 3,6,9,12 *", expected: "每季度（3/6/9/12 月）最后一天 18:00" },
    { locale: "zh-CN", messages: zhMessages, cron: "0 9 5 1 *", expected: "每年 1 月 5 日 09:00" },
    { locale: "en-US", messages: enMessages, cron: "0 9 15 * *", expected: "Monthly on day 15 at 9:00 AM" },
    { locale: "en-US", messages: enMessages, cron: "0 9 L 12 *", expected: "Yearly on the last day of December at 9:00 AM" },
    { locale: "de-DE", messages: deMessages, cron: "0 9 1 * *", expected: "Monatlich am 1. um 09:00" },
    // Forms the presets do not offer keep their cron instead of being guessed.
    { locale: "zh-CN", messages: zhMessages, cron: "0 9 15 3,9 *", expected: "自定义 0 9 15 3,9 *" },
    { locale: "zh-CN", messages: zhMessages, cron: "0 9 1 * 1", expected: "自定义 0 9 1 * 1" },
    { locale: "en-US", messages: enMessages, cron: "0 15 * * 1", expected: "Every Mon at 3:00 PM" },
    { locale: "en-US", messages: enMessages, cron: "5 9 * * 1-5", expected: "Weekdays at 9:05 AM" },
    { locale: "zh-CN", messages: zhMessages, cron: "0 15 * * 1", expected: "每周一 15:00" },
    { locale: "de-DE", messages: deMessages, cron: "5 9 * * *", expected: "Täglich um 09:05" },
  ])("reads $cron in the $locale clock as $expected", ({ locale, messages, cron, expected }) => {
    const t = createTranslator({ locale, messages, namespace: "settings.scheduled" }) as unknown as Parameters<
      typeof cronToHuman
    >[1];
    // The cron hour is the schedule's wall clock: no viewer time-zone shift, only the locale's clock convention.
    expect(cronToHuman(cron, t, locale)).toBe(expected);
  });
});

describe("SettingsScheduled monthly, quarterly and yearly presets", () => {
  const timeSelect = () => screen.getByLabelText("时刻") as HTMLSelectElement;

  it("saves a quarterly task on the last day of the quarter's third month", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    createScheduledJobMock.mockResolvedValue({ ...JOB, id: "job_new" });
    renderIntl(<HeadedScheduled />);
    await openNewDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "每季度" }));
    fireEvent.click(screen.getByRole("button", { name: "第 3 个月" }));
    expect(screen.getByText("即 3、6、9、12 月")).toBeTruthy();
    fireEvent.change(screen.getByTestId("schedule-month-day"), { target: { value: "L" } });
    fireEvent.change(timeSelect(), { target: { value: "18:00" } });
    expect(screen.getByText("每季度（3/6/9/12 月）最后一天 18:00")).toBeTruthy();
    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(createScheduledJobMock).toHaveBeenCalled());
    expect(createScheduledJobMock.mock.calls[0][0].cron).toBe("0 18 L 3,6,9,12 *");
  });

  it("saves monthly and yearly choices as their crons", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    createScheduledJobMock.mockResolvedValue({ ...JOB, id: "job_new" });
    renderIntl(<HeadedScheduled />);
    await openNewDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "每月" }));
    fireEvent.change(screen.getByTestId("schedule-month-day"), { target: { value: "15" } });
    expect(screen.getByText("每月 15 日 09:00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "每年" }));
    fireEvent.change(screen.getByTestId("schedule-year-month"), { target: { value: "3" } });
    expect(screen.getByText("每年 3 月 15 日 09:00")).toBeTruthy();
    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(createScheduledJobMock).toHaveBeenCalled());
    expect(createScheduledJobMock.mock.calls[0][0].cron).toBe("0 9 15 3 *");
  });

  it("opens a saved quarterly task on its preset, and a day-31 task in custom cron as written", async () => {
    const viewer = Intl.DateTimeFormat().resolvedOptions().timeZone;
    fetchScheduledJobsMock.mockResolvedValue({
      items: [
        { ...JOB, id: "job_q", name: "季度复盘", cron: "0 9 1 2,5,8,11 *", tz: viewer },
        { ...JOB, id: "job_31", name: "月末对账", cron: "0 9 31 * *", tz: viewer },
      ],
    });
    readSpacesMock.mockResolvedValue(SPACES);
    renderIntl(<HeadedScheduled />);
    expect((await screen.findAllByText("每季度（2/5/8/11 月）1 日 09:00")).length).toBeGreaterThan(0);
    await chooseRowAction("季度复盘 的更多操作", "编辑");
    expect((await screen.findByRole("button", { name: "第 2 个月" })).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByTestId("schedule-month-day") as HTMLSelectElement).value).toBe("1");
    cleanup();
    renderIntl(<HeadedScheduled />);
    await chooseRowAction("月末对账 的更多操作", "编辑");
    expect(((await screen.findByPlaceholderText("0 9 * * *")) as HTMLInputElement).value).toBe("0 9 31 * *");
    expect(screen.queryByTestId("schedule-month-day")).toBeNull();
  });
});

describe("SettingsScheduled list wording", () => {
  it("counts enabled tasks against the limit in words", async () => {
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB], max_active: 20, active_count: 4 });
    readSpacesMock.mockResolvedValue(SPACES);
    renderIntl(<HeadedScheduled />);
    expect(await screen.findByText("已启用 4 个，上限 20 个")).toBeTruthy();
  });

  it("names the task's zone when it is not the viewer's, and marks the relative next run as the viewer's time", async () => {
    const viewer = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const other = viewer === "Asia/Tokyo" ? "Europe/Paris" : "Asia/Tokyo";
    fetchScheduledJobsMock.mockResolvedValue({
      items: [{ ...JOB, cron: "0 9 1 * *", tz: other, next_run_at: "2099-01-01T00:00:00+00:00" }],
    });
    readSpacesMock.mockResolvedValue(SPACES);
    renderIntl(<HeadedScheduled />);
    const label = scheduleZoneLabel(other, viewer, "zh-CN");
    // The zone and its brackets are one block, so a narrow row breaks before the brackets, not inside the name.
    const [block] = await screen.findAllByText(`（${label}）`, { selector: ".schedule-zone-label" });
    expect(block.parentElement?.textContent).toBe(`每月 1 日 09:00（${label}）`);
    expect(document.body.textContent).toContain("· 你的时间");
  });
});

describe("SettingsScheduled ?job= link from the chat card", () => {
  afterEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("opens the linked task's history, focuses its row and drops the parameter", async () => {
    window.history.replaceState({}, "", "/scheduled/?job=job_2");
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB, { ...JOB, id: "job_2", name: "月度经营复盘", cron: "0 9 1 * *" }] });
    fetchScheduledJobRunsMock.mockResolvedValue({ items: [] });
    readSpacesMock.mockResolvedValue(SPACES);
    const scrolls: { id: string; block: ScrollLogicalPosition | undefined; history: boolean }[] = [];
    const scrollSpy = vi.fn(function (this: Element, options?: ScrollIntoViewOptions | boolean) {
      const block = typeof options === "object" ? options.block : undefined;
      scrolls.push({ id: this.id, block, history: (this.textContent ?? "").includes("还没有运行记录") });
    });
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;
    try {
      renderIntl(<HeadedScheduled />);
      await waitFor(() => expect(document.activeElement?.id).toBe("scheduled-row-job_2"));
      expect(fetchScheduledJobRunsMock).toHaveBeenCalledWith("job_2", 10);
      expect(fetchScheduledJobRunsMock).not.toHaveBeenCalledWith("job_1", 10);
      expect(window.location.search).toBe("");
      expect(screen.queryByText(/找不到这个定时任务/)).toBeNull();
      // A second scroll after the runs render keeps the opened history in view, not only the row's head.
      await waitFor(() => expect(scrolls.at(-1)).toEqual({ id: "scheduled-row-job_2", block: "nearest", history: true }));
      expect(scrolls[0]).toMatchObject({ id: "scheduled-row-job_2", block: "center" });
    } finally {
      Element.prototype.scrollIntoView = originalScroll;
    }
  });

  it("says the task can't be found when it is not in the list, until the note is dismissed", async () => {
    window.history.replaceState({}, "", "/scheduled/?job=job_gone");
    fetchScheduledJobsMock.mockResolvedValue({ items: [JOB] });
    readSpacesMock.mockResolvedValue(SPACES);
    renderIntl(<HeadedScheduled />);
    expect(await screen.findByText(/找不到这个定时任务/)).toBeTruthy();
    expect(fetchScheduledJobRunsMock).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(screen.queryByText(/找不到这个定时任务/)).toBeNull();
  });
});
