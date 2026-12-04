/**
 * PageFrame / PageHeader / PageTabs (Header, Language & Paging Spec §2, D4–D6): one header and column for every
 * first-level work page.
 */

import { createRef, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Plus } from "lucide-react";

const push = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push }) }));
vi.mock("./AppShell", () => ({
  AppShell: ({
    children,
    mobileTitle,
    mobileActions,
    topbar,
  }: {
    children: ReactNode;
    mobileTitle: string;
    mobileActions?: ReactNode;
    topbar?: ReactNode;
  }) => (
    <main data-testid="shell" data-title={mobileTitle} data-has-topbar={topbar ? "true" : "false"}>
      <div data-testid="mobile-bar">{mobileActions}</div>
      {children}
    </main>
  ),
}));

import {
  PageActionButton,
  PageActionLink,
  PageFrame,
  PageFrameMobileActions,
  PageHeader,
  PageMobileAction,
  PageTabs,
  SettingsPageHeader,
} from "./page-frame";

afterEach(() => {
  cleanup();
  push.mockReset();
  delete window.__BOWHEAD_BASE_PATH__;
});

describe("PageFrame", () => {
  it("gives every page the shared top bar, a scrolling area and the 1120 work column", () => {
    render(
      <PageFrame title="我的报告">
        <p>content</p>
      </PageFrame>,
    );
    const shell = screen.getByTestId("shell");
    // One title string for the desktop top bar, the phone top bar and the H1.
    expect(shell.getAttribute("data-title")).toBe("我的报告");
    expect(shell.getAttribute("data-has-topbar")).toBe("true");
    const scroller = shell.querySelector(".ui-page-frame-scroll");
    const column = scroller?.firstElementChild as HTMLElement;
    expect(column.className).toBe("ui-page-frame");
    expect(column.getAttribute("data-width")).toBe("table");
    expect(column.contains(screen.getByText("content"))).toBe(true);
  });

  it("puts phone actions in the top bar, including ones the page content portals there", () => {
    render(
      <PageFrame title="技能" mobileActions={<PageMobileAction label="创建智能体" icon={Plus} href="/agents/new/" />}>
        <PageFrameMobileActions>
          <PageMobileAction label="上传技能" icon={Plus} onClick={() => {}} />
        </PageFrameMobileActions>
      </PageFrame>,
    );
    const bar = screen.getByTestId("mobile-bar");
    const slot = bar.querySelector(".ui-page-mobile-actions") as HTMLElement;
    expect(within(slot).getByRole("link", { name: "创建智能体" }).className).toBe("ui-page-mobile-action");
    expect(within(slot).getByRole("button", { name: "上传技能" })).toBeTruthy();
  });
});

describe("PageHeader", () => {
  it("repeats the frame title as the H1, one description line, and orders ⋯ · secondary · primary", () => {
    render(
      <PageFrame title="能力中心">
        <PageHeader
          description="发现可用能力"
          moreActions={<button type="button">更多操作</button>}
          secondary={<PageActionButton variant="secondary">新建技能</PageActionButton>}
          primary={<PageActionLink href="/agents/new/" icon={Plus}>创建智能体</PageActionLink>}
        />
      </PageFrame>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "能力中心" }).className).toBe("ui-page-title");
    expect(screen.getByText("发现可用能力").className).toBe("ui-page-desc");
    const actions = document.querySelector(".ui-page-header__actions") as HTMLElement;
    expect(Array.from(actions.children).map((child) => child.textContent)).toEqual(["更多操作", "新建技能", "创建智能体"]);
    const primary = screen.getByRole("link", { name: "创建智能体" });
    expect(primary.className).toContain("settings-button--primary");
    expect(primary.className).toContain("settings-button--md");
    // Create actions lead with a 14px icon.
    expect(primary.querySelector("svg")?.getAttribute("width")).toBe("14");
    expect(screen.getByRole("button", { name: "新建技能" }).className).toContain("settings-button--secondary");
  });

  it("renders no action group when the page has no actions, and navigates in-app with the base path kept", () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    render(
      <PageFrame title="智能体">
        <PageHeader description="d" />
        <PageActionLink href="/agents/new/">创建智能体</PageActionLink>
      </PageFrame>,
    );
    expect(document.querySelector(".ui-page-header__actions")).toBeNull();
    const link = screen.getByRole("link", { name: "创建智能体" });
    expect(link.getAttribute("href")).toBe("/bowhead/agents/new/");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/agents/new/");
  });
});

