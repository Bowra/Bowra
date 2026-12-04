/**
 * BackLink (controls standard canvas 页面结构 · 返回链接): a real link with the deployment prefix, in-app navigation on
 * a plain click, the browser's on a modified one, and a decorative chevron.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace: vi.fn() }),
}));

import { BackLink } from "./back-link";

afterEach(() => {
  cleanup();
  push.mockReset();
  delete window.__BOWHEAD_BASE_PATH__;
});

describe("BackLink", () => {
  it("links to the parent page with the prefix kept and navigates in the app on a plain click", () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    render(<BackLink href="/team/settings/" label="团队设置" />);
    const link = screen.getByRole("link", { name: "团队设置" });
    expect(link.className).toBe("ui-back-link");
    expect(link.getAttribute("href")).toBe("/bowhead/team/settings/");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(link, { metaKey: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/team/settings/");
  });

  it("keeps a placement class and the caller's click handler", () => {
    const onClick = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(<BackLink href="/admin/credits/" label="额度" className="page-slot" onClick={onClick} />);
    const link = screen.getByRole("link", { name: "额度" });
    expect(link.className).toBe("ui-back-link page-slot");
    fireEvent.click(link);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});
