/**
 * The canvas export task and its global toast (audit README §7 "Global toast", spike C17): every former ExportToast
 * branch, Retry and default-theme retry, diagnostics, the export history link, closing to stop following, one toast per
 * canvas, and a task that outlives the page that started it.
 */
import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { chartStyleExportThemeFixture } from "@/__tests__/chart-style-export-fixture";
import { ExportHistoryParam } from "@/components/canvas/export-ui";
import { ToastContainer } from "@/components/chat/toast-container";
import { normalizeExportJobDTO, type ExportJobDTO, type StartExportJobV2Input } from "@/lib/api";
import { HttpStatusError, ApiError } from "@/lib/api-client";
import { _clearAllToasts, useToasts } from "@/lib/use-toast";
import de from "@/messages/de-DE.json";
import en from "@/messages/en-US.json";
import zh from "@/messages/zh-CN.json";
import {
  EXPORT_POLL_INTERVAL_MS,
  EXPORT_POLL_MAX,
  _resetCanvasExports,
  useCanvasExport,
} from "./use-canvas-export";

const apiMocks = vi.hoisted(() => ({
  fetchExportJob: vi.fn(),
  fetchExportJobV2: vi.fn(),
  startExportJob: vi.fn(),
  startExportJobV2: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => ({ ...(await orig<Record<string, unknown>>()), ...apiMocks }));
// Internal toast links render through AppLink, which needs the app router.
const appRouter = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => appRouter,
}));

const CATALOGS = { "zh-CN": zh, "en-US": en, "de-DE": de } as const;
type Locale = keyof typeof CATALOGS;

const page = vi.hoisted(() => ({
  ctl: null as null | ReturnType<typeof useCanvasExport>,
  setStarterMounted: null as null | ((mounted: boolean) => void),
}));

function Starter({ canvasId }: { canvasId?: string | null }) {
  const ctl = useCanvasExport(canvasId);
  page.ctl = ctl;
  return <output data-testid="export-busy">{ctl.busy ? "busy" : "idle"}</output>;
}

/** Toasts in the store; a closed toast's node lingers in the DOM for its exit animation. */
function ToastCount() {
  return <output data-testid="toast-count">{useToasts().length}</output>;
}

/** The toast container stays mounted (as in the app shell) while the page that starts the export can unmount. */
function Harness({ canvasId }: { canvasId?: string | null }) {
  const [mounted, setMounted] = useState(true);
  page.setStarterMounted = setMounted;
  return (
    <>
      <ToastContainer />
      <ToastCount />
      {mounted ? <Starter canvasId={canvasId} /> : null}
    </>
  );
}

function renderExport(opts: { locale?: Locale; canvasId?: string | null } = {}) {
  return renderIntl(<Harness canvasId={opts.canvasId} />, { locale: opts.locale ?? "zh-CN" });
}

function ctl() {
  if (!page.ctl) throw new Error("the export hook is not mounted");
  return page.ctl;
}

function job(overrides: Partial<ExportJobDTO> = {}): ExportJobDTO {
  return {
    jobId: "exp_1",
    canvasId: "cv_1",
    contractVersion: 3,
    fmt: "pdf",
    status: "done",
    url: "/api/v1/files/art_1",
    artifactId: "art_1",
    filename: "报告.pdf",
    size: 2048,
    error: null,
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-11-30T00:00:01Z",
    ...overrides,
  };
}

const V2_REQUEST: StartExportJobV2Input = {
  format: "pdf",
  profile: "full_report",
  locale: "zh-CN",
  timezone: "Asia/Singapore",
  expected_projection_token: `sha256:${"a".repeat(64)}`,
  expected_surface_token: `sha256:${"b".repeat(64)}`,
  client_surface_receipt_sha256: `sha256:${"c".repeat(64)}`,
  client_visual_receipts: [],
  theme: chartStyleExportThemeFixture(),
  include_appendix: true,
};

const REQUEST_ID = "0123456789abcdef0123456789abcdef";
const httpFailure = (status: number) =>
  new HttpStatusError("start export", new Response(null, { status, headers: { "x-request-id": REQUEST_ID } }));
