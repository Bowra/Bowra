/** Multi-select cells: the "+N" overflow tooltip lists every choice joined in the interface language. */
import "@testing-library/jest-dom/vitest";

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { MatrixSnapshot } from "@/lib/kb-matrix/types";

import { MatrixGrid } from "./matrix-grid";

// jsdom has no layout, so the row virtualizer would render no rows: render every row instead.
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => ({
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * estimateSize(), size: estimateSize() })),
    getTotalSize: () => count * estimateSize(),
    scrollToIndex: () => undefined,
  }),
}));

const CHOICES = ["North", "South", "East", "West"];

const SNAPSHOT = {
  matrixId: "mx_test", title: "Regions", readOnly: false, seq: 1, canEdit: true, runs: [],
  columns: [{ columnId: "c1", name: "Regions", type: "multi_select", options: CHOICES }],
  rows: [
    {
      fileId: "kbf_1", fileName: "a.pdf", missing: false, extractFailed: false, recordId: "", approved: false,
      cells: {
        c1: {
          status: "done",
          value: CHOICES.join(", "),
          variants: [{ is_primary: true, normalized: { choices: CHOICES }, raw: null, effective_at: null, extracted_by: "ai", confidence: null, source_excerpt: null, chunk_id: null, page: null }],
          edited: false,
          verified: false,
        },
      },
    },
  ],
} as unknown as MatrixSnapshot;

afterEach(cleanup);

describe("multi-select overflow tooltip", () => {
  it("lists every choice with the interface language's separator", () => {
    renderIntl(<MatrixGrid snapshot={SNAPSHOT} focus={null} onCell={vi.fn()} onCiteHover={vi.fn()} />, { locale: "en-US" });
    expect(screen.getByText("+2")).toHaveAttribute("title", "All 4: North, South, East, West");
    cleanup();
    renderIntl(<MatrixGrid snapshot={SNAPSHOT} focus={null} onCell={vi.fn()} onCiteHover={vi.fn()} />, { locale: "zh-CN" });
    expect(screen.getByText("+2")).toHaveAttribute("title", "全部 4 项：North、South、East、West");
  });
});
