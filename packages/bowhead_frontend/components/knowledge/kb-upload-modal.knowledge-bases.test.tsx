// Knowledge bases: the upload dialog's "Add to" target (PRD §4.7, mockup ⑧). The target's home sets scope/scope_id and
// `knowledge_base_id` is sent on single files, ZIPs and Google Drive imports.
import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zhMessages from "@/messages/zh-CN.json";

import { SPACES_FIXTURE, directoryFixture } from "./bases/kb-target-picker.fixtures";

const mocks = vi.hoisted(() => ({
  googleWorkspace: false,
  directory: null as ReturnType<typeof directoryFixture> | null,
  directoryError: null as Error | null,
  refresh: vi.fn(),
  notify: vi.fn(),
  pickDriveFiles: vi.fn(),
  importKbFromGoogleDrive: vi.fn(),
  docTypes: [] as Array<{ doc_type_id: string; name: string; fields: unknown[] }>,
}));

vi.mock("./use-kb-me", () => ({
  useKbMeState: () => ({ me: { user_id: "u_1", team_id: "team_1", is_team_admin: false, workspace_id: "ws_1" }, status: "ready", retry: vi.fn() }),
}));
vi.mock("@/lib/use-space", () => ({
  useSpaceSelection: () => ({ items: SPACES_FIXTURE, activeId: "ws_1", loading: false, error: null, setActiveId: () => {}, refresh: () => {} }),
}));
vi.mock("@/lib/kb-capabilities-api", () => ({ fetchKbCapabilities: () => Promise.resolve(null) }));
vi.mock("@/lib/kb-ingestion-readiness", () => ({ useKbIngestionReadiness: () => ({ state: "ready", retry: vi.fn() }) }));
vi.mock("@/lib/kb-knowledge-tables-api", () => ({ listKnowledgeTables: () => Promise.resolve(mocks.docTypes) }));
vi.mock("@/lib/auth/auth-session-context", () => ({
  useOptionalAuthSession: () => ({ me: { capabilities: { google_workspace: mocks.googleWorkspace } } }),
}));
vi.mock("./bases/use-knowledge-bases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bases/use-knowledge-bases")>()),
  useKnowledgeBaseDirectory: () => ({
    directory: mocks.directory,
    loading: false,
    error: mocks.directoryError,
    refresh: mocks.refresh,
  }),
}));
vi.mock("@/lib/knowledge-bases-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/knowledge-bases-api")>()),
  notifyKnowledgeBasesChanged: mocks.notify,
}));
vi.mock("@/lib/google-picker", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-picker")>()),
  prepareGooglePicker: () => Promise.resolve(),
  pickDriveFiles: mocks.pickDriveFiles,
}));
vi.mock("@/lib/kb-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/kb-api")>()),
  importKbFromGoogleDrive: mocks.importKbFromGoogleDrive,
}));

import { KbUploadModal } from "./kb-upload-modal";