/** Same shape as Gateway `_export_v2_error`: detail = { code, message, retryable, context }. */
function v2Failure(status: number, code: string, retryable: boolean): ApiError {
  const body = { detail: { code, message: "服务端原话", retryable, context: {} } };
  return new ApiError(status, "服务端原话", { body, code, requestId: REQUEST_ID });
}

/** Let mocked requests settle. Fake timers stop `waitFor`, so tests assert after flushing instead. */
async function flush() {
  await act(async () => {
    for (let tick = 0; tick < 10; tick++) await Promise.resolve();
  });
}

async function startExport(...args: Parameters<ReturnType<typeof useCanvasExport>["start"]>) {
  act(() => {
    void ctl().start(...args);
  });
  await flush();
}

async function click(element: HTMLElement) {
  act(() => {
    fireEvent.click(element);
  });
  await flush();
}

const toastCount = () => screen.getByTestId("toast-count").textContent;

async function advancePolls(count: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(EXPORT_POLL_INTERVAL_MS * count);
  });
}

const toastOf = (kind: "info" | "success" | "error" | "warning") => screen.getByTestId(`toast-${kind}`);
const titleOf = (node: HTMLElement) => node.querySelector(".ui-toast__title")?.textContent;
const descriptionOf = (node: HTMLElement) => node.querySelector(".ui-toast__description")?.textContent ?? "";
const buttonNames = (node: HTMLElement) =>
  within(node).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  for (const mock of Object.values(apiMocks)) mock.mockReset();
  apiMocks.startExportJob.mockRejectedValue(new Error("unexpected start"));
  apiMocks.startExportJobV2.mockRejectedValue(new Error("unexpected V2 start"));
  window.history.replaceState({}, "", "/s/s_1/?report=1");
});

afterEach(() => {
  cleanup();
  appRouter.push.mockReset();
  appRouter.replace.mockReset();
  _resetCanvasExports();
  _clearAllToasts();
  vi.useRealTimers();
  page.ctl = null;
  delete window.__BOWHEAD_BASE_PATH__;
});

describe("export task toast: running and done", () => {
  it("shows a running task, then the file with a Download link, and frees the export button", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "queued", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockResolvedValueOnce(job());
    renderExport();

    await startExport("cv_1", "pdf");

    const running = toastOf("info");
    expect(titleOf(running)).toBe("正在导出 PDF…");
    expect(descriptionOf(running)).toBe(zh.export_ui.running_sub);
    expect(running.querySelector(".ui-toast__progress")).not.toBeNull();
    // The format badge, as the export menu and history show it.
    expect(running.querySelector(".ui-toast__icon .rc-fmt-ico")?.textContent).toBe("PDF");
    expect(buttonNames(running)).toEqual(["关闭"]);
    expect(screen.getByTestId("export-busy").textContent).toBe("busy");

    await advancePolls(1);

    const done = toastOf("success");
    expect(done.getAttribute("data-toast-id")).toBe(running.getAttribute("data-toast-id"));
    expect(titleOf(done)).toBe("PDF 已就绪");
    expect(descriptionOf(done)).toBe("报告.pdf · 2 KB");
    expect(done.querySelector(".ui-toast__progress")).toBeNull();
    const download = within(done).getByRole("link", { name: /下载/ });
    expect(download.getAttribute("href")).toBe("/api/v1/files/art_1");
    expect(download.getAttribute("target")).toBe("_blank");
    expect(within(done).queryByRole("button", { name: zh.export_ui.regenerate })).toBeNull();
    expect(screen.getByTestId("export-busy").textContent).toBe("idle");
    expect(ctl().state.job?.status).toBe("done");

    await click(download);
    expect(toastCount()).toBe("0");
    expect(ctl().state.job).toBeNull();
  });

  it("warns about a legacy export and offers Regenerate, which restarts the same toast", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ contractVersion: 1, fmt: "pptx", filename: "report.pptx" }));
    renderExport();

    await startExport("cv_1", "pptx");

    const done = toastOf("success");
    expect(descriptionOf(done)).toContain("旧版导出，可能包含过时的可信性表述");
    expect(within(done).getByRole("link", { name: /下载/ })).toBeTruthy();
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));

    await click(within(done).getByRole("button", { name: zh.export_ui.regenerate }));

    expect(apiMocks.startExportJob).toHaveBeenCalledTimes(2);
    expect(apiMocks.startExportJob.mock.calls[1]).toEqual(["cv_1", "pptx", undefined]);
    const running = toastOf("info");
    expect(running.getAttribute("data-toast-id")).toBe(done.getAttribute("data-toast-id"));
    expect(titleOf(running)).toBe("正在导出 PPTX…");
  });

  it("does not poll a V2 job that starts already done with copy contract 3", async () => {
    apiMocks.startExportJobV2.mockResolvedValueOnce(job());
    renderExport();

    await startExport("cv_1", "pdf", undefined, V2_REQUEST, "done-key");

    expect(ctl().state.job?.contractVersion).toBe(3);
    expect(titleOf(toastOf("success"))).toBe("PDF 已就绪");
    await advancePolls(2);
    expect(apiMocks.fetchExportJob).not.toHaveBeenCalled();
    expect(apiMocks.fetchExportJobV2).not.toHaveBeenCalled();
  });

  it("sends the prepared surface receipt to the plural V2 endpoint", async () => {
    apiMocks.startExportJobV2.mockResolvedValueOnce(job());
    renderExport();

    await startExport("cv_1", "pdf", undefined, V2_REQUEST, "canvas-export-test");

    expect(apiMocks.startExportJobV2).toHaveBeenCalledWith("cv_1", V2_REQUEST, "canvas-export-test");
    expect(apiMocks.startExportJob).not.toHaveBeenCalled();
  });
});

