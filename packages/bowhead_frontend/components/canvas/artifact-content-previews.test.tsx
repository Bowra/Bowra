import "@testing-library/jest-dom/vitest";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ArtifactImagePreview,
  ArtifactRowsPreview,
  ArtifactWorkbookPreview,
  DEFAULT_IMAGE_VIEW_STATE,
} from "./artifact-content-previews";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

afterEach(() => cleanup());

const preview = {
  family: "table",
  mode: "rows",
  columns: ["market", "revenue"],
  rows: [
    { market: "华东", revenue: 120 },
    { market: "华南", revenue: 90 },
  ],
  shown_rows: 2,
  total_rows: 2,
};

describe("ArtifactRowsPreview row details", () => {
  it("moves focus into details, navigates rows, and restores the source row", async () => {
    const { container } = render(<ArtifactRowsPreview preview={preview} />);
    const rows = Array.from(container.querySelectorAll<HTMLTableRowElement>("tbody tr"));

    fireEvent.click(rows[0]);
    const detail = await screen.findByRole("dialog", { name: /table_row_details/ });
    expect(detail).toHaveAttribute("aria-modal", "false");
    await waitFor(() => expect(screen.getByRole("button", { name: "close" })).toHaveFocus());
    expect(detail).toHaveTextContent("华东");

    fireEvent.click(screen.getByRole("button", { name: "table_next_row" }));
    expect(detail).toHaveTextContent("华南");
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    await waitFor(() => expect(rows[1]).toHaveFocus());
  });

  it("closes row details with Escape and restores focus", async () => {
    const { container } = render(<ArtifactRowsPreview preview={preview} />);
    const firstRow = container.querySelector<HTMLTableRowElement>("tbody tr");
    expect(firstRow).not.toBeNull();

    fireEvent.keyDown(firstRow!, { key: "Enter" });
    await screen.findByRole("dialog", { name: /table_row_details/ });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: /table_row_details/ })).toBeNull();
    await waitFor(() => expect(firstRow).toHaveFocus());
  });

  it("does not close details when a true modal owns Escape", async () => {
    const { container } = render(
      <>
        <ArtifactRowsPreview preview={preview} />
        <div role="dialog" aria-modal="true" aria-label="modal owner" />
      </>,
    );
    const firstRow = container.querySelector<HTMLTableRowElement>("tbody tr");
    fireEvent.click(firstRow!);
    await screen.findByRole("dialog", { name: /table_row_details/ });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: /table_row_details/ })).toBeInTheDocument();
  });
});

describe("ArtifactRowsPreview head", () => {
  it("counts rows plainly when all are shown, and as shown out of the total only when rows were left out", () => {
    const { rerender } = render(<ArtifactRowsPreview preview={preview} />);
    expect(screen.getByText('rows_total:{"total":2}')).toBeInTheDocument();
    rerender(<ArtifactRowsPreview preview={{ ...preview, total_rows: 40, truncated: true }} />);
    expect(screen.getByText('rows_shown_total:{"shown":2,"total":40} · truncated_rows')).toBeInTheDocument();
  });

  it("chooses columns through the shared disclosure", () => {
    const { container } = render(<ArtifactRowsPreview preview={preview} />);
    const chooser = container.querySelector("details.artifact-column-chooser");
    expect(chooser).toHaveClass("ui-disclosure");
    expect(chooser?.querySelector("summary")).toHaveTextContent("table_columns");
    fireEvent.click(screen.getByRole("checkbox", { name: "revenue" }));
    expect(container.querySelectorAll("thead th")).toHaveLength(1);
  });

  it("leaves the sample note to the workbook footnote, so a sheet shows no second notice above its grid", () => {
    const { container } = render(<ArtifactWorkbookPreview text={"--- sheet: Summary ---\nRevenue\t42"} />);
    expect(container.querySelector(".artifact-workbook-notice")).toBeNull();
    expect(screen.queryByText("workbook_sample_notice")).toBeNull();
  });
});

