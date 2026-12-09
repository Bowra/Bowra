import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { DiagnosticSessionContext } from "@/components/error-notice";
import { _resetAllTurnsForTesting, getTurnSnapshot } from "@/lib/turn-store";
import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "@/lib/turn-store-dispatch";
import { replayTurnEventRows } from "@/lib/turn-store-replay";
import { AgentTrace } from "./AgentTrace";
import { readableFailureFacts } from "./StepFailureDetail";
import { StepRecoveryProvider } from "./step-recovery";
import { stepsToStepViews } from "./step-view";
import { TurnRunningProvider } from "./turn-running";
import type { StepView } from "./types";

afterEach(() => {
  cleanup();
  _resetAllTurnsForTesting();
  _resetNarrativeCursorsForTesting();
  vi.restoreAllMocks();
});

const TURN = "t_failed_dispatch";
const OCCURRENCE = "20b91dd835a842319527e3f4768f3aca";

/** The 116 dogfood shape (`an observed task`): a refused dispatch whose diagnostic now names the argument. */
function rows({ code = "tool_arguments_invalid", safeDetail = "field=canvas_mode", outcome }: {
  code?: string;
  safeDetail?: string;
  outcome?: { issue_steps: number; recovered_steps: number; unresolved_steps: number };
} = {}) {
  const wire = [
    ["step_list_card_created", { plan: [] }],
    ["step_started", { step_id: "spawn_1", step_type: "subagent", tool_name: "subagent_spawn", header_zh: "Call", started_at: "2026-11-08T02:40:00Z", input_preview: "Recolor the chart" }],
    ["step_done", {
      step_id: "spawn_1", step_type: "subagent", tool_name: "subagent_spawn", state: "failure", duration_ms: 12, output_preview: "Failed: invalid input",
      error: {
        type: "invalid_args", code, message_zh: code, is_transient: false,
        diagnostics: { schema_version: 1, disclosure: "authenticated", diagnostic_code: "tool_failure", occurrence_id: OCCURRENCE, turn_id: TURN, safe_detail: safeDetail, retryable: false },
      },
    }],
    ["final_answer", { text: "The chart is green now." }],
    ["done", { status: "completed", ...(outcome ? { step_outcome: { schema_version: 1, answer_affected: false, ...outcome } } : {}) }],
  ] as const;
  return wire.map(([event_type, payload], index) => ({
    event_type, seq: index + 1, payload: { ...payload, card_id: TURN, turn_id: TURN, seq: index + 1 }, occurred_at: "",
  }));
}

function ingestLive(events: ReturnType<typeof rows>) {
  for (const event of events) dispatchToTurnStore(event.event_type, event.payload);
}

function renderTurn({ locale = "en-US" as const, running = false, sessionId = null }: {
  locale?: "en-US" | "zh-CN";
  running?: boolean;
  sessionId?: string | null;
} = {}) {
  const turn = getTurnSnapshot(TURN)!;
  return renderIntl(
    <DiagnosticSessionContext.Provider value={sessionId}>
      <TurnRunningProvider running={running}>
        <StepRecoveryProvider turnId={TURN}>
          <div className="bh-step-list">
            <AgentTrace steps={stepsToStepViews(turn.steps, turn.peerTerminalById)} peerNames={{}} peerProse={{}} />
          </div>
        </StepRecoveryProvider>
      </TurnRunningProvider>
    </DiagnosticSessionContext.Provider>,
    { locale },
  );
}

function failedRow(): HTMLButtonElement {
  return screen.getByRole("button", { name: /Recolor the chart/ });
}