describe("export task toast: a failed job", () => {
  it("gives the job's reason and Retry, which runs the export again in the same toast", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "failed", url: null, artifactId: null, error: "renderer exploded" }));
    renderExport();

    await startExport("cv_1", "pdf");

    const failed = toastOf("error");
    expect(titleOf(failed)).toBe("PDF 导出失败");
    expect(descriptionOf(failed)).toBe("renderer exploded");
    expect(buttonNames(failed)).toEqual([zh.export_ui.retry, "关闭"]);
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));

    await click(within(failed).getByRole("button", { name: zh.export_ui.retry }));

    expect(apiMocks.startExportJob.mock.calls).toEqual([
      ["cv_1", "pdf", undefined],
      ["cv_1", "pdf", undefined],
    ]);
    // A kind change moves the same toast between the live regions (the old node exits over 180 ms).
    expect(toastCount()).toBe("1");
    expect(toastOf("info").getAttribute("data-toast-id")).toBe(failed.getAttribute("data-toast-id"));
  });

  it.each([
    ["failed", null],
    ["canceled", null],
  ] as const)("a %s job without a reason uses the generic failure", async (status, error) => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status, url: null, artifactId: null, error }));
    renderExport();

    await startExport("cv_1", "docx");

    const failed = toastOf("error");
    expect(titleOf(failed)).toBe("DOCX 导出失败");
    expect(descriptionOf(failed)).toBe(zh.export_ui.failed_generic);
    expect(buttonNames(failed)).toEqual([zh.export_ui.retry, "关闭"]);
  });

  it.each([
    ["en-US", en.export_ui.job_failed_interrupted],
    ["zh-CN", zh.export_ui.job_failed_interrupted],
  ] as const)("words a failure code in the interface language (%s)", async (locale, message) => {
    // 116 (English UI): the server stored Chinese failure text and the toast showed it verbatim.
    apiMocks.startExportJob.mockResolvedValueOnce(
      job({ status: "failed", url: null, artifactId: null, error: null, errorCode: "worker_lost" }),
    );
    renderExport({ locale });

    await startExport("cv_1", "pdf");

    expect(descriptionOf(toastOf("error"))).toBe(message);
  });

  it.each([
    ["en-US", en.export_ui.job_failed_empty],
    ["zh-CN", zh.export_ui.job_failed_empty],
  ] as const)("words a legacy job's failure code instead of raw runtime text (%s)", async (locale, message) => {
    // English run audit follow-up: legacy jobs stored "canvas is empty" and similar raw text, shown verbatim.
    apiMocks.startExportJob.mockResolvedValueOnce(
      job({ status: "failed", url: null, artifactId: null, error: null, errorCode: "report_empty" }),
    );
    renderExport({ locale });

    await startExport("cv_1", "pdf");

    expect(descriptionOf(toastOf("error"))).toBe(message);
  });

  it("a code without a specific cause uses the generic failure", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(
      job({ status: "failed", url: null, artifactId: null, error: null, errorCode: "renderer_failed" }),
    );
    renderExport({ locale: "en-US" });

    await startExport("cv_1", "pdf");

    expect(descriptionOf(toastOf("error"))).toBe(en.export_ui.failed_generic);
  });

  it("an unrecognized job status shows the generic localized failure", async () => {
    const paused = normalizeExportJobDTO({ job_id: "job_1", canvas_id: "cv_1", fmt: "pdf", status: "paused" });
    apiMocks.startExportJob.mockResolvedValueOnce(paused);
    renderExport({ locale: "en-US" });

    await startExport("cv_1", "pdf");

    const failed = toastOf("error");
    expect(failed.textContent).not.toMatch(/Unknown export status|paused/);
    expect(within(failed).getByRole("button", { name: en.export_ui.retry })).toBeTruthy();
  });

  it("a PPTX with a template also offers the default theme, which exports without the template", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ fmt: "pptx", status: "failed", url: null, artifactId: null, error: "模板渲染失败" }));
    renderExport();

    await startExport("cv_1", "pptx", { mode: "clone", template_artifact_id: "art_user_template" });

    const failed = toastOf("error");
    expect(buttonNames(failed)).toEqual([zh.export_ui.retry, zh.export_ui.retry_default_theme, "关闭"]);
    apiMocks.startExportJob.mockResolvedValueOnce(job({ fmt: "pptx", status: "running", url: null, artifactId: null }));

    await click(within(failed).getByRole("button", { name: zh.export_ui.retry_default_theme }));

    expect(apiMocks.startExportJob.mock.calls[1]).toEqual(["cv_1", "pptx", { mode: "default" }]);
    expect(ctl().state.lastArgs?.opts).toEqual({ mode: "default" });
  });

  it("the page's retryWithDefaultTheme drops the template artifact too", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ fmt: "pptx", status: "failed", url: null, artifactId: null }));
    renderExport();
    await startExport("cv_1", "pptx", { mode: "clone", template_artifact_id: "art_user_template" });

    act(() => ctl().retryWithDefaultTheme());
    await flush();

    expect(apiMocks.startExportJob).toHaveBeenCalledTimes(2);
    expect(apiMocks.startExportJob.mock.calls[1]).toEqual(["cv_1", "pptx", { mode: "default" }]);
  });
});

