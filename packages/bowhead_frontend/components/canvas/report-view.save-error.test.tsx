/** Report-edit autosave failures: the error bar only explains what happened and what to do, without section IDs or status codes; Copy Diagnostics stays outside the alert. */
import "@testing-library/jest-dom/vitest";

import { useState } from "react";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { patchCanvasSection } from "@/lib/canvas-pm-adapter/canvas-patch";
import type { ReportSection } from "@/lib/types";

const saveState = vi.hoisted(() => ({ saving: false, lastError: null as null | { sectionId: string; message: string; error?: unknown } }));

vi.mock("@/lib/use-debounced-sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/use-debounced-sync")>();
  return {
    ...actual,
    useDebouncedSync: (opts: Parameters<typeof actual.useDebouncedSync>[0]) => ({
      ...actual.useDebouncedSync(opts),
      lastError: saveState.lastError,
      ...(saveState.saving ? { saving: true } : {}),
    }),
  };
});

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    fetchCanvasStatus: vi.fn(async () => ({ status: "active", effectiveStatus: "active", quarantinedCount: 0 })),
    setCanvasStatus: vi.fn(),
  };
});

import { InlineEditableText } from "@/lib/canvas-pm-adapter/extensions/inline-text";

import { ReportView } from "./report-view";

vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
}));

const SECTIONS = [{ id: "sec_n1", kind: "narrative", markdown: "华东区 GMV 环比下降 8.4%。" }] as unknown as ReportSection[];
const originalFetch = globalThis.fetch;
const REQUEST_ID = "0123456789abcdef0123456789abcdef";

afterEach(() => {
  cleanup();
  saveState.lastError = null;
  saveState.saving = false;
  globalThis.fetch = originalFetch;
  document.documentElement.lang = "";
});

describe("report save failure banner", () => {
  it.each([
    ["zh-CN", "这次修改没有保存", "复制诊断"],
    ["en-US", "This change wasn't saved", "Copy diagnostics"],
    ["de-DE", "Diese Änderung wurde nicht gespeichert", "Diagnoseinformationen kopieren"],
  ] as const)("%s: no section id or status code, Copy diagnostics outside the alert", async (locale, text, copy) => {
    document.documentElement.lang = locale;
    globalThis.fetch = vi.fn(async () => new Response("<html>oops</html>", { status: 500, headers: { "x-request-id": REQUEST_ID } })) as typeof fetch;
    const failed = await patchCanvasSection("cv_1", "sec_n1", { markdown: "changed" }, 3);
    expect(failed.ok).toBe(false);
    if (failed.ok || failed.status !== "error") throw new Error("expected a save error");
    saveState.lastError = { sectionId: "sec_n1", message: failed.message, error: failed.error };

    renderIntl(<ReportView sections={SECTIONS} canvasId="cv_1" canEdit isEditMode />, { locale });

    const alert = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(".canvas-report-alert--error");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(text);
    expect(alert.textContent).not.toMatch(/500|sec_n1|HTTP|patch section|保存失败 \(/);
    const button = screen.getByRole("button", { name: copy });
    expect(alert.contains(button)).toBe(false);
  });
});

 describe("report reading lifecycle", () => {
  it("protects pending-only inline input before blur and releases protection after reverting", async () => {
    const changed = vi.fn();
    renderIntl(<><ReportView sections={SECTIONS} canvasId="cv_1" canEdit isEditMode />
      <InlineEditableText value="Original" isEditMode onChange={changed} /></>);
    const input = await screen.findByText("Original");
    input.textContent = "Pending change";
    fireEvent.input(input);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    expect(input).toHaveTextContent("Pending change");
    expect(changed).not.toHaveBeenCalled();
    input.textContent = "Original";
    fireEvent.input(input);
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
  });
  it("exposes a named reading document and switches back to editor semantics", async () => {
    function Harness() {
      const [editing, setEditing] = useState(false);
      return <><button onClick={() => setEditing((value) => !value)}>Start editing</button><ReportView sections={SECTIONS} canvasId="cv_1" canEdit isEditMode={editing} /></>;
    }
    renderIntl(<Harness />);
    const document = await screen.findByRole("document");
    expect(document).toHaveAccessibleName();
    expect(document).toHaveAttribute("contenteditable", "false");
    fireEvent.click(screen.getByRole("button", { name: "Start editing" }));
    await waitFor(() => expect(document).toHaveAttribute("role", "textbox"));
    expect(document).toHaveAccessibleName();
    fireEvent.click(screen.getByRole("button", { name: "Start editing" }));
    await waitFor(() => expect(document).toHaveAttribute("role", "document"));
    expect(document).not.toHaveAttribute("aria-multiline");
  });
  it("keeps the cursor where it was after an autosave writes back only a new revision", async () => {
    const twoSections = [
      { id: "sec_n1", kind: "narrative", markdown: "华东区 GMV 环比下降 8.4%。", rev: 3 },
      { id: "sec_n2", kind: "narrative", markdown: "华南区保持增长。", rev: 5 },
    ] as unknown as ReportSection[];
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      new Response(JSON.stringify(init?.method === "PATCH" ? { rev: 4 } : {}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    let setSections: (next: ReportSection[]) => void = () => {};
    function Harness() {
      const [sections, update] = useState(twoSections);
      setSections = update;
      return <ReportView sections={sections} canvasId="cv_1" canEdit isEditMode />;
    }
    renderIntl(<Harness />);
    const editor = await waitFor(() => {
      const found = (document.querySelector('[aria-label="报告编辑器"]') as (HTMLElement & { editor?: Editor }) | null)?.editor;
      expect(found).toBeTruthy();
      return found!;
    });
    let end = -1;
    editor.state.doc.descendants((node, pos) => {
      if (end < 0 && node.isText && node.text?.endsWith("8.4%。")) end = pos + node.text.length;
    });
    act(() => {
      editor.commands.setTextSelection(end);
      editor.commands.insertContent("X");
    });
    expect(editor.state.selection.from).toBe(end + 1);
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true);
      // Saved and clean: leaving the page is no longer protected.
      const unload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(false);
    }, { timeout: 3000 });

    // The store echoes the save: same text, new revision.
    act(() => setSections([{ ...twoSections[0], markdown: "华东区 GMV 环比下降 8.4%。X", rev: 4 } as ReportSection, twoSections[1]]));
    await act(async () => { await Promise.resolve(); });

    expect(editor.state.selection.from).toBe(end + 1);
    expect(editor.state.doc.textContent).toContain("8.4%。X华南区");
  });
  it("protects an in-flight save even when no dirty section remains", () => {
    saveState.saving = true;
    renderIntl(<ReportView sections={SECTIONS} canvasId="cv_1" canEdit isEditMode />);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });
});
