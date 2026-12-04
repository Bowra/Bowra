/**
 * AppLink and ButtonLink (controls standard canvas 操作 · 链接按钮): prefixed canonical href, in-app navigation through the
 * app router on plain clicks only, outside pages in a new tab, downloads, and a focusable disabled link.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Download, ExternalLink } from "lucide-react";

import { renderIntl } from "@/__tests__/intl-render";
import { FileDown } from "@/components/icons";

const push = vi.fn();
const replace = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace }),
}));

import { AppLink, ButtonLink } from "./button-link";

beforeEach(() => {
  window.__BOWHEAD_BASE_PATH__ = "/bowhead";
});

afterEach(() => {
  cleanup();
  push.mockReset();
  replace.mockReset();
  delete window.__BOWHEAD_BASE_PATH__;
});

describe("ButtonLink, in-app", () => {
  it("is a link drawn as a button whose href keeps the deployment prefix and trailing slash", () => {
    render(<ButtonLink href="/team/settings/models">去配置模型</ButtonLink>);
    const link = screen.getByRole("link", { name: "去配置模型" });
    expect(link.getAttribute("href")).toBe("/bowhead/team/settings/models/");
    expect(link.className).toBe("settings-button settings-button--secondary settings-button--md");
    expect(link.hasAttribute("target")).toBe(false);
  });

  it("wrap draws the same wrapping label as Button", () => {
    render(<ButtonLink href="/agents/" wrap>打开这个名字很长的评测用例</ButtonLink>);
    expect(screen.getByRole("link").className).toBe("settings-button settings-button--secondary settings-button--md settings-button--wrap");
  });

  it("uses the bare route when the app is served at the root", () => {
    delete window.__BOWHEAD_BASE_PATH__;
    render(<ButtonLink href="/team/settings/models">去配置模型</ButtonLink>);
    expect(screen.getByRole("link", { name: "去配置模型" }).getAttribute("href")).toBe("/team/settings/models/");
  });

  it("navigates in the app on a plain click and leaves modified and middle clicks to the browser", () => {
    render(<ButtonLink href="/agents/new/" variant="primary" size="sm">创建</ButtonLink>);
    const link = screen.getByRole("link", { name: "创建" });
    expect(link.className).toBe("settings-button settings-button--primary settings-button--sm");
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link, { button: 1 })).toBe(true);
    expect(push).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(push).toHaveBeenCalledWith("/agents/new/");
  });

  it("runs the caller's onClick first, and preventDefault there cancels the navigation", () => {
    render(
      <ButtonLink href="/files/" onClick={(event) => event.preventDefault()}>
        打开
      </ButtonLink>,
    );
    fireEvent.click(screen.getByRole("link", { name: "打开" }));
    expect(push).not.toHaveBeenCalled();
  });

  it("replaces the history entry when asked", () => {
    render(<ButtonLink href="/reports/" replace>返回</ButtonLink>);
    fireEvent.click(screen.getByRole("link", { name: "返回" }));
    expect(replace).toHaveBeenCalledWith("/reports/");
    expect(push).not.toHaveBeenCalled();
  });

  it("loads the whole document for navigation=document (crossing the public and app roots)", () => {
    render(<ButtonLink href="/login" navigation="document">返回登录</ButtonLink>);
    const link = screen.getByRole("link", { name: "返回登录" });
    expect(link.getAttribute("href")).toBe("/bowhead/login/");
    expect(fireEvent.click(link)).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("ButtonLink, outside pages and downloads", () => {
  it("opens an outside page in a new tab, says so to screen readers, and skips the router and the prefix", () => {
    renderIntl(<ButtonLink href="https://example.com/license" iconEnd={ExternalLink}>查看许可证</ButtonLink>);
    const link = screen.getByRole("link", { name: "查看许可证（在新标签页打开）" });
    expect(link.getAttribute("href")).toBe("https://example.com/license");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(link);
    expect(push).not.toHaveBeenCalled();
  });

  it("downloads an internal file with the prefix but without adding a trailing slash", () => {
    render(<ButtonLink href="/api/v1/credits/ledger.csv" download icon={Download}>下载额度流水 CSV</ButtonLink>);
    const link = screen.getByRole("link", { name: "下载额度流水 CSV" });
    expect(link.getAttribute("href")).toBe("/bowhead/api/v1/credits/ledger.csv");
    expect(link.getAttribute("download")).toBe("");
    expect(link.hasAttribute("target")).toBe(false);
    fireEvent.click(link);
    expect(push).not.toHaveBeenCalled();
  });

  it("takes an @/components/icons export as its icon, at the button's 14px box", () => {
    render(<ButtonLink href="/api/v1/x.csv" download icon={FileDown}>下载</ButtonLink>);
    const glyph = screen.getByRole("link", { name: "下载" }).querySelector("svg");
    expect(glyph?.getAttribute("width")).toBe("14");
    expect(glyph?.getAttribute("aria-hidden")).toBe("true");
  });

  it("names the downloaded file when download is a string, and download={false} is an ordinary link", () => {
    const { rerender } = render(<ButtonLink href="/api/v1/x.csv" download="流水.csv">下载</ButtonLink>);
    expect(screen.getByRole("link").getAttribute("download")).toBe("流水.csv");
    rerender(<ButtonLink href="/reports/" download={false}>报告</ButtonLink>);
    expect(screen.getByRole("link").hasAttribute("download")).toBe(false);
    fireEvent.click(screen.getByRole("link"));
    expect(push).toHaveBeenCalledWith("/reports/");
  });
});

describe("ButtonLink, disabled", () => {
  it("has no href, stays focusable with its reason, and ignores clicks", () => {
    render(
      <>
        <ButtonLink href="/knowledge/" disabled aria-describedby="why">从「文件」中选择</ButtonLink>
        <span id="why">你是这个空间的只读成员。</span>
      </>,
    );
    const link = screen.getByRole("link", { name: "从「文件」中选择" });
    expect(link.hasAttribute("href")).toBe(false);
    expect(link.getAttribute("aria-disabled")).toBe("true");
    expect(link.getAttribute("tabindex")).toBe("0");
    expect(link.getAttribute("aria-describedby")).toBe("why");
    fireEvent.click(link);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("AppLink", () => {
  it("is an unstyled link with the same href and click rules", () => {
    render(<AppLink href="/reports/r_1" className="reports-row-title">三季度经营分析</AppLink>);
    const link = screen.getByRole("link", { name: "三季度经营分析" });
    expect(link.className).toBe("reports-row-title");
    expect(link.getAttribute("href")).toBe("/bowhead/reports/r_1/");
    fireEvent.click(link, { shiftKey: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/reports/r_1");
  });

  it("leaves outside addresses alone", () => {
    render(<AppLink href="mailto:support@example.com">联系支持</AppLink>);
    const link = screen.getByRole("link", { name: "联系支持" });
    expect(link.getAttribute("href")).toBe("mailto:support@example.com");
    fireEvent.click(link);
    expect(push).not.toHaveBeenCalled();
  });
});