describe("export task toast: the export did not start", () => {
  it.each([
    ["zh-CN", "导出没有开始", "复制诊断"],
    ["en-US", "The export didn't start", "Copy diagnostics"],
    ["de-DE", "Der Export wurde nicht gestartet", "Diagnoseinformationen kopieren"],
  ] as const)("%s: localized reason, no status code, Copy diagnostics outside the title and description", async (locale, text, copy) => {
    apiMocks.startExportJob.mockRejectedValueOnce(httpFailure(500));
    renderExport({ locale });

    await startExport("cv_1", "pdf");

    const failed = toastOf("error");
    expect(descriptionOf(failed)).toContain(text);
    expect(descriptionOf(failed)).toContain(CATALOGS[locale].export_ui.start_retry_hint);
    expect(failed.textContent).not.toMatch(/start export|\b500\b/);
    const button = within(failed).getByRole("button", { name: copy });
    for (const line of failed.querySelectorAll(".ui-toast__title, .ui-toast__description")) {
      expect(line.contains(button)).toBe(false);
    }
    expect(within(failed).getByRole("button", { name: CATALOGS[locale].export_ui.retry })).toBeTruthy();
  });

  it("Retry after a start failure reuses the idempotency key", async () => {
    apiMocks.startExportJobV2.mockRejectedValueOnce(httpFailure(503));
    renderExport();
    await startExport("cv_1", "pdf", undefined, V2_REQUEST);
    const firstKey = apiMocks.startExportJobV2.mock.calls[0][2];
    expect(firstKey).toMatch(/^canvas-export-/);
    apiMocks.startExportJobV2.mockResolvedValueOnce(job());

    await click(within(toastOf("error")).getByRole("button", { name: zh.export_ui.retry }));

    expect(apiMocks.startExportJobV2).toHaveBeenCalledTimes(2);
    expect(apiMocks.startExportJobV2.mock.calls[1]).toEqual(["cv_1", V2_REQUEST, firstKey]);
    expect(titleOf(toastOf("success"))).toBe("PDF 已就绪");
  });

  // Exporting again from the same page sends what it still shows (116, 1.8.9: a theme changed in another window kept
  // failing until the page was refreshed), so the copy asks for a refresh and Retry is not offered.
  it.each(["zh-CN", "en-US", "de-DE"] as const)("%s: a page that no longer shows the saved report asks for a refresh and offers no Retry", async (locale) => {
    apiMocks.startExportJob.mockRejectedValueOnce(v2Failure(409, "surface_projection_conflict", true));
    renderExport({ locale });

    await startExport("cv_1", "pdf");

    const failed = toastOf("error");
    expect(descriptionOf(failed)).toBe(CATALOGS[locale].export_ui.start_failed_page_stale);
    expect(within(failed).queryByRole("button", { name: CATALOGS[locale].export_ui.retry })).toBeNull();
  });

  it.each(["zh-CN", "en-US", "de-DE"] as const)("%s: a missing referenced file is not described as a permission problem", async (locale) => {
    apiMocks.startExportJob.mockRejectedValueOnce(v2Failure(403, "asset_missing_or_forbidden", false));
    renderExport({ locale });

    await startExport("cv_1", "pdf");

    const failed = toastOf("error");
    expect(descriptionOf(failed)).toContain(CATALOGS[locale].export_ui.start_failed_asset_missing);
    expect(descriptionOf(failed)).not.toContain(CATALOGS[locale].export_ui.start_failed_forbidden);
    expect(within(failed).queryByRole("button", { name: CATALOGS[locale].export_ui.retry })).toBeNull();
  });

  it("a full queue says wait a few minutes and keeps Retry", async () => {
    apiMocks.startExportJob.mockRejectedValueOnce(v2Failure(429, "export_capacity_exceeded", true));
    renderExport();

    await startExport("cv_1", "pdf");

    const failed = toastOf("error");
    expect(descriptionOf(failed)).toBe(`${zh.export_ui.start_failed_capacity} ${zh.export_ui.start_retry_hint}`);
    expect(within(failed).getByRole("button", { name: zh.export_ui.retry })).toBeTruthy();
  });
});

