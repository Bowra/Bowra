/**
 * The library reader's Details dialog stacks above the Files page's add-to-knowledge-base and remove-from-knowledge-base
 * dialogs. Both actions close Details first, so the dialog they open is the one on screen.
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { RowAction } from "@/components/ui/row-actions-menu";
import type { FileDTO } from "@/lib/api";
import type { LibraryFile } from "@/lib/file-library";

const api = vi.hoisted(() => ({ fetchFilePreview: vi.fn(), fetchFileUsages: vi.fn() }));
const library = vi.hoisted(() => ({ libraryRead: vi.fn() }));

vi.mock("@/lib/api", async (orig) => ({ ...(await orig<Record<string, unknown>>()), ...api }));
vi.mock("@/lib/file-library", async (orig) => ({ ...(await orig<Record<string, unknown>>()), ...library }));
vi.mock("@/components/canvas/artifact-preview", () => ({
  ArtifactPreview: ({ fileReader }: { fileReader?: { actions: RowAction[] } }) => (
    <>{fileReader?.actions.map((a) => <button key={a.id} type="button" onClick={a.onSelect}>{a.label}</button>)}</>
  ),
}));

import { FileDrawer } from "@/components/files/file-drawer";

const T = "2026-11-30T10:00:00Z";
const libraryFile = (extra: Partial<FileDTO> = {}): LibraryFile => ({
  file_id: "art_1", filename: "proposal.md", mime: "text/markdown", mime_family: "text", size: 1024, source: "upload",
  origin: "upload", created_at: T, last_used_at: T, deleted_at: null, category: null, category_source: null,
  usage_count: 0, kind: "upload", trust: "user", in_kb: false, kb_promotable: true, kb: null,
  session_id: null, session_title: null, has_canvas_ref: false, retention_hint: null, url: "/api/v1/files/art_1",
  delivered_at: null, recover_until: null, views: ["uploads"], lineage_id: "lin_1", kb_known: true, pinned: false, kept: false,
  ...extra,
});
const IN_KB = {
  in_kb: true,
  kb: { file_id: "kbf_1", scope: "personal", workspace_id: "ws_1", parse_status: "done", parse_progress_pct: null, parse_stuck: false, parse_error_code: null },
} as Partial<FileDTO>;

function renderDetails(file: LibraryFile) {
  const onAddToKb = vi.fn();
  const onRemoveFromKb = vi.fn();
  renderIntl(
    <FileDrawer
      file={file}
      libraryFile={file}
      tab="assets"
      onClose={vi.fn()}
      onDelete={vi.fn()}
      onRestore={vi.fn()}
      onGotoKb={vi.fn()}
      onUseInChat={vi.fn()}
      onAddToKb={onAddToKb}
      onRemoveFromKb={onRemoveFromKb}
      onFileUpdated={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "详情" }));
  expect(screen.getByRole("dialog", { name: "详情" })).toBeTruthy();
  return { onAddToKb, onRemoveFromKb };
}

beforeEach(() => {
  api.fetchFilePreview.mockResolvedValue({ family: "text", text: "", error: null });
  library.libraryRead.mockResolvedValue({ usages: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("knowledge base actions in the library Details dialog", () => {
  it("closes Details before the add dialog opens", () => {
    const { onAddToKb } = renderDetails(libraryFile());
    fireEvent.click(screen.getByTestId("kb-add"));
    expect(onAddToKb).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "详情" })).toBeNull();
  });

  it("closes Details before the remove confirmation opens", () => {
    const { onRemoveFromKb } = renderDetails(libraryFile(IN_KB));
    fireEvent.click(screen.getByRole("button", { name: "移出知识库" }));
    expect(onRemoveFromKb).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "详情" })).toBeNull();
  });
});
