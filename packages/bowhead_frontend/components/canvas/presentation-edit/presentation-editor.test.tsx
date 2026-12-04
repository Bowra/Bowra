import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PresentationInventory } from "@/lib/presentation-edit";
import { appNavigationAllowed } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { FakeNavigation } from "../edit-shell/use-history-leave-guard.fixtures";
import { placeChartPopover, PresentationEditor } from "./presentation-editor";

vi.mock("@/lib/use-toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-toast")>()),
  toast: vi.fn(() => "toast_1"),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key),
  useLocale: () => "zh-CN",
}));

const { fetchPresentationPdf } = vi.hoisted(() => ({ fetchPresentationPdf: vi.fn() }));
vi.mock("../artifact-document-preview", () => ({
  fetchPresentationPdf,
  isPresentationPreviewBusy: () => false,
}));

vi.mock("./pdf-page", () => ({
  usePdfDocument: (data: ArrayBuffer | null) => ({ pdf: data ? { numPages: 1, getPage: vi.fn() } : null, failed: false }),
  PdfPageCanvas: ({ label }: { label?: string }) => <div data-testid="page-canvas" aria-label={label} />,
  LazyPdfPageCanvas: ({ label }: { label?: string }) => <div data-testid="page-canvas" aria-label={label} />,
  readPageText: vi.fn().mockResolvedValue([]),
  openPdfDocument: vi.fn().mockResolvedValue({ pdf: { numPages: 1 }, close: () => undefined }),
}));

function deck(overrides: Partial<PresentationInventory> = {}, cellText = "产品线 B"): PresentationInventory {
  return {
    artifact_id: "art_v3",
    version_no: 3,
    edit_mode: "version",
    slide_width: 12192000,
    slide_height: 6858000,
    field_token: "￼",
    file: { filename: "季度复盘.pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 4096 },
    new_filename: null,
    edited_copies: [],
    slides: [{
      slide_id: 256,
      index: 1,
      inherited_text: true,
      elements: [
        { key: "256:2", shape_id: 2, name: "Title 1", kind: "text", box: [0.05, 0.05, 0.6, 0.1], editable: true, reason: null,
          paragraphs: [{ text: "季度复盘", mixed_style: true, fields: 0 }] },
        { key: "256:3", shape_id: 3, name: "Table 2", kind: "table", box: [0.05, 0.3, 0.5, 0.4], editable: true, reason: null,
          rows: [[{ text: "产品线", editable: true, reason: null }, { text: "", editable: false, reason: "covered_by_merge" }], [{ text: cellText, editable: true, reason: null }, { text: "18.7%", editable: true, reason: null }]] },
        { key: "256:4", shape_id: 4, name: "Chart 3", kind: "chart", box: [0.6, 0.3, 0.35, 0.4], editable: true, reason: null,
          chart: { type: "COLUMN_CLUSTERED", categories: ["1 月", "2 月"], series: [{ name: "销售额", values: [1180, 905], format: "#,##0" }] } },
        { key: "256:5", shape_id: 5, name: "LOGO", kind: "picture", box: [0.85, 0.85, 0.1, 0.1], editable: false, reason: "picture" },
      ],
    }],
    ...overrides,
  };
}

type Route = (body: unknown) => { status: number; body: unknown };

function stubServer(routes: Record<string, Route | Route[]>) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : null;
    calls.push({ path, body });
    const entry = Object.entries(routes).find(([suffix]) => path.endsWith(suffix));
    const route = entry ? (Array.isArray(entry[1]) ? entry[1].shift() : entry[1]) : undefined;
    if (!route) return new Response("{}", { status: 404 });
    const result = route(body);
    return new Response(JSON.stringify(result.body), { status: result.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const { narrow } = vi.hoisted(() => ({ narrow: { value: false } }));
vi.mock("@/components/ui/sheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/sheet")>()),
  useNarrowViewport: () => narrow.value,
}));

function renderEditor(onExit = vi.fn(), onReferenceElement?: (reference: unknown) => void) {
  render(
    <div role="dialog">
      <PresentationEditor sessionId="s_1" artifactId="art_v3" filename="季度复盘.pptx" downloadHref="/api/v1/files/art_v3"
        initialPdfData={new ArrayBuffer(8)} onExit={onExit} onReferenceElement={onReferenceElement} />
    </div>,
  );
  return onExit;
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  window.localStorage.setItem("bowhead.presentationEdit.guideDismissed", "1");
  fetchPresentationPdf.mockResolvedValue(new ArrayBuffer(16));
});