describe("export task toast: polling gives up", () => {
  it("describes the deadline as background processing and links to the starting page's export history", async () => {
    window.history.replaceState({}, "", "/s/s_1/?report=1&export=pdf");
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockImplementation(async () => job({ status: "running", url: null, artifactId: null }));
    renderExport();
    await startExport("cv_1", "pdf");
    window.history.replaceState({}, "", "/reports/");

    await advancePolls(EXPORT_POLL_MAX);

    expect(apiMocks.fetchExportJob).toHaveBeenCalledTimes(EXPORT_POLL_MAX);
    const warning = toastOf("warning");
    expect(titleOf(warning)).toBe("仍在后台处理");
    expect(descriptionOf(warning)).toBe(zh.export_ui.timeout_sub);
    expect(warning.textContent).not.toMatch(/超时/);
    const link = within(warning).getByRole("link", { name: zh.export_ui.open_history });
    // The one-time `export=` intent is not replayed by the link.
    expect(link.getAttribute("href")).toBe("/s/s_1/?report=1&exports=cv_1");
    expect(link.getAttribute("target")).toBeNull();
    expect(screen.getByTestId("export-busy").textContent).toBe("idle");
  });

  it("opens the export history in place when the link is pressed on the page that started the export", async () => {
    window.history.replaceState({}, "", "/reports/?q=x");
    const onOpen = vi.fn();
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockImplementation(async () => job({ status: "running", url: null, artifactId: null }));
    renderIntl(
      <>
        <Harness />
        <ExportHistoryParam onOpen={onOpen} />
      </>,
      { locale: "zh-CN" },
    );
    await startExport("cv_3", "pdf");
    await advancePolls(EXPORT_POLL_MAX);

    const link = within(toastOf("warning")).getByRole("link", { name: zh.export_ui.open_history });
    expect(link.getAttribute("href")).toBe("/reports/?q=x&exports=cv_3");
    await click(link);

    expect(onOpen).toHaveBeenCalledExactlyOnceWith("cv_3");
    expect(appRouter.push).not.toHaveBeenCalled();
    expect(`${window.location.pathname}${window.location.search}`).toBe("/reports/?q=x");
    expect(toastCount()).toBe("0");
  });

  it("navigates back to the starting page when the history link is pressed anywhere else", async () => {
    window.history.replaceState({}, "", "/s/s_1/?report=1");
    const onOpen = vi.fn();
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockImplementation(async () => job({ status: "running", url: null, artifactId: null }));
    renderIntl(
      <>
        <Harness />
        <ExportHistoryParam onOpen={onOpen} />
      </>,
      { locale: "zh-CN" },
    );
    await startExport("cv_4", "pdf");
    window.history.replaceState({}, "", "/reports/");
    await advancePolls(EXPORT_POLL_MAX);

    await click(within(toastOf("warning")).getByRole("link", { name: zh.export_ui.open_history }));

    expect(onOpen).not.toHaveBeenCalled();
    expect(appRouter.push).toHaveBeenCalledWith("/s/s_1/?report=1&exports=cv_4");
  });

  it("keeps the deployment prefix on the history link", async () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    window.history.replaceState({}, "", "/bowhead/reports/?q=x");
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockImplementation(async () => job({ status: "running", url: null, artifactId: null }));
    renderExport();
    await startExport("cv_9", "pdf");

    await advancePolls(EXPORT_POLL_MAX);

    const link = within(toastOf("warning")).getByRole("link", { name: zh.export_ui.open_history });
    expect(link.getAttribute("href")).toBe("/bowhead/reports/?q=x&exports=cv_9");
  });
});