describe("PageHeader outside a frame and SettingsPageHeader", () => {
  it("keeps the header on phones outside a PageFrame and hides it inside one by default", () => {
    const { container, rerender } = render(<PageHeader title="空间" />);
    expect(container.querySelector("header")?.getAttribute("data-phone")).toBe("keep");
    rerender(
      <PageFrame title="智能体">
        <PageHeader />
      </PageFrame>,
    );
    expect(container.querySelector(".ui-page-frame header")?.getAttribute("data-phone")).toBe("hide");
  });

  it("draws the settings head with meta under the description and a focusable, labelled H1", () => {
    const titleRef = createRef<HTMLHeadingElement>();
    render(
      <SettingsPageHeader
        title="成员"
        description="管理团队成员和角色。"
        meta={<span>3 / 10</span>}
        titleRef={titleRef}
        titleId="members-title"
        primary={<button type="button">邀请成员</button>}
      />,
    );
    const header = screen.getByRole("banner");
    expect(header.className).toBe("ui-page-head ui-page-header ui-page-header--settings");
    expect(header.getAttribute("data-phone")).toBe("keep");
    const heading = screen.getByRole("heading", { level: 1, name: "成员" });
    expect(heading.id).toBe("members-title");
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(titleRef.current).toBe(heading);
    expect(header.querySelector(".ui-page-header__meta")?.textContent).toBe("3 / 10");
    expect(screen.getByRole("button", { name: "邀请成员" }).closest(".ui-page-header__actions")).not.toBeNull();
  });

  it("draws the eyebrow under the crumb and above the H1, outside the heading's name", () => {
    render(<SettingsPageHeader crumb={<a href="/styles/">返回图表样式</a>} eyebrow="图表样式" title="季度销售" />);
    const copy = document.querySelector(".ui-page-header__copy") as HTMLElement;
    expect(Array.from(copy.children).map((child) => child.className)).toEqual([
      "ui-page-header__crumb",
      "ui-page-header__eyebrow",
      "ui-page-title",
    ]);
    expect(copy.querySelector(".ui-page-header__eyebrow")?.textContent).toBe("图表样式");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("季度销售");
  });

  it("leaves the eyebrow out when there is none", () => {
    render(<SettingsPageHeader title="空间" />);
    expect(document.querySelector(".ui-page-header__eyebrow")).toBeNull();
  });

  it("does not make the H1 focusable without a titleRef", () => {
    render(<SettingsPageHeader title="空间" />);
    expect(screen.getByRole("heading", { level: 1 }).hasAttribute("tabindex")).toBe(false);
  });
});

describe("PageTabs", () => {
  const items = (current: string) =>
    [
      { key: "files", label: "文件", href: "/knowledge?tab=files", current: current === "files" },
      { key: "matrix", label: "文档矩阵", href: "/knowledge?tab=matrix", current: current === "matrix", count: 2 },
      { key: "records", label: "提取结果", href: "/knowledge?tab=records", current: current === "records", count: null },
      { key: "templates", label: "模板", href: "/knowledge?tab=templates", current: current === "templates", count: 14 },
    ];

  it("renders sibling pages as links with the current one marked, counts and loading placeholders", () => {
    render(<PageTabs label="知识库内容" items={items("matrix")} testId="kb-nav" />);
    const nav = screen.getByRole("navigation", { name: "知识库内容" });
    expect(nav.getAttribute("data-count")).toBe("4");
    expect(nav.getAttribute("data-testid")).toBe("kb-nav");
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("aria-current")])).toEqual([
      ["文件", null],
      ["文档矩阵2", "page"],
      ["提取结果", null],
      ["模板14", null],
    ]);
    expect(links[2].querySelector(".cnt--loading")).not.toBeNull();
  });

  it("navigates with the page's handler on plain clicks and leaves modified clicks to the browser", () => {
    const onNavigate = vi.fn();
    render(<PageTabs label="视图" items={items("files")} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("link", { name: /模板/ }));
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ key: "templates" }));
    fireEvent.click(screen.getByRole("link", { name: /文档矩阵/ }), { metaKey: true });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it("puts the items from a groupLabel on in a group named by that label, after a hidden divider", () => {
    render(
      <PageTabs
        label="视图"
        items={[
          { key: "hired", label: "我聘用的", href: "/agents/manage/hired/", current: false },
          { key: "pending", label: "待审批", href: "/agents/manage/governance/", current: true, count: 2, groupLabel: "团队" },
          { key: "team", label: "团队智能体", href: "/agents/manage/team/", current: false },
        ]}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "视图" });
    // The divider is decorative; the group is announced by its visible label when focus enters one of its links.
    expect(Array.from(nav.children).map((node) => [node.className, node.getAttribute("aria-hidden")])).toEqual([
      ["ui-page-tab", null],
      ["ui-page-tabs-divider", "true"],
      ["ui-page-tabs-grouped", null],
    ]);
    const group = within(nav).getByRole("group", { name: "团队" });
    expect(within(group).getAllByRole("link").map((node) => node.textContent)).toEqual(["待审批2", "团队智能体"]);
    expect(within(group).getByRole("link", { name: /待审批/ }).getAttribute("aria-current")).toBe("page");
    // Only links count as tabs for the narrow layout.
    expect(nav.getAttribute("data-count")).toBe("3");
    expect(within(nav).getAllByRole("link")).toHaveLength(3);
  });
});
