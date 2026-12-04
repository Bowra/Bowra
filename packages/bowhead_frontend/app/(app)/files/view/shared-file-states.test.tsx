import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { ApiError } from "@/lib/api-client";

const mocks = vi.hoisted(() => ({ getSharedHtml: vi.fn() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("file=art_shared"),
  usePathname: () => "/files/view/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/auth/use-auth-redirect", () => ({
  useAuthRedirect: () => ({ status: "authed", me: { id: "u_1", team_id: "team_1", auth_session_generation: "g1" } }),
}));
vi.mock("@/lib/use-results-capabilities", () => ({ useResultsCapabilities: () => ({}) }));
vi.mock("@/lib/file-share", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/file-share")>()),
  getSharedHtml: mocks.getSharedHtml,
}));
// The app frame (shell, sidebar, top bar) is not under test; its title and head are.
vi.mock("@/components/shell/page-frame", () => ({
  PageFrame: ({ title, children }: { title: string; children: ReactNode }) => <div data-testid="page-frame" data-title={title}>{children}</div>,
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

import SharedFilePage from "./page";

afterEach(() => {
  cleanup();
  mocks.getSharedHtml.mockReset();
});

describe("the shared file page when the file cannot be shown (critique D2)", () => {
  it("keeps the frame, names the page and leads back to Files when the file is gone or not shared", async () => {
    mocks.getSharedHtml.mockRejectedValue(new ApiError(404, "not found"));
    renderIntl(<SharedFilePage />);

    expect(await screen.findByText("无法打开这个文件")).toBeInTheDocument();
    expect(screen.getByTestId("page-frame")).toHaveAttribute("data-title", "共享文件");
    expect(screen.getByRole("heading", { level: 1, name: "共享文件" })).toBeInTheDocument();
    expect(screen.getByText(/可能已被删除，或没有分享给你/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回文件" })).toHaveAttribute("href", "/files/");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  });

  it("offers Retry and the way back when loading fails for another reason", async () => {
    mocks.getSharedHtml.mockRejectedValueOnce(new ApiError(503, "unavailable"));
    mocks.getSharedHtml.mockReturnValueOnce(new Promise(() => {}));
    renderIntl(<SharedFilePage />);

    expect(await screen.findByText("暂时无法打开这个文件")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回文件" })).toHaveAttribute("href", "/files/");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(mocks.getSharedHtml).toHaveBeenCalledTimes(2);
  });
});
