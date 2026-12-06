import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRunLimits } from "@/lib/agent-run-limits-api";

const t = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}:${JSON.stringify(values)}` : key;
vi.mock("next-intl", () => ({ useTranslations: () => t }));

const getAgentRunLimitsMock = vi.fn();
vi.mock("@/lib/agent-run-limits-api", () => ({
  getAgentRunLimits: (...args: unknown[]) => getAgentRunLimitsMock(...args),
  saveAgentRunLimits: vi.fn(),
  resetAgentRunLimits: vi.fn(),
}));
vi.mock("@/components/settings/execution-limits", () => ({ ExecutionLimitsSettings: () => <div>Sandbox and HTML limits</div> }));

import { RunLimitsSettings } from "./run-limits-settings";

const limits: AgentRunLimits = {
  turnTimeLimitS: 1800,
  stepLimit: null,
  toolCallLimit: 300,
  wrapUpReserveS: 300,
  isDefault: true,
  version: "default",
  defaults: { turnTimeLimitS: 1800, stepLimit: null, toolCallLimit: 300 },
  ranges: { turnTimeLimitS: { min: 600, max: 36000 }, stepLimit: { min: 1, max: 10000 }, toolCallLimit: { min: 1, max: 10000 } },
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RunLimitsSettings (Team settings › Run limits)", () => {
  it("shows both forms on one page, each with its own inline save", async () => {
    getAgentRunLimitsMock.mockResolvedValueOnce(limits);
    render(<RunLimitsSettings />);
    expect(screen.getByText("Sandbox and HTML limits")).toBeTruthy();
    await screen.findByText("turn_time_title");
    fireEvent.change(screen.getByLabelText("turn_time_title"), { target: { value: "60" } });
    // The run limits form keeps its save bar inside the page rather than in the shell's shared slot.
    expect(screen.getByRole("button", { name: /save/i }).closest(".runtime-limits-settings")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(getAgentRunLimitsMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the execution limits while the run limits load", async () => {
    let resolve: ((value: AgentRunLimits) => void) | undefined;
    getAgentRunLimitsMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    render(<RunLimitsSettings />);
    expect(screen.getByRole("status", { name: "loading" })).toBeTruthy();
    expect(screen.getByText("Sandbox and HTML limits")).toBeTruthy();
    await act(async () => { resolve?.(limits); });
    expect(await screen.findByText("turn_time_title")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "loading" })).toBeNull();
  });

  it("keeps sandbox and HTML settings when the deployment does not serve run limits", async () => {
    getAgentRunLimitsMock.mockResolvedValueOnce(null);
    render(<RunLimitsSettings />);
    await act(async () => {});
    expect(screen.getByText("Sandbox and HTML limits")).toBeTruthy();
    expect(screen.queryByText("turn_time_title")).toBeNull();
    expect(screen.queryByText("load_failed")).toBeNull();
  });

  it("says the run limits failed to load and keeps the other form", async () => {
    getAgentRunLimitsMock.mockRejectedValueOnce(new Error("boom"));
    render(<RunLimitsSettings />);
    expect(await screen.findByText("load_failed")).toBeTruthy();
    expect(screen.getByText("Sandbox and HTML limits")).toBeTruthy();
  });
});