describe("failed trace row disclosure", () => {
  it.each([
    ["tool_request_rejected", "reason=membership_settings_scope", "本轮只处理指定的设置表单。请在普通对话中发起成员或空间管理任务。"],
    ["tool_request_rejected", "reason=membership_cleanup_spaces_unresolved", "清理表格中的部分空间无法确定。请从团队设置复制准确的空间 ID，填入表格后重新预览。"],
    ["tool_arguments_invalid", "field=limit; argument_issue=out_of_range; received=101; maximum=100", "智能体实际发送：101。"],
    ["tool_arguments_invalid", 'field=mode; argument_issue=invalid_choice; received="snyc"; choices=auto, inspect, add, sync', "可选值：auto, inspect, add, sync。"],
  ])("keeps the localized reason and published rejected input on replay (%s)", (code, safeDetail, expected) => {
    const events = rows({ code, safeDetail });
    replayTurnEventRows(TURN, events);
    renderTurn({ locale: "zh-CN" });
    fireEvent.click(failedRow());
    const detail = screen.getByTestId("step-failure-detail");
    expect(detail).toHaveTextContent(expected);
    if (safeDetail.startsWith("field=limit")) {
      expect(detail).toHaveTextContent("该值超出允许范围。");
      expect(detail).toHaveTextContent("limit");
      expect(detail).toHaveTextContent("最大值：100。");
    }
  });

  it("opens a failed dispatch as a native disclosure with its reason, argument and reference", () => {
    ingestLive(rows({ outcome: { issue_steps: 1, recovered_steps: 0, unresolved_steps: 1 } }));
    renderTurn();
    const row = failedRow();
    expect(row.tagName).toBe("BUTTON");
    expect(row).toHaveAttribute("type", "button");
    expect(row).toBeEnabled();
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("step-failure-detail")).toBeNull();

    row.focus();
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(row).toHaveFocus();
    const detail = screen.getByTestId("step-failure-detail");
    expect(detail.closest(".stp-detail")).toHaveAttribute("id", row.getAttribute("aria-controls")!);
    expect(detail.querySelector(".stp-fail__why")?.textContent).toBe(
      "The step's inputs were rejected. Input: canvas_mode. If anything is missing, ask a follow-up.",
    );
    expect(detail.querySelector(".stp-fail__ref")?.textContent).toContain(`Error reference ${OCCURRENCE}`);
    expect(screen.getByRole("button", { name: "Copy diagnostic information" })).toBeTruthy();
    // No codes, Tool names, Turn identity, raw preview or JSON.
    for (const internal of ["tool_arguments_invalid", "tool_failure", "invalid_args", "subagent_spawn", TURN, "Failed: invalid input", "field=", "{"]) {
      expect(detail.textContent).not.toContain(internal);
    }
    expect(screen.queryByText("View technical details")).toBeNull();

    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("step-failure-detail")).toBeNull();
  });

  it("copies the diagnostic information for the reference with the conversation's Session", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    ingestLive(rows());
    renderTurn({ sessionId: "s_94da2cd9c096" });
    fireEvent.click(failedRow());
    fireEvent.click(within(screen.getByTestId("step-failure-detail")).getByRole("button", { name: "Copy diagnostic information" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    expect(writeText.mock.calls[0][0]).toContain(OCCURRENCE);
    expect(writeText.mock.calls[0][0]).toContain("session_id: s_94da2cd9c096");
    expect(await screen.findByText("Diagnostic information copied")).toBeInTheDocument();
  });

  it("says no action is needed only after the persisted receipt records every failed step as recovered", () => {
    ingestLive(rows({ outcome: { issue_steps: 1, recovered_steps: 1, unresolved_steps: 0 } }));
    renderTurn();
    fireEvent.click(failedRow());
    expect(screen.getByTestId("step-failure-detail").querySelector(".stp-fail__action")?.textContent).toBe(
      " A retry succeeded; no action needed.",
    );
    cleanup();
    // While the Turn runs, the agent may still handle the failure: no user action yet.
    renderTurn({ running: true });
    fireEvent.click(failedRow());
    expect(screen.getByTestId("step-failure-detail").querySelector(".stp-fail__action")).toBeNull();
  });

  it("keeps the effect check for an unconfirmed outcome even after a later success", () => {
    ingestLive(rows({ code: "tool_execution_unknown", safeDetail: "", outcome: { issue_steps: 1, recovered_steps: 1, unresolved_steps: 0 } }));
    renderTurn();
    fireEvent.click(failedRow());
    expect(screen.getByTestId("step-failure-detail").querySelector(".stp-fail__why")?.textContent).toBe(
      "The step's result is unconfirmed. Check whether it took effect before repeating it.",
    );
  });

  it("uses the interface language without a space between Chinese sentences", () => {
    ingestLive(rows());
    renderTurn({ locale: "zh-CN" });
    fireEvent.click(failedRow());
    const detail = screen.getByTestId("step-failure-detail");
    expect(detail.querySelector(".stp-fail__why")?.textContent).toBe("这一步的参数不符合要求。参数：canvas_mode。如有缺漏，可以追问重试。");
    expect(detail.querySelector(".stp-fail__ref")?.textContent).toContain(`错误编号 ${OCCURRENCE}`);
  });

  it("shows the same detail after persisted replay as after live ingestion", () => {
    const events = rows({ outcome: { issue_steps: 1, recovered_steps: 1, unresolved_steps: 0 } });
    ingestLive(events);
    renderTurn();
    fireEvent.click(failedRow());
    const live = screen.getByTestId("step-failure-detail").outerHTML;
    const liveRow = failedRow().textContent;
    cleanup();
    _resetAllTurnsForTesting();
    _resetNarrativeCursorsForTesting();

    replayTurnEventRows(TURN, events);
    renderTurn();
    expect(failedRow()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(failedRow());
    expect(failedRow().textContent).toBe(liveRow);
    expect(screen.getByTestId("step-failure-detail").outerHTML).toBe(live);
    expect(live).toContain("A retry succeeded");
  });

  it("keeps rows without error information non-interactive", () => {
    const base = { parentStepId: null, concurrencyGroupId: null, stepType: "tool_run" as const, headerZh: "", toolName: "bi_query" as const };
    const steps: StepView[] = [
      { ...base, stepId: "done", state: "done", label: "Plain query" },
      { ...base, stepId: "bare", state: "failed", label: "Bare failure", error: null },
      { ...base, stepId: "failed", state: "failed", label: "Explained failure", error: { kind: "permanent", message: "", code: "tool_execution_timeout" } },
    ];
    renderIntl(<AgentTrace steps={steps} peerNames={{}} peerProse={{}} />, { locale: "en-US" });
    for (const name of [/Plain query/, /Bare failure/]) {
      const row = screen.getByRole("button", { name });
      expect(row).toBeDisabled();
      expect(row).not.toHaveAttribute("aria-expanded");
    }
    const explained = screen.getByRole("button", { name: /Explained failure/ });
    fireEvent.click(explained);
    expect(screen.getByTestId("step-failure-detail").textContent).toBe(
      "The step timed out. Check whether it took effect before repeating it.",
    );
  });
});

describe("readableFailureFacts", () => {
  it("names known published facts, at most two, and never an internal identifier", () => {
    expect(readableFailureFacts("field=sec_45a118c5ec32; phase=chat; failure_class=configuration; exit_code=1")).toEqual([
      { key: "exit_code", value: "1" },
    ]);
    // At most the argument and the most specific cause of a code failure.
    expect(readableFailureFacts("exit_code=1; exception=KeyError; missing_key=bm; field=columns")).toEqual([
      { key: "field", value: "columns" },
      { key: "missing_key", value: "bm" },
    ]);
    expect(readableFailureFacts("exception=ValueError; exit_code=1")).toEqual([{ key: "exception", value: "ValueError" }]);
    expect(readableFailureFacts(undefined)).toEqual([]);
    expect(readableFailureFacts("field=")).toEqual([]);
  });

  it("names a file that was not saved when there is no argument", () => {
    expect(readableFailureFacts("file=r3.pptx")).toEqual([{ key: "file", value: "r3.pptx" }]);
    expect(readableFailureFacts("file=报告.pptx; exit_code=0")).toEqual([
      { key: "file", value: "报告.pptx" },
      { key: "exit_code", value: "0" },
    ]);
    expect(readableFailureFacts("field=columns; file=r3.pptx")).toEqual([{ key: "field", value: "columns" }]);
  });
});