describe("ArtifactRowsPreview number columns", () => {
  it("right-aligns columns whose filled cells are all plain numbers", () => {
    const { container } = render(
      <ArtifactRowsPreview
        preview={{
          family: "table",
          mode: "rows",
          columns: ["region", "revenue", "share", "code"],
          rows: [
            { region: "华东", revenue: "24058.80013888889", share: "12.5%", code: "A-01" },
            { region: "华南", revenue: "1,013,286.4", share: "", code: "17" },
            { region: "华北", revenue: 1236, share: "-3%", code: "B-02" },
          ],
          shown_rows: 3,
          total_rows: 3,
        }}
      />,
    );
    const heads = Array.from(container.querySelectorAll("thead th"));
    expect(heads.map((th) => th.classList.contains("is-num"))).toEqual([false, true, true, false]);
    const first = Array.from(container.querySelectorAll("tbody tr")[0]!.querySelectorAll("td"));
    expect(first.map((td) => td.classList.contains("is-num"))).toEqual([false, true, true, false]);
    expect(container.querySelectorAll(".artifact-table-sort")).toHaveLength(4);
  });

  it("reads decimal columns like chat tables with one decimal count per column, keeps integer-only columns and authored formats as written, and sorts and details by the file's values", async () => {
    document.documentElement.lang = "en-US";
    const { container } = render(
      <ArtifactRowsPreview
        preview={{
          family: "table",
          mode: "rows",
          columns: ["region", "revenue", "year", "authored"],
          rows: [
            { region: "East", revenue: "24058.80013888889", year: "2025", authored: "1,013,286.4" },
            { region: "South", revenue: "1236.0", year: 2026, authored: "2.5" },
            { region: "North", revenue: 0.00001234, year: "2024", authored: "12" },
            { region: "West", revenue: "12345678901234567890", year: "2023", authored: "7" },
          ],
          shown_rows: 4,
          total_rows: 4,
        }}
      />,
    );
    const column = (index: number) => Array.from(container.querySelectorAll("tbody tr")).map((row) => row.querySelectorAll("td")[index]!.textContent);
    expect(column(1)).toEqual(["24,058.8001", "1,236.0000", "0.000012", "12,345,678,901,234,567,890.0000"]);
    expect(column(2)).toEqual(["2025", "2026", "2024", "2023"]);
    expect(column(3)).toEqual(["1,013,286.4", "2.5", "12.0", "7.0"]);

    fireEvent.click(screen.getByRole("button", { name: /revenue/ }));
    expect(column(0)).toEqual(["North", "South", "East", "West"]);

    fireEvent.click(container.querySelectorAll("tbody tr")[2]!);
    const detail = await screen.findByRole("dialog", { name: /table_row_details/ });
    expect(detail).toHaveTextContent("24058.80013888889");
    document.documentElement.lang = "";
  });
});

describe("ArtifactImagePreview toolbar", () => {
  it("names Fit once: a fitted image shows no zoom readout, and zoom uses icon buttons", () => {
    const onViewChange = vi.fn();
    const { container, rerender } = render(
      <ArtifactImagePreview src="/chart.png" alt="chart" view={DEFAULT_IMAGE_VIEW_STATE} onViewChange={onViewChange} />,
    );
    expect(screen.getByRole("button", { name: "image_fit" })).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector("output")).toHaveTextContent(/^$/);
    expect(screen.getByRole("button", { name: "zoom_in" })).toHaveClass("ui-icon-btn");
    expect(screen.getByRole("button", { name: "zoom_out" })).toHaveClass("ui-icon-btn");

    rerender(
      <ArtifactImagePreview src="/chart.png" alt="chart" view={{ zoom: 1.5, fit: false, offsetX: 0, offsetY: 0 }}
        onViewChange={onViewChange} />,
    );
    expect(container.querySelector("output")).toHaveTextContent("150%");
    expect(screen.getByRole("button", { name: "image_fit" })).toHaveAttribute("aria-pressed", "false");
  });
});