describe("export task lifecycle", () => {
  it("closing the toast stops following the export; the server job is not cancelled", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockImplementation(async () => job({ status: "running", url: null, artifactId: null }));
    renderExport();
    await startExport("cv_1", "pdf");
    await advancePolls(3);
    expect(apiMocks.fetchExportJob).toHaveBeenCalledTimes(3);

    await click(within(toastOf("info")).getByRole("button", { name: "关闭" }));
    await advancePolls(10);

    expect(apiMocks.fetchExportJob).toHaveBeenCalledTimes(3);
    expect(toastCount()).toBe("0");
    expect(screen.getByTestId("export-busy").textContent).toBe("idle");
    expect(ctl().state).toEqual({ job: null, timedOut: false, startError: null, lastArgs: null });
  });

  it("starting again for the same canvas updates its toast instead of adding one", async () => {
    apiMocks.startExportJob.mockResolvedValue(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob.mockImplementation(async () => job({ status: "running", url: null, artifactId: null }));
    renderExport();
    await startExport("cv_1", "pdf");
    const first = toastOf("info").getAttribute("data-toast-id");

    await startExport("cv_1", "xlsx");

    expect(toastCount()).toBe("1");
    expect(toastOf("info").getAttribute("data-toast-id")).toBe(first);
    expect(titleOf(toastOf("info"))).toBe("正在导出 XLSX…");

    await startExport("cv_2", "pdf");
    expect(toastCount()).toBe("2");
  });

  it("finishes and offers the download after the page that started it unmounts", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "queued", url: null, artifactId: null }));
    apiMocks.fetchExportJob
      .mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }))
      .mockResolvedValueOnce(job());
    renderExport();
    await startExport("cv_1", "pdf");

    act(() => page.setStarterMounted?.(false));
    expect(screen.queryByTestId("export-busy")).toBeNull();
    await advancePolls(2);

    const done = toastOf("success");
    expect(titleOf(done)).toBe("PDF 已就绪");
    expect(within(done).getByRole("link", { name: /下载/ }).getAttribute("href")).toBe("/api/v1/files/art_1");
  });

  it("a page following its canvas picks up an export that is still running after a remount", async () => {
    apiMocks.startExportJob.mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }));
    apiMocks.fetchExportJob
      .mockResolvedValueOnce(job({ status: "running", url: null, artifactId: null }))
      .mockResolvedValueOnce(job());
    renderExport({ canvasId: "cv_1" });
    await startExport("cv_1", "pdf");

    act(() => page.setStarterMounted?.(false));
    act(() => page.setStarterMounted?.(true));
    expect(screen.getByTestId("export-busy").textContent).toBe("busy");

    await advancePolls(2);
    expect(screen.getByTestId("export-busy").textContent).toBe("idle");
    expect(ctl().state.job?.status).toBe("done");
  });
});