afterEach(() => {
  narrow.value = false;
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("PresentationEditor", () => {
  it("edits a paragraph from the slide and saves it as the next version", async () => {
    const calls = stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })],
      "/presentation-edits": () => ({ status: 201, body: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", new_file: false } }),
    });
    renderEditor();

    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    // A click selects, also when the text is edited beside the element; Enter opens the field beside
    // it without adding a new line to the field.
    await waitFor(() => expect(hit).toHaveFocus());
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.keyDown(hit, { key: "Enter" });
    const field = await screen.findByRole("textbox");
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue("季度复盘");
    expect(screen.queryByText(/pending_count/)).not.toBeInTheDocument();
    expect(screen.getByText("mixed_style_hint")).toBeInTheDocument();

    fireEvent.change(field, { target: { value: "年度复盘" } });
    expect(screen.getByText(/pending_count:\{"count":1\}/)).toBeInTheDocument();
    // The element's name carries the new text and its change number (design §13.3).
    expect(screen.getByRole("button", { name: /kind_textlabel_separator年度复盘 · unsaved_numbered:\{"number":1\}/ })).toHaveAttribute("data-pending", "true");

    fireEvent.click(screen.getByRole("button", { name: "save_version" }));
    await screen.findByRole("button", { name: "edit_again" });
    expect(screen.getByText(/^saved_version:\{"version":4\}/)).toBeInTheDocument();
    expect(calls.find((call) => call.path.endsWith("/presentation-edits"))?.body).toEqual({
      artifact_id: "art_v3",
      edits: [{ kind: "text", key: "256:2", paragraph: 0, text: "年度复盘", expect: "季度复盘" }],
    });
    expect(fetchPresentationPdf).toHaveBeenCalledWith("/api/v1/files/art_v4/representations/pptx-pdf", expect.any(AbortSignal));
    expect(screen.queryByRole("button", { name: "save_version" })).not.toBeInTheDocument();
    // 修改记录 says what the save kept.
    fireEvent.click(screen.getByRole("button", { name: "panel_changes" }));
    const panel = screen.getByRole("complementary", { name: /panel_changes/ });
    expect(within(panel).getByText('saved_summary:{"count":1,"version":4,"previous":3}')).toBeInTheDocument();
  });

  it("tells the host about the saved version while the editor stays open", async () => {
    stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })],
      "/presentation-edits": () => ({ status: 201, body: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", new_file: false } }),
    });
    const onSaved = vi.fn();
    const onExit = vi.fn();
    render(
      <div role="dialog">
        <PresentationEditor sessionId="s_1" artifactId="art_v3" filename="季度复盘.pptx" downloadHref="/api/v1/files/art_v3"
          initialPdfData={new ArrayBuffer(8)} onExit={onExit} onSaved={onSaved} />
      </div>,
    );
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(screen.getByRole("button", { name: "save_version" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("art_v4"));
    expect(onExit).not.toHaveBeenCalled();
  });

  it("on a newer version, re-applies only the edits whose target did not change", async () => {
    const latest = { artifact_id: "art_v4", version_no: 4, created_at: "2026-11-24T06:32:00Z", produced_by: "agent", request_excerpt: "把总结页改成三条要点" };
    stubServer({
      "/presentation-edit/inventory": [
        () => ({ status: 200, body: deck() }),
        () => ({ status: 200, body: deck({ artifact_id: "art_v4", version_no: 4 }, "产品线 B（含新品）") }),
      ],
      "/presentation-edits": () => ({ status: 409, body: { detail: { error: { code: "version_target_not_latest", latest } } } }),
    });
    renderEditor();

    const title = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(title);
    fireEvent.keyDown(title, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    // Selecting the table closes the text's field; Enter opens the table's grid beside it.
    const table = screen.getByRole("button", { name: /kind_tablelabel_separator/ });
    fireEvent.click(table);
    fireEvent.keyDown(table, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox", { name: 'cell_label:{"row":2,"col":1} · 产品线' }), { target: { value: "产品线 B（华东）" } });
    fireEvent.click(screen.getByRole("button", { name: "save_version" }));

    expect(await screen.findByText(/^conflict_agent:/)).toHaveTextContent("把总结页改成三条要点");
    await screen.findByText("conflict_applicable");
    expect(screen.getByText("conflict_manual")).toBeInTheDocument();
    // Saving over the newer version is not offered: the top bar says why and offers 放弃我的修改.
    expect(screen.queryByRole("button", { name: "save_version" })).not.toBeInTheDocument();
    expect(screen.getByText('conflict_bar:{"version":4}')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "discard_mine" })).toBeInTheDocument();

    // The row that cannot be re-applied offers a choice; 「用我的」 counts it in (design §13.7).
    const choice = screen.getByRole("radiogroup", { name: /conflict_choice_label/ });
    fireEvent.click(within(choice).getByRole("radio", { name: "conflict_use_mine" }));
    fireEvent.click(screen.getByRole("button", { name: 'reapply:{"version":4,"count":2}' }));
    expect(await screen.findByText('reapplied:{"version":4,"count":2}')).toBeInTheDocument();
    expect(screen.getByText(/pending_count:\{"count":2\}/)).toBeInTheDocument();
    expect(fetchPresentationPdf).toHaveBeenCalledWith("/api/v1/files/art_v4/representations/pptx-pdf", expect.any(AbortSignal));
  });

  it("keeps a chart value that is not a number out of the save", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();

    // A click selects the chart; a second click opens its data beside it (design §13.3).
    const chart = await screen.findByRole("button", { name: /kind_chartlabel_separatorChart 3/ });
    fireEvent.click(chart);
    fireEvent.click(chart);
    const popover = await screen.findByRole("dialog", { name: 'chart_popover_label:{"name":"Chart 3"}' });
    const cell = within(popover).getByRole("textbox", { name: 'chart_value_label:{"category":"1 月","series":"销售额"}' });
    expect(cell).toHaveValue("1,180");
    // Enter moves down a column, as in a table.
    cell.focus();
    fireEvent.keyDown(cell, { key: "Enter" });
    expect(within(popover).getByRole("textbox", { name: 'chart_value_label:{"category":"2 月","series":"销售额"}' })).toHaveFocus();
    cell.focus();
    fireEvent.change(cell, { target: { value: "一千" } });
    // The error is announced once the field is left, not while typing.
    expect(within(popover).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.blur(cell);
    expect(within(popover).getByRole("alert")).toHaveTextContent("not_a_number");
    // The save waits; the top bar's status and the line under the toolbar name the value, the line with a
    // way to it (design §13.7).
    expect(screen.getAllByText('invalid_chart_value:{"page":1,"name":"Chart 3","category":"1 月"}')).toHaveLength(2);
    expect(screen.getByRole("button", { name: "save_version" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "go_edit" }).closest("section")).toHaveTextContent('invalid_chart_value:{"page":1,"name":"Chart 3","category":"1 月"}');
    // The chart is marked as a change, numbered, and says why.
    expect(screen.getByRole("button", { name: /kind_chartlabel_separatorChart 3 · unsaved_numbered:\{"number":1\} · chart_invalid_label/ })).toHaveAttribute("data-pending", "true");
  });

  it("keeps focus in the editor when PageDown turns the page, so the next PageUp still works", async () => {
    const first = deck().slides[0];
    const second = { ...first, slide_id: 257, index: 2, elements: [{ ...first.elements[0], key: "257:2", paragraphs: [{ text: "区域明细", mixed_style: false, fields: 0 }] }] };
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck({ slides: [first, second] }) })] });
    renderEditor();

    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    await waitFor(() => expect(hit).toHaveFocus());
    fireEvent.keyDown(hit, { key: "PageDown" });
    // The hit left with page 1; focus moves to the page (or its page strip thumbnail) instead of the body.
    await waitFor(() => expect(screen.getByRole("group", { name: 'stage_label:{"page":2,"count":2}' })).toHaveFocus());
    fireEvent.keyDown(document.activeElement as Element, { key: "PageUp" });
    await waitFor(() => expect(screen.getByRole("group", { name: 'stage_label:{"page":1,"count":2}' })).toHaveFocus());
  });

  it("toggles 引用这一页 for the shown slide and stays in the editor", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    const onToggleSlide = vi.fn().mockReturnValue("added");
    const onExit = vi.fn();
    const view = render(
      <PresentationEditor sessionId="s_e" artifactId="art_v3" filename="季度复盘.pptx" downloadHref="/api/v1/files/art_v3" onExit={onExit}
        onToggleSlide={onToggleSlide} referencedSlides={{}} />,
    );
    // With nothing selected, the toolbar offers 「引用这一页」 for the page on the stage.
    const toolbar = screen.getByRole("toolbar", { name: "toolbar_label" });
    fireEvent.click(await within(toolbar).findByRole("button", { name: 'reference_page_label:{"page":1}' }));
    expect(onToggleSlide).toHaveBeenCalledWith(expect.objectContaining({ fileId: "art_v3", referenceKind: "result" }), 1);
    expect(onExit).not.toHaveBeenCalled();
    // The Composer holds the page: the button reads 「已引用」, pressed.
    view.rerender(
      <PresentationEditor sessionId="s_e" artifactId="art_v3" filename="季度复盘.pptx" downloadHref="/api/v1/files/art_v3" onExit={onExit}
        onToggleSlide={onToggleSlide} referencedSlides={{ art_v3: [1] }} />,
    );
    const pressed = within(toolbar).getByRole("button", { name: 'referenced_page_label:{"page":1}' });
    expect(pressed).toHaveAttribute("aria-pressed", "true");
    expect(pressed).toHaveTextContent("referenced_page");
  });

  it("focuses the page on entry, undoes the last change with ⌘Z and brings it back with ⇧⌘Z", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();
    // Entering edit mode puts focus on the page, so the keys work at once.
    await waitFor(() => expect(screen.getByRole("group", { name: 'stage_label:{"page":1,"count":1}' })).toHaveFocus());

    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    const field = await screen.findByRole("textbox");
    fireEvent.change(field, { target: { value: "年度复盘" } });
    expect(screen.getByText(/pending_count:\{"count":1\}/)).toBeInTheDocument();
    const editor = screen.getByTestId("presentation-editor");
    fireEvent.keyDown(editor, { key: "z", metaKey: true });
    await waitFor(() => expect(screen.queryByText(/pending_count:\{"count":1\}/)).not.toBeInTheDocument());
    expect(screen.getByText('undo_announce:{"page":1,"name":"季度复盘"}')).toBeInTheDocument();
    fireEvent.keyDown(editor, { key: "z", metaKey: true, shiftKey: true });
    await waitFor(() => expect(screen.getByText(/pending_count:\{"count":1\}/)).toBeInTheDocument());
    expect(screen.getByText('redo_announce:{"page":1,"name":"季度复盘"}')).toBeInTheDocument();
  });

  it("discards a single change without asking, with an undo in the toast", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(screen.getByRole("button", { name: "discard" }));
    await waitFor(() => expect(screen.queryByText(/pending_count:\{"count":1\}/)).not.toBeInTheDocument());
    const call = vi.mocked(toast).mock.calls.at(-1)?.[0] as { text: string; action: { label: string; onAction: () => void } };
    expect(call).toMatchObject({ text: "discarded_one", action: { label: "undo_discard" } });
    act(() => call.action.onAction());
    expect(await screen.findByText(/pending_count:\{"count":1\}/)).toBeInTheDocument();
  });

  it("says before saving which older version the save pushes out, and has one way out in the Results panel", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck({ drops_on_save: [1] }) })] });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    // The top bar's status counts the change and says, after it, which version the save no longer keeps.
    expect(screen.getByText(/pending_count:\{"count":1\}/)).toBeInTheDocument();
    expect(screen.getByText('save_drops_versions:{"versions":"1"}')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "exit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "close_full_view" })).not.toBeInTheDocument();
  });

  it("explains a picture and offers the ways out", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: /kind_picturelabel_separatorLOGO · unsupported_badge/ }));
    // The toolbar names the selection, says why it cannot change here and how to change it.
    const group = await screen.findByRole("group", { name: /selection_group/ });
    expect(within(group).getByText("unsupported_title_picture")).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "tool_download" })).toBeInTheDocument();
    expect(screen.getByText("tool_hint_unsupported")).toBeInTheDocument();
  });

  it("Esc clears the selection first, then asks before leaving with unsaved edits", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    const onExit = renderEditor();

    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    const field = await screen.findByRole("textbox");
    fireEvent.change(field, { target: { value: "年度复盘" } });
    // Esc closes the field beside the element and keeps it selected; the next Esc clears the selection.
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
    const selected = screen.getByRole("button", { name: /kind_textlabel_separator年度复盘/ });
    await waitFor(() => expect(selected).toHaveFocus());
    expect(selected).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(selected, { key: "Escape" });
    expect(selected).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("group", { name: "page_group" })).toHaveTextContent('page_label:{"page":1}');

    fireEvent.keyDown(screen.getByTestId("presentation-editor"), { key: "Escape" });
    const guard = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog", { name: /guard_title/ }));
    fireEvent.click(within(guard).getByRole("button", { name: "guard_keep" }));
    await waitFor(() => expect(screen.queryByText("guard_title")).not.toBeInTheDocument());
    expect(onExit).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByTestId("presentation-editor"), { key: "z", metaKey: true });
    expect(screen.queryByText(/pending_count:\{"count":1\}/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "exit" }));
    await waitFor(() => expect(onExit).toHaveBeenCalledWith({ artifactId: "art_v3", close: false, page: 1 }));
  });

  it("offers the file already made from an upload before saving another copy", async () => {
    stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck({
        artifact_id: "art_up", version_no: 1, edit_mode: "new_file", new_filename: "季度复盘（已修改）.pptx",
        edited_copies: [{ artifact_id: "art_copy_v2", filename: "季度复盘（已修改）.pptx", version_no: 2, made_by: "you" }],
      }) })],
    });
    const onExit = renderEditor();

    // The line under the toolbar names the copy; the status and the save button say a save makes another file.
    expect(await screen.findByText('edited_copy_exists:{"filename":"季度复盘（已修改）.pptx"}')).toBeInTheDocument();
    expect(screen.getByText(/^editing_new_file/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "save_new_file" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "open_edited_copy" }));
    await waitFor(() => expect(onExit).toHaveBeenCalledWith({ artifactId: "art_copy_v2", pdfData: undefined, close: false, edit: true }));
  });

  it("says the AI made the copy when a helper revised the upload", async () => {
    stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck({
        artifact_id: "art_up", version_no: 1, edit_mode: "new_file", new_filename: "季度复盘（已修改）.pptx",
        edited_copies: [{ artifact_id: "art_ai_copy", filename: "季度复盘（已修改）.pptx", version_no: 1, made_by: "ai" }],
      }) })],
    });
    renderEditor();

    expect(await screen.findByText('edited_copy_exists_ai:{"filename":"季度复盘（已修改）.pptx"}')).toBeInTheDocument();
    expect(screen.queryByText(/^edited_copy_exists:/)).not.toBeInTheDocument();
  });

  it("asks before another part of the app leads away from unsaved edits, and docks waiting confirmations under the page", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    expect(screen.getByTestId("tool-confirmation-notice-slot")).toBeInTheDocument();
    const clean = vi.fn();
    expect(appNavigationAllowed("/?session=s_other", clean)).toBe(true);

    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    const proceed = vi.fn();
    expect(appNavigationAllowed("/?session=s_other", proceed)).toBe(false);
    // The guard says 「退出编辑」 and counts the changes (design §13.7).
    let guard = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog", { name: /leave_guard_title/ }));
    expect(guard).toHaveTextContent('leave_guard_body:{"count":1,"filename":"季度复盘.pptx"}');
    fireEvent.click(within(guard).getByRole("button", { name: "guard_keep" }));
    await waitFor(() => expect(screen.queryByText("leave_guard_title")).not.toBeInTheDocument());
    expect(proceed).not.toHaveBeenCalled();
    expect(screen.getByText(/pending_count:\{"count":1\}/)).toBeInTheDocument();

    expect(appNavigationAllowed("/?session=s_other", proceed)).toBe(false);
    guard = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog", { name: /leave_guard_title/ }));
    fireEvent.click(within(guard).getByRole("button", { name: "leave_guard_confirm" }));
    await waitFor(() => expect(proceed).toHaveBeenCalledTimes(1));
  });

  it("asks before Back leaves unsaved edits, and goes there only once leaving is confirmed (116 dogfood on 1.7.100)", async () => {
    const navigation = new FakeNavigation().install();
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });

    expect(navigation.move("list").defaultPrevented).toBe(true);
    let guard = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog", { name: /leave_guard_title/ }));
    expect(guard).toHaveTextContent('leave_guard_body:{"count":1,"filename":"季度复盘.pptx"}');
    fireEvent.click(within(guard).getByRole("button", { name: "guard_keep" }));
    await waitFor(() => expect(screen.queryByText("leave_guard_title")).not.toBeInTheDocument());
    expect(navigation.traverseTo).not.toHaveBeenCalled();
    expect(screen.getByText(/pending_count:\{"count":1\}/)).toBeInTheDocument();

    expect(navigation.move("list").defaultPrevented).toBe(true);
    guard = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog", { name: /leave_guard_title/ }));
    fireEvent.click(within(guard).getByRole("button", { name: "leave_guard_confirm" }));
    await waitFor(() => expect(navigation.traverseTo).toHaveBeenCalledWith("list"));
    Reflect.deleteProperty(window, "navigation");
  });

  it("references a picture with its slide in chat and stays in the editor", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    const onReferenceElement = vi.fn();
    const onExit = renderEditor(vi.fn(), onReferenceElement);

    fireEvent.click(await screen.findByRole("button", { name: /kind_picturelabel_separatorLOGO · unsupported_badge/ }));
    expect(screen.getByText("tool_hint_unsupported")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: /selection_group/ })).getByRole("button", { name: "tool_reference_item" }));
    // Like 「引用这一页」, editing goes on (design §13.7).
    expect(onReferenceElement).toHaveBeenCalledWith({
      fileId: "art_v3", filename: "季度复盘.pptx", size: 4096, referenceKind: "result",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      presentationSelection: { version: 1, artifactId: "art_v3", slideId: 256, slideIndex: 1, elementKey: "256:5", elementName: "LOGO", elementKind: "picture" },
    }, { stay: true });
    expect(onExit).not.toHaveBeenCalled();
    expect(screen.getByTestId("presentation-editor")).toBeInTheDocument();
  });

  it("on a phone lists a slide's elements in a sheet, edits in a sheet, and keeps wide tables read-only", async () => {
    narrow.value = true;
    const wide = deck();
    wide.slides[0].elements[1].rows = [[0, 1, 2, 3].map((col) => ({ text: `c${col}`, editable: true, reason: null }))];
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: wide })] });
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: 'phone_edit_page:{"page":1,"count":3}' }));
    const list = await screen.findByRole("dialog", { name: 'page_list_title:{"page":1}' });
    fireEvent.click(within(list).getByRole("button", { name: /季度复盘/ }));
    const sheet = await screen.findByRole("dialog", { name: "季度复盘" });
    fireEvent.change(within(sheet).getByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "季度复盘" })).not.toBeInTheDocument());
    expect(screen.getByText('phone_page_pending:{"count":1}')).toBeInTheDocument();
    // The save bar names the unsaved changes.
    expect(screen.getByText(/changes_dirty:\{"count":1\}/)).toBeInTheDocument();

    // A table wider than 3 columns is edited one row at a time on a phone.
    fireEvent.click(screen.getByRole("button", { name: /kind_tablelabel_separatorc0/ }));
    const table = await screen.findByRole("dialog", { name: /c0/ });
    expect(within(table).getByText('row_form_hint:{"cols":4}')).toBeInTheDocument();
    expect(within(table).queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByTestId("presentation-editor").querySelector("[data-covered]")).not.toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: 'row_label:{"row":1} · c0' }));
    fireEvent.change(within(table).getByRole("textbox", { name: "c2" }), { target: { value: "c2 new" } });
    expect(screen.getByText(/changes_dirty:\{"count":2\}/)).toBeInTheDocument();
  });
});

