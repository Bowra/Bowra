/**
 * Critique D3: a report figure with nothing to draw rendered nothing under its caption. A table without rows and a
 * chart without a spec show one shared state instead, standalone and through a figure anchor alike.
 */
import "@testing-library/jest-dom/vitest";

import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { ReportSection } from "@/lib/types";

vi.mock("react-chartjs-2", async () => {
  const { forwardRef } = await import("react");
  return { Chart: forwardRef(function ChartStub() { return <div data-testid="chart-stub" />; }) };
});

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    fetchCanvasStatus: vi.fn(async () => ({ status: "active", effectiveStatus: "active", quarantinedCount: 0 })),
    setCanvasStatus: vi.fn(),
  };
});

import { ReportView } from "./report-view";

vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
}));

const EMPTY = "这张图没有可显示的数据";
const EMPTY_TABLE = { id: "sec_table", kind: "data_table", rev: 1, caption: "门店明细", columns: [{ key: "store", label: "门店" }], rows: [] };
const NO_SPEC_CHART = { id: "sec_chart", kind: "chart", rev: 1 };

afterEach(() => cleanup());

describe("empty report figures", () => {
  it("shows the empty state for a standalone table without rows and a chart without a spec", async () => {
    const sections = [
      { id: "sec_n1", kind: "narrative", markdown: "见下表和下图。", rev: 1 },
      EMPTY_TABLE,
      NO_SPEC_CHART,
    ] as unknown as ReportSection[];
    renderIntl(<ReportView sections={sections} canvasId="cv_1" />);

    await waitFor(() => expect(screen.getAllByText(EMPTY)).toHaveLength(2));
    for (const id of ["sec_table", "sec_chart"]) {
      const section = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
      expect(section).not.toBeNull();
      expect(within(section!).getByText(EMPTY)).toHaveClass("rc-figure-empty");
    }
  });

  it("shows the same state through figure anchors in report text", async () => {
    const sections = [
      { id: "sec_n1", kind: "narrative", markdown: "[figure:sec_table]\n\n图1：门店明细。\n\n[figure:sec_chart]\n\n图2：趋势。", rev: 1 },
      EMPTY_TABLE,
      NO_SPEC_CHART,
    ] as unknown as ReportSection[];
    renderIntl(<ReportView sections={sections} canvasId="cv_1" />);

    await waitFor(() => expect(document.querySelectorAll("[data-figure-ref]")).toHaveLength(2));
    for (const figure of Array.from(document.querySelectorAll<HTMLElement>("[data-figure-ref]"))) {
      expect(within(figure).getByText(EMPTY)).toBeInTheDocument();
    }
  });
});
