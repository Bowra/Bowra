/**
 * A step output that cleanup removed (sandbox process files §4.3): the trace keeps a record of it, but the chip opens
 * and downloads nothing and says why; outputs still stored keep opening as before.
 */
import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { AgentTrace } from "./AgentTrace";
import { CleanedFilesProvider } from "./cleaned-files";

const mocks = vi.hoisted(() => ({ focus: vi.fn() }));
vi.mock("@/lib/canvas-workspace-focus", () => ({ requestCanvasDataFocus: mocks.focus }));

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: true,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  mocks.focus.mockReset();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

function renderTrace() {
  renderIntl(
    <CleanedFilesProvider
      files={{
        art_old: { filename: "page.html", resultArtifactId: "art_new", resultFilename: "page.html" },
        art_out: { filename: "sandbox-stdout.txt" },
      }}
    >
      <AgentTrace
        steps={[
          {
            stepId: "step_python",
            parentStepId: null,
            concurrencyGroupId: null,
            stepType: "tool_run",
            toolName: "python_sandbox",
            headerZh: "运行代码",
            state: "done",
            detail: { kind: "stdout", text: "ok" },
            outputArtifacts: [
              { artifactId: "art_old", filename: "page.html" },
              { artifactId: "art_out", filename: "sandbox-stdout.txt", dataRole: "stdout" },
              { artifactId: "art_new", filename: "page.html" },
            ],
          },
        ]}
        peerNames={{}}
        peerProse={{}}
      />
    </CleanedFilesProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /运行代码/ }));
}

describe("AgentTrace cleaned outputs", () => {
  it("shows a cleaned process file as an inert chip naming its final file", async () => {
    renderTrace();
    const hint = "过程文件，已在任务结束 24 小时后清理。最终文件：page.html";
    const chip = screen.getByLabelText(`page.html · ${hint}`);
    expect(chip).toHaveAttribute("aria-disabled", "true");
    expect(chip).toHaveClass("stp-output-artifact");
    expect(chip).toHaveTextContent("page.html");
    expect(chip).toHaveTextContent("已清理");
    expect(chip.tagName).toBe("SPAN");
    fireEvent.click(chip);
    expect(mocks.focus).not.toHaveBeenCalled();
    act(() => chip.focus());
    expect((await screen.findByRole("tooltip")).textContent).toBe(hint);
  });

  it("leaves a cleaned run output without its download link and keeps stored outputs openable", () => {
    renderTrace();
    const output = screen.getByLabelText("sandbox-stdout.txt · 过程文件，已在任务结束 24 小时后清理。");
    expect(output).toHaveTextContent("运行输出");
    expect(output).toHaveTextContent("已清理");
    expect(screen.queryByRole("link", { name: /下载运行输出/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "在成果中打开 page.html" }));
    expect(mocks.focus).toHaveBeenCalledWith("art_new", { entryPoint: "chat" });
  });

  it("marks nothing without the Turn's cleaned files", () => {
    renderIntl(
      <AgentTrace
        steps={[{
          stepId: "step_python",
          parentStepId: null,
          concurrencyGroupId: null,
          stepType: "tool_run",
          toolName: "python_sandbox",
          headerZh: "运行代码",
          state: "done",
          detail: { kind: "stdout", text: "ok" },
          outputArtifacts: [{ artifactId: "art_old", filename: "page.html" }],
        }]}
        peerNames={{}}
        peerProse={{}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /运行代码/ }));
    expect(screen.getByRole("button", { name: "在成果中打开 page.html" })).toBeInTheDocument();
    expect(screen.queryByText("已清理")).not.toBeInTheDocument();
  });
});