describe("PresentationEditor in the editor shell (PPT design §13.8, canvas Google 式排列)", () => {
  it("on a phone names the unsaved changes in the save bar and opens 修改记录 as a sheet with save inside (canvas G9)", async () => {
    narrow.value = true;
    const calls = stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })],
      "/presentation-edits": () => ({ status: 201, body: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", new_file: false } }),
    });
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: 'phone_edit_page:{"page":1,"count":3}' }));
    const list = await screen.findByRole("dialog", { name: 'page_list_title:{"page":1}' });
    fireEvent.click(within(list).getByRole("button", { name: /季度复盘/ }));
    const sheet = await screen.findByRole("dialog", { name: "季度复盘" });
    fireEvent.change(within(sheet).getByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "季度复盘" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /phone_summary_label/ }));
    const changes = await screen.findByRole("dialog", { name: /panel_changes/ });
    expect(within(changes).getByText("年度复盘")).toBeInTheDocument();
    fireEvent.click(within(changes).getByRole("button", { name: "save_version" }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith("/presentation-edits"))).toBe(true));
  });

  it("says in one sentence in 修改记录 which older versions the save pushes out (116 dogfood on 1.8.9)", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck({ drops_on_save: [1, 2] }) })] });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(screen.getByRole("button", { name: 'rail_changes_count:{"count":1}' }));
    const panel = screen.getByRole("complementary", { name: /panel_changes/ });
    // The footer was two sentences glued with a second full stop: 「…保持原样。。保存后不再保留第 5 版」.
    expect(within(panel).getByText('changes_footer_dirty_drops:{"next":4,"base":3,"versions":"1version_list_separator2"}')).toBeInTheDocument();
  });

  it("saves from the top bar, lists each change in 修改记录 and has no permanent inspector", async () => {
    const calls = stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck() }), () => ({ status: 200, body: deck({ artifact_id: "art_v4", version_no: 4 }) })],
      "/presentation-edits": () => ({ status: 201, body: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", new_file: false } }),
    });
    renderEditor();

    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.getByRole("group", { name: "page_group" })).toHaveTextContent('page_label:{"page":1}');
    fireEvent.click(hit);
    // The toolbar names the selection; the text is not on the render here, so Enter opens it beside the element.
    expect(await screen.findByRole("group", { name: /selection_group/ })).toHaveTextContent("季度复盘");
    fireEvent.keyDown(hit, { key: "Enter" });
    const field = await screen.findByRole("textbox");
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "年度复盘" } });

    expect(screen.getByText(/editing_version.* · pending_count:\{"count":1\}/)).toBeInTheDocument();
    const changes = screen.getByRole("button", { name: 'rail_changes_count:{"count":1}' });
    fireEvent.click(changes);
    const panel = screen.getByRole("complementary", { name: /panel_changes/ });
    expect(within(panel).getByText("年度复盘")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: 'change_undo_label:{"number":1}' })).toBeInTheDocument();
    expect(within(panel).getByText('changes_footer_dirty:{"next":4,"base":3}')).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "save_version" }));
    const again = await screen.findByRole("button", { name: "edit_again" });
    await waitFor(() => expect(again).toHaveFocus());
    expect(screen.getByText('saved_summary:{"count":1,"version":4,"previous":3}')).toBeInTheDocument();
    expect(calls.find((call) => call.path.endsWith("/presentation-edits"))?.body).toEqual({
      artifact_id: "art_v3",
      edits: [{ kind: "text", key: "256:2", paragraph: 0, expect: "季度复盘", text: "年度复盘" }],
    });
  });

  it.each([
    { guide: true, row: true },
    { guide: false, row: false },
  ])("after a save keeps the line under the toolbar only where one showed, so the page does not move: guide $guide (116 dogfood on 1.8.11)", async ({ guide, row }) => {
    if (guide) window.localStorage.removeItem("bowhead.presentationEdit.guideDismissed");
    stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck() }), () => ({ status: 200, body: deck({ artifact_id: "art_v4", version_no: 4 }) })],
      "/presentation-edits": () => ({ status: 201, body: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", new_file: false } }),
    });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    expect(Boolean(screen.queryByText(/^guide_text_shell:/))).toBe(guide);
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(screen.getByRole("button", { name: "save_version" }));
    await screen.findByRole("button", { name: "edit_again" });
    // The editing guide is gone; in its row, what 继续修改 and 退出编辑 do next (修改记录 is closed here).
    expect(screen.queryByText(/^guide_text_shell:/)).toBeNull();
    expect(Boolean(screen.queryByText('changes_footer_saved:{"version":4}'))).toBe(row);
  });

  it("names the newer version when 继续修改 is refused after a save, and opens it (116 dogfood on 1.7.97)", async () => {
    const latest = { artifact_id: "art_v6", version_no: 6, created_at: "2026-11-29T02:35:00Z", produced_by: "user", request_excerpt: null };
    stubServer({
      "/presentation-edit/inventory": [
        () => ({ status: 200, body: deck() }),
        () => ({ status: 409, body: { detail: { error: { code: "version_target_not_latest", latest } } } }),
      ],
      "/presentation-edits": () => ({ status: 201, body: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", new_file: false } }),
    });
    const onExit = renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(screen.getByRole("button", { name: "save_version" }));
    // Another window saved versions 5 and 6 meanwhile: the click says so instead of doing nothing.
    fireEvent.click(await screen.findByRole("button", { name: "edit_again" }));
    expect((await screen.findAllByText('not_latest_title:{"version":6}')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: 'open_latest:{"version":6}' })[0]);
    await waitFor(() => expect(onExit).toHaveBeenCalledWith(expect.objectContaining({ artifactId: "art_v6" })));
  });

  it("opens 修改记录 by itself when a newer version refuses the save, with the re-apply in the top bar", async () => {
    const latest = { artifact_id: "art_v4", version_no: 4, created_at: "2026-11-24T06:32:00Z", produced_by: "agent", request_excerpt: "把总结页改成三条要点" };
    stubServer({
      "/presentation-edit/inventory": [() => ({ status: 200, body: deck() }), () => ({ status: 200, body: deck({ artifact_id: "art_v4", version_no: 4 }) })],
      "/presentation-edits": () => ({ status: 409, body: { detail: { error: { code: "version_target_not_latest", latest } } } }),
    });
    renderEditor();
    const hit = await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    fireEvent.click(hit);
    fireEvent.keyDown(hit, { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "年度复盘" } });
    fireEvent.click(screen.getByRole("button", { name: "save_version" }));

    const panel = await screen.findByRole("complementary", { name: /panel_changes/ });
    expect(within(panel).getByText(/^conflict_agent:/)).toHaveTextContent("把总结页改成三条要点");
    await within(panel).findByText("conflict_applicable");
    expect(screen.getByText('conflict_bar:{"version":4}')).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: /^reapply/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: 'reapply:{"version":4,"count":1}' }));
    expect(await screen.findByText('reapplied:{"version":4,"count":1}')).toBeInTheDocument();
  });

  it("offers the selection's actions in the toolbar: a picture can be referenced or downloaded", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    const onReferenceElement = vi.fn();
    renderEditor(vi.fn(), onReferenceElement);
    fireEvent.click(await screen.findByRole("button", { name: /kind_picturelabel_separator/ }));
    const group = await screen.findByRole("group", { name: /selection_group/ });
    expect(within(group).getByText("unsupported_badge")).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "tool_download" })).toBeInTheDocument();
    fireEvent.click(within(group).getByRole("button", { name: "tool_reference_item" }));
    expect(onReferenceElement).toHaveBeenCalledWith(expect.objectContaining({ fileId: "art_v3" }), { stay: true });
    expect(screen.getByText("tool_hint_unsupported")).toBeInTheDocument();
  });

  it("lists the page's items in 本页内容, and Esc closes the panel back to its rail button", async () => {
    stubServer({ "/presentation-edit/inventory": [() => ({ status: 200, body: deck() })] });
    renderEditor();
    await screen.findByRole("button", { name: /kind_textlabel_separator季度复盘/ });
    const items = screen.getByRole("button", { name: "panel_items" });
    fireEvent.click(items);
    const panel = screen.getByRole("complementary", { name: /panel_items/ });
    expect(within(panel).getByRole("heading", { name: /panel_items/ })).toHaveFocus();
    expect(within(panel).getAllByRole("button").map((button) => button.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("季度复盘")]));
    fireEvent.keyDown(within(panel).getByRole("heading", { name: /panel_items/ }), { key: "Escape" });
    expect(screen.queryByRole("complementary")).toBeNull();
    await waitFor(() => expect(items).toHaveFocus());
  });
});

describe("where a chart's data opens", () => {
  const element = (key: string, box: [number, number, number, number], kind: "chart" | "text" = "text") => ({
    key, shape_id: 1, name: key, kind, box, editable: true, reason: null,
    ...(kind === "chart" ? { chart: { type: "COLUMN_CLUSTERED", categories: ["1", "2", "3", "4", "5", "6"], series: [] } } : {}),
  }) as unknown as Parameters<typeof placeChartPopover>[0];

  it("opens beside the chart below a note in the way, not over it (116 dogfood on 1.7.77)", () => {
    const chart = element("c", [0.06, 0.21, 0.49, 0.6], "chart");
    const note = element("n", [0.58, 0.21, 0.36, 0.16]);
    const spot = placeChartPopover(chart, [chart, note], 1000, 562);
    expect([spot.left, spot.top, spot.width].map(Math.round)).toEqual([562, 220, 320]);
  });

  it("opens level with the chart when nothing is beside it", () => {
    const chart = element("c", [0.06, 0.21, 0.49, 0.6], "chart");
    const spot = placeChartPopover(chart, [chart], 1000, 562);
    expect([spot.left, spot.top, spot.width].map(Math.round)).toEqual([562, 118, 320]);
  });
});