class MockXhr {
  static instances: MockXhr[] = [];
  upload: { onprogress?: (e: ProgressEvent) => void; onload?: () => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  ontimeout?: () => void;
  status = 0;
  responseText = "";
  body: FormData | null = null;
  constructor() { MockXhr.instances.push(this); }
  open() {}
  setRequestHeader() {}
  send(body: FormData) { this.body = body; }
  abort() { this.onabort?.(); }
}

function renderModal(props: { defaultKnowledgeBaseId?: string | null } = {}) {
  const onClose = vi.fn();
  const onUploaded = vi.fn();
  render(
    <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
      <KbUploadModal defaultKnowledgeBaseId={props.defaultKnowledgeBaseId} onClose={onClose} onUploaded={onUploaded} />
    </NextIntlClientProvider>,
  );
  return { onClose, onUploaded };
}

/** The dropzone's hidden file input (FileDropzone owns it). */
function fileInput(): HTMLInputElement {
  return screen.getByTestId<HTMLInputElement>("kb-upload-file-input");
}

function pick(name: string) {
  fireEvent.change(fileInput(), { target: { files: [new File([new Uint8Array(100)], name)] } });
}

async function submit() {
  await act(async () => { fireEvent.click(screen.getByTestId("kb-upload-submit")); });
  return MockXhr.instances[MockXhr.instances.length - 1];
}

const checked = (id: string) => screen.getByTestId(`kb-target-${id}`).getAttribute("aria-checked") === "true";

beforeEach(() => {
  mocks.googleWorkspace = false;
  mocks.directory = directoryFixture();
  mocks.directoryError = null;
  mocks.docTypes = [];
  mocks.notify.mockReset();
  mocks.pickDriveFiles.mockReset();
  mocks.importKbFromGoogleDrive.mockReset();
  MockXhr.instances = [];
  vi.stubGlobal("XMLHttpRequest", MockXhr);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("KbUploadModal · Add to", () => {
  it("offers 添加到 with the grouped target picker", () => {
    renderModal();
    expect(screen.getByRole("radiogroup", { name: "添加到" })).toBeInTheDocument();
    expect(screen.getByTestId("kb-target-kb_policy")).toBeDisabled();
    expect(screen.getByTestId("kb-target-kb_policy")).toHaveTextContent("请联系所有者王蕾");
  });

  it("defaults to the knowledge base you are in when you can add to it", () => {
    renderModal({ defaultKnowledgeBaseId: "kb_ops" });
    expect(checked("kb_ops")).toBe(true);
  });

  it("falls back to the current Space's default, then My knowledge", () => {
    renderModal({ defaultKnowledgeBaseId: "kb_contracts" });
    expect(checked("kb_space")).toBe(true);
    cleanup();
    mocks.directory = directoryFixture({ spaceDefaultEditable: false });
    renderModal();
    expect(checked("kb_my")).toBe(true);
  });

  it("sends the target's home and knowledge_base_id for a single file, names it in the subtitle and refreshes readers", async () => {
    const { onUploaded } = renderModal({ defaultKnowledgeBaseId: "kb_ops" });
    pick("开店检查清单.pdf");
    const xhr = await submit();
    expect(xhr.body?.get("scope")).toBe("space");
    expect(xhr.body?.get("scope_id")).toBe("ws_1");
    expect(xhr.body?.get("knowledge_base_id")).toBe("kb_ops");
    expect(screen.getByTestId("kb-upload-subtitle")).toHaveTextContent("上传到：门店运营手册");
    await act(async () => {
      xhr.status = 200;
      xhr.responseText = JSON.stringify({ file_id: "kbf_9", filename: "开店检查清单.pdf" });
      xhr.onload?.();
    });
    expect(onUploaded).toHaveBeenCalledWith(expect.objectContaining({ file_id: "kbf_9" }));
    expect(mocks.notify).toHaveBeenCalledOnce();
  });

  it("follows the chosen target's home: My knowledge uploads as personal", async () => {
    renderModal();
    fireEvent.click(screen.getByTestId("kb-target-kb_comp"));
    pick("竞品.pdf");
    const xhr = await submit();
    expect(xhr.body?.get("scope")).toBe("personal");
    expect(xhr.body?.get("scope_id")).toBe("u_1");
    expect(xhr.body?.get("knowledge_base_id")).toBe("kb_comp");
  });

  it("sends knowledge_base_id with a ZIP", async () => {
    renderModal({ defaultKnowledgeBaseId: "kb_ops" });
    pick("batch.zip");
    const xhr = await submit();
    expect(xhr.body?.get("knowledge_base_id")).toBe("kb_ops");
    await act(async () => {
      xhr.status = 200;
      xhr.responseText = JSON.stringify({
        uploaded: [{ file_id: "kb_1", filename: "a.txt", parse_status: "done", scope: "space" }],
        skipped: [], total_entries: 1, bundle_filename: "batch.zip", bundle_artifact_id: "art_1",
      });
      xhr.onload?.();
    });
    expect(screen.getByTestId("kb-bundle-summary")).toBeInTheDocument();
    expect(mocks.notify).toHaveBeenCalledOnce();
  });

  it("imports from Google Drive into the target knowledge base", async () => {
    mocks.googleWorkspace = true;
    mocks.pickDriveFiles.mockResolvedValue([{ id: "doc1", name: "季度报告", mimeType: "application/vnd.google-apps.document", url: "u1" }]);
    mocks.importKbFromGoogleDrive.mockResolvedValue([{ file_id: "doc1", name: "季度报告.docx", ok: true, kb_file_id: "kbf_1" }]);
    renderModal({ defaultKnowledgeBaseId: "kb_ops" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: zhMessages.google_drive.kb_import_entry })); });
    await screen.findByTestId("kb-google-drive-results");
    expect(mocks.importKbFromGoogleDrive).toHaveBeenCalledWith(["doc1"], { scope: "space", scope_id: "ws_1", knowledge_base_id: "kb_ops" });
    expect(mocks.notify).toHaveBeenCalledOnce();
  });

  it("links to Add from Files with the target preselected", () => {
    renderModal({ defaultKnowledgeBaseId: "kb_ops" });
    expect(screen.getByRole("link", { name: "「文件」" })).toHaveAttribute("href", "/files/?add_to_kb=kb_ops");
  });

  it("explains a directory that did not load and blocks the upload until it does", () => {
    mocks.directory = null;
    mocks.directoryError = new Error("boom");
    renderModal();
    expect(screen.getByTestId("kb-upload-target-error")).toHaveTextContent(zhMessages.knowledge_bases.upload.directory_failed);
    fireEvent.click(screen.getByRole("button", { name: zhMessages.knowledge_bases.common.retry }));
    expect(mocks.refresh).toHaveBeenCalled();
    pick("a.pdf");
    expect(screen.getByTestId("kb-upload-submit")).toBeDisabled();
  });
});

describe("KbUploadModal · extraction table link", () => {
  const spreadsheetLink = async () => {
    mocks.docTypes = [{ doc_type_id: "dt_1", name: "合同", fields: [] }];
    renderModal();
    await act(async () => { await Promise.resolve(); });
    pick("台账.xlsx");
    return (await screen.findByText(zhMessages.knowledge_base.upload_modal.manage_link)).getAttribute("href");
  };

  it("points to the Extraction tables tab (Q1)", async () => {
    expect(await spreadsheetLink()).toBe("/knowledge/extraction-tables/");
  });
});
