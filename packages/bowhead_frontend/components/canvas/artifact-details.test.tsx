import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { FilePreviewer, type ArtifactItem } from "./data-tab-files";

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: { workerSrc: "" }, getDocument }));
vi.mock("@/lib/html-preview-client", () => ({ prepareHtmlInWorker: vi.fn().mockResolvedValue(null) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const spec: ArtifactItem = {
  id: "art_spec_3",
  filename: "deck_spec.json",
  mime: "application/json",
  size: 6144,
  source: "python_sandbox",
  created_at: "2026-11-30T08:00:00Z",
  preview_available: true,
  kind: "tool_data",
  origin: "compute",
  trust: "trusted",
  producer_kind: "python_sandbox_v1",
};

function detailsOnly(item: ArtifactItem) {
  return vi.fn(async () => new Response(JSON.stringify({
    family: "text", representation: "details", revision: "metadata-1", details: { id: item.id },
  }), { status: 200 }));
}

function row(label: string): HTMLElement {
  return screen.getByText(label, { selector: "dt" }).closest("div")!;
}

describe("Result details (critique C1d)", () => {
  it("names the type, category, origin and trust in words and keeps the stored facts in the copied diagnostics", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    onTestFinished(() => {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    });
    vi.stubGlobal("fetch", detailsOnly(spec));

    renderIntl(<FilePreviewer item={spec} sessionId="s_details" scope="session" viewerMode="details" />);

    await screen.findByText("类型", { selector: "dt" });
    expect(within(row("类型")).getByText("JSON 数据")).toHaveAttribute("title", "application/json");
    expect(within(row("类别")).getByText("分析数据")).toBeInTheDocument();
    expect(within(row("生成方式")).getByText("计算或代码运行")).toBeInTheDocument();
    expect(within(row("可信状态")).getByText("可信")).toBeInTheDocument();
    expect(within(row("来源")).getByText("代码运行")).toBeInTheDocument();
    // Raw identifiers are no longer rows of their own.
    const list = document.querySelector(".artifact-details dl") as HTMLElement;
    for (const raw of ["art_spec_3", "application/json", "tool_data", "compute", "trusted", "Artifact ID"]) {
      expect(list).not.toHaveTextContent(raw);
    }

    fireEvent.click(screen.getByRole("button", { name: "复制诊断信息" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String(writeText.mock.calls[0][0]).split("\n");
    expect(copied).toEqual(expect.arrayContaining([
      "artifact_id: art_spec_3",
      "mime: application/json",
      "kind: tool_data",
      "origin: compute",
      "trust: trusted",
      "source: python_sandbox",
      "producer_kind: python_sandbox_v1",
    ]));
  });

  it.each([
    [{ filename: "季度汇报.pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }, "PPTX 演示文稿"],
    [{ filename: "chart", mime: "image/png" }, "PNG 图片"],
    [{ filename: "blob", mime: "application/octet-stream" }, "文件"],
  ])("shows a recognizable type for %o", async (overrides, shown) => {
    const item = { ...spec, ...overrides };
    vi.stubGlobal("fetch", detailsOnly(item));
    renderIntl(<FilePreviewer item={item} sessionId="s_details" scope="session" viewerMode="details" />);
    await screen.findByText("类型", { selector: "dt" });
    expect(within(row("类型")).getByText(shown)).toBeInTheDocument();
  });

  it("describes an external file in words", async () => {
    const item: ArtifactItem = { ...spec, kind: "web_clip", origin: "web", trust: "unverified", source: "web_fetch" };
    vi.stubGlobal("fetch", detailsOnly(item));
    renderIntl(<FilePreviewer item={item} sessionId="s_details" scope="session" viewerMode="details" />);
    await screen.findByText("类型", { selector: "dt" });
    expect(within(row("类别")).getByText("网页摘录")).toBeInTheDocument();
    expect(within(row("生成方式")).getByText("从网页获取")).toBeInTheDocument();
    expect(within(row("可信状态")).getByText("外部来源，未经核实")).toBeInTheDocument();
    expect(within(row("来源")).getByText("网页抓取")).toBeInTheDocument();
  });

  it("names an unknown producer as generated work instead of its stored name", async () => {
    const item: ArtifactItem = { ...spec, kind: "deliverable", origin: "deck", source: "consultant_deck" };
    vi.stubGlobal("fetch", detailsOnly(item));
    renderIntl(<FilePreviewer item={item} sessionId="s_details" scope="session" viewerMode="details" />);
    await screen.findByText("类型", { selector: "dt" });
    expect(within(row("来源")).getByText("AI 生成")).toBeInTheDocument();
    expect(within(row("类别")).getByText("交付内容")).toBeInTheDocument();
    expect(within(row("生成方式")).getByText("演示文稿生成")).toBeInTheDocument();
    expect(document.querySelector(".artifact-details dl")).not.toHaveTextContent("consultant_deck");
  });
});
