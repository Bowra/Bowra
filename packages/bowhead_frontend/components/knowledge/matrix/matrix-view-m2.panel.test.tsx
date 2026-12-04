/**
 * One side panel for every matrix click (docs/sprints/kb-reader-matrix-panel-tables-2026-11-29, design B): a cell, its
 * View source and a row's file all open at the page edge, outside the matrix card and without a scrim, and replace
 * each other in the same panel.
 */

import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { KbFileDTO } from "@/lib/kb-api";
import { setMatrixSnapshot } from "@/lib/kb-matrix/store";
import type { MatrixCellVM, MatrixSnapshot } from "@/lib/kb-matrix/types";
import messagesEn from "@/messages/en-US.json";

const FILE = {
  file_id: "kbf_a",
  filename: "a.pdf",
  mime_type: "text/csv",
  scope: "space",
  scope_id: "ws_1",
  parse_status: "done",
  chunks_count: 1,
  size_bytes: 600,
  uploaded_at: "2026-09-01T00:00:00Z",
  uploaded_by: "u_1",
  can_delete: true,
} as unknown as KbFileDTO;

vi.mock("@/lib/kb-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/kb-api")>()),
  getKbFile: vi.fn(async () => FILE),
  fetchKbFileChunks: vi.fn(async () => ({
    chunks: [{ chunk_id: "chunk_1", content: "Term: 24 months", page: null, section_title: null, role: "body", chunk_index: 1 }],
    total: 1,
  })),
}));
vi.mock("@/lib/canvas-pm-adapter/kb-chunk-cache", () => ({ useKbChunkContent: () => ({ status: "idle" }) }));
vi.mock("@/lib/kb-matrix/run-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/kb-matrix/run-api")>()),
  estimateRun: vi.fn(async () => ({ cells_pending: 1, credits_estimate: 1, columns: [], trial_file_ids: [] })),
}));
vi.mock("@/lib/kb-matrix/use-is-mobile", () => ({ useIsMobile: () => false }));
const poll = vi.hoisted(() => ({ reload: async () => undefined as unknown }));
vi.mock("@/lib/kb-matrix/use-matrix-poll", () => ({ useMatrixPolling: () => ({ reload: () => poll.reload() }) }));
vi.mock("./run-banner", () => ({ RunBanners: () => null }));
// The grid's rendering is covered elsewhere; this stub exposes a cell click and the row's file name.
vi.mock("./matrix-grid", () => ({
  MatrixGrid: ({ snapshot, onCell, onOpenFile }: { snapshot: MatrixSnapshot; onCell: (f: string, c: string) => void; onOpenFile?: (f: string) => void }) => (
    <div data-testid="matrix-grid">
      {snapshot.rows.map((r) => (
        <div key={r.fileId}>
          <button type="button" onClick={() => onOpenFile?.(r.fileId)}>{`file ${r.fileName}`}</button>
          <button type="button" onClick={() => onCell(r.fileId, "c1")}>{`cell ${r.fileName}`}</button>
        </div>
      ))}
    </div>
  ),
}));

import { MatrixViewM2 } from "./matrix-view-m2";

const m = messagesEn.kbMatrix;
const done = (over: Partial<MatrixCellVM> = {}): MatrixCellVM => ({ status: "done", value: "24 months", variants: [], edited: false, verified: false, chunkId: "chunk_1", ...over });

const SNAPSHOT: MatrixSnapshot = {
  matrixId: "mx_test",
  title: "Contracts",
  readOnly: false,
  seq: 1,
  canEdit: true,
  canManage: true,
  runs: [],
  columns: [{ columnId: "c1", name: "Term", type: "question" }],
  rows: [{ fileId: "kbf_a", fileName: "a.pdf", missing: false, extractFailed: false, recordId: "", approved: false, cells: { c1: done() } }],
};

function renderView() {
  // The view clears the store when it opens a matrix; the first load puts the snapshot back.
  poll.reload = async () => setMatrixSnapshot(SNAPSHOT);
  render(
    <NextIntlClientProvider locale="en-US" messages={messagesEn}>
      <MatrixViewM2 matrixId="mx_test" onBack={vi.fn()} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  setMatrixSnapshot(null);
});

describe("the matrix side panel", () => {
  it("opens a cell at the page edge, outside the matrix card, with no scrim over the table", async () => {
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "cell a.pdf" }));
    const panel = await screen.findByTestId("kb-matrix-panel");
    const card = document.querySelector(".mx-app");
    expect(card).not.toBeNull();
    expect(card!.contains(panel)).toBe(false);
    expect(document.querySelector(".mx-panel-scrim")).toBeNull();
    // The table beside it stays usable: its buttons are not covered or made inert.
    expect(screen.getByRole("button", { name: "file a.pdf" })).not.toHaveAttribute("aria-hidden");
  });

  it("shows View source in the same panel and goes back to the cell", async () => {
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "cell a.pdf" }));
    fireEvent.click(within(await screen.findByTestId("kb-matrix-panel")).getByRole("button", { name: new RegExp(m.view_source) }));
    const source = await screen.findByTestId("kb-matrix-panel-source");
    await waitFor(() => expect(within(source).getByTestId("kb-file-drawer")).toBeInTheDocument());
    expect(screen.queryByTestId("kb-matrix-panel")).toBeNull();
    fireEvent.click(within(source).getByRole("button", { name: m.back_to_cell.replace("{name}", "Term") }));
    expect(await screen.findByTestId("kb-matrix-panel")).toBeInTheDocument();
  });

  it.each([
    ["a cell", "cell a.pdf", "kb-matrix-panel"],
    ["a row's file", "file a.pdf", "kb-matrix-panel-file"],
  ])("closes %s before the run confirmation, which would open under the panel", async (_, opener, panelId) => {
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: opener }));
    expect(await screen.findByTestId(panelId)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("kb-matrix-run"));
    expect(await screen.findByTestId("kb-matrix-run-modal")).toBeInTheDocument();
    expect(screen.queryByTestId(panelId)).toBeNull();
    expect(document.querySelector(".mx-panelwrap.open")).toBeNull();
  });

  it("opens a row's file from its name in the same panel; a cell click replaces it", async () => {
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "file a.pdf" }));
    const filePanel = await screen.findByTestId("kb-matrix-panel-file");
    await waitFor(() => expect(within(filePanel).getByTestId("kb-file-drawer")).toBeInTheDocument());
    expect(within(filePanel).getByRole("button", { name: m.close_source })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "cell a.pdf" }));
    expect(await screen.findByTestId("kb-matrix-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("kb-matrix-panel-file")).toBeNull();
  });
});
