import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ExportHistoryParam,
  openExportHistoryHere,
  ExportMenu,
  ExportsDrawer,
} from "@/components/canvas/export-ui";
import { renderIntl } from "@/__tests__/intl-render";
import type { ExportJobDTO } from "@/lib/api";
import { useMenu } from "@/components/ui/menu";

/** The caller (the report workbench) owns the export menu trigger; this is a minimal host with the same structure. */
function ExportMenuHost({
  onPick = () => {},
  onOpenHistory = () => {},
}: {
  onPick?: (fmt: string) => void;
  onOpenHistory?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menu = useMenu({ open, onOpenChange: setOpen, placement: "bottom-end" });
  return (
    <>
      <button type="button" ref={menu.refs.setReference} {...menu.getReferenceProps()}>
        Export
      </button>
      <p>Outside</p>
      <ExportMenu
        menu={menu}
        busy={false}
        onPick={onPick}
        onOpenHistory={onOpenHistory}
      />
    </>
  );
}

const apiMocks = vi.hoisted(() => ({
  listExportJobs: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  exportJobDownloadUrl: (job: ExportJobDTO) => job.url,
  listExportJobs: apiMocks.listExportJobs,
}));

// The address bar is the search-param source, as the app router keeps it in step.
vi.mock("next/navigation", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

function exportJob(overrides: Partial<ExportJobDTO> = {}): ExportJobDTO {
  return {
    jobId: "exp_legacy",
    canvasId: "cv_1",
    fmt: "pptx",
    status: "done",
    url: "/api/v1/files/art_1",
    artifactId: "art_1",
    filename: "report.pptx",
    size: 2048,
    error: null,
    contractVersion: 1,
    createdAt: "2026-07-16T00:00:00Z",
    updatedAt: "2026-07-16T00:00:01Z",
    ...overrides,
  };
}

beforeEach(() => {
  apiMocks.listExportJobs.mockReset();
  apiMocks.listExportJobs.mockResolvedValue([]);
});

afterEach(cleanup);

describe("export menu behaviour", () => {
  it("opens on the keyboard into the first format and moves with the arrow keys", async () => {
    renderIntl(<ExportMenuHost />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }), { detail: 0 });

    const items = await screen.findAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
    expect(document.activeElement?.textContent).toContain("导出记录");
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    renderIntl(<ExportMenuHost />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }), { detail: 0 });
    const first = (await screen.findAllByRole("menuitem"))[0];
    await waitFor(() => expect(document.activeElement).toBe(first));

    fireEvent.keyDown(first, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Export" })));
  });

  it("closes on a press outside", async () => {
    renderIntl(<ExportMenuHost />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.pointerDown(screen.getByText("Outside"));

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("hands focus back to the trigger before running the picked export", async () => {
    let focusedDuringPick: Element | null = null;
    const onOpenHistory = vi.fn(() => {
      focusedDuringPick = document.activeElement;
    });
    renderIntl(<ExportMenuHost onOpenHistory={onOpenHistory} />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    fireEvent.click(screen.getByRole("menuitem", { name: /导出记录/ }));

    expect(onOpenHistory).toHaveBeenCalledTimes(1);
    expect(focusedDuringPick).toBe(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it.each([
    ["pdf", "PDF 文档"],
    ["pptx", "PowerPoint 演示文稿"],
    ["docx", "Word 文档"],
    ["xlsx", "Excel 表格"],
  ])("starts the selected %s report export and closes the menu", async (format, label) => {
    const onPick = vi.fn();
    renderIntl(<ExportMenuHost onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(label) }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(format);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});

describe("legacy Canvas export honesty", () => {
  it("does not promise full coverage when runtime V2 is unavailable", () => {
    const view = renderIntl(<ExportMenuHost />);
    fireEvent.click(view.getByRole("button", { name: "Export" }));

    expect(view.getByText("PowerPoint 演示文稿")).toBeTruthy();
    expect(view.getByText("按报告内容导出；复杂图表可能转为数据表")).toBeTruthy();
  });

  it("keeps long-running jobs honest and exposes historical failure details", async () => {
    apiMocks.listExportJobs.mockResolvedValue([
      exportJob({ status: "failed", url: null, artifactId: null, error: "renderer exploded" }),
    ]);
    const view = renderIntl(
      <ExportsDrawer canvasId="cv_1" open onClose={() => {}} />,
    );

    await waitFor(() => {
      expect(view.getByText(/renderer exploded/)).toBeTruthy();
      expect(view.queryByText("旧版导出，可能包含过时的可信性表述")).toBeNull();
    });
  });

  it.each([
    ["en-US", "The export stopped before it finished. Export again."],
    ["zh-CN", "导出在完成前中断了。请重新导出。"],
  ] as const)("words a failed job's code in the interface language (%s)", async (locale, message) => {
    apiMocks.listExportJobs.mockResolvedValue([
      exportJob({ status: "failed", url: null, artifactId: null, error: null, errorCode: "worker_lost" }),
    ]);
    const view = renderIntl(
      <ExportsDrawer canvasId="cv_1" open onClose={() => {}} />,
      { locale },
    );

    await waitFor(() => {
      expect(view.getByTestId("exports-drawer").textContent).toContain(message);
    });
  });

  it("closes the export history drawer on Escape", async () => {
    apiMocks.listExportJobs.mockResolvedValue([]);
    const onClose = vi.fn();
    const view = renderIntl(
      <ExportsDrawer canvasId="cv_1" open onClose={onClose} />,
    );
    const drawer = view.getByRole("dialog");
    expect(drawer.getAttribute("data-testid")).toBe("exports-drawer");
    await waitFor(() => expect(apiMocks.listExportJobs).toHaveBeenCalled());

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("treats only completed exact contract 3 as current", async () => {
    apiMocks.listExportJobs.mockResolvedValue([
      exportJob({ jobId: "exp_current", contractVersion: 3 }),
      exportJob({ jobId: "exp_unknown", contractVersion: 4 }),
    ]);
    const view = renderIntl(
      <ExportsDrawer canvasId="cv_1" open onClose={() => {}} />,
    );
    await waitFor(() => {
      expect(view.getAllByText("旧版导出，可能包含过时的可信性表述")).toHaveLength(1);
    });
  });
});

describe("export history link (`?exports=<canvasId>`)", () => {
  afterEach(() => window.history.replaceState({}, "", "/"));

  it("opens the named canvas's history once and removes the parameter, keeping the rest of the address", () => {
    window.history.replaceState({}, "", "/s/s_1/?report=1&exports=cv_9#top");
    const onOpen = vi.fn();

    renderIntl(<ExportHistoryParam onOpen={onOpen} />);

    expect(onOpen).toHaveBeenCalledExactlyOnceWith("cv_9");
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/s/s_1/?report=1#top");
  });

  it("opens the history in place only on the page that started the export, while that page shows it", () => {
    window.history.replaceState({}, "", "/reports/?q=x");
    const onOpen = vi.fn();
    expect(openExportHistoryHere("/reports/?q=x", "cv_1")).toBe(false);

    const view = renderIntl(<ExportHistoryParam onOpen={onOpen} />);
    expect(openExportHistoryHere("/s/s_1/?report=1", "cv_1")).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
    expect(openExportHistoryHere("/reports/?q=x", "cv_1")).toBe(true);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("cv_1");

    view.unmount();
    expect(openExportHistoryHere("/reports/?q=x", "cv_1")).toBe(false);
  });

  it("does nothing without the parameter", () => {
    window.history.replaceState({}, "", "/reports/?q=x");
    const onOpen = vi.fn();

    renderIntl(<ExportHistoryParam onOpen={onOpen} />);

    expect(onOpen).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?q=x");
  });
});
