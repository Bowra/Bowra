import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import { useSettingsHeaderSlot } from "@/components/shell/settings-header-slot";
import LegacyTeamToolsRedirect from "@/app/(app)/team/settings/tools/page";
import LegacyToolsRedirect from "@/app/(app)/settings/tools/page";
import LegacyDataSourceRedirect from "@/app/(app)/team/settings/datasource/page";
import { TeamConnectionsPage } from "./team-connections-page";

const state = vi.hoisted(() => ({ session: null as AuthSessionValue | null }));
const pushMock = vi.fn();
const replaceMock = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: pushMock, replace: replaceMock }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
// The management component has its own tests; here it only fills the head slot like the real one does.
vi.mock("@/components/settings/tools/tools-manager", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/settings/tools/tools-manager")>();
  return {
    ...actual,
    ToolsManager: () => {
      useSettingsHeaderSlot({ actions: <button type="button">Add connection</button> });
      return <p data-testid="tools-manager">team connections</p>;
    },
  };
});

function authenticate(role: "owner" | "team_admin" | "member", capabilities: MeUser["capabilities"] = {}) {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

describe("Connections page 团队连接 tab", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("hosts team connection management under the Connections head with the 我的连接 / 团队连接 tabs", async () => {
    authenticate("owner");
    renderIntl(<TeamConnectionsPage />, { locale: "en-US" });
    expect(await screen.findByTestId("tools-manager")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Connections" })).toBeTruthy();
    // The management component's 添加连接 action goes into this head.
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Add connection" })).toBeTruthy();
    const tabs = screen.getByTestId("connections-page-tabs");
    expect(within(tabs).getByRole("link", { name: "Team Connections" }).getAttribute("aria-current")).toBe("page");
    expect(within(tabs).getByRole("link", { name: "My Connections" }).getAttribute("href")).toBe("/connections/");
  });

  it("tells a member who opens it directly who may manage team connections and loads nothing", async () => {
    authenticate("member");
    renderIntl(<TeamConnectionsPage />, { locale: "en-US" });
    const denied = await screen.findByTestId("team-connections-denied");
    expect(denied.textContent).toContain("Only owners and admins can manage team connections");
    expect(screen.queryByTestId("tools-manager")).toBeNull();
    expect(screen.queryByTestId("connections-page-tabs")).toBeNull();
    fireEvent.click(within(denied).getByRole("button", { name: "Open My Connections" }));
    expect(pushMock).toHaveBeenCalledWith("/connections/");
  });

  it("offers the way back to team setup when team setup sent the administrator here", async () => {
    window.history.replaceState(null, "", "/connections/team/?focus=datarc-data-source&from=setup");
    authenticate("team_admin", { team_onboarding: true });
    renderIntl(<TeamConnectionsPage />, { locale: "en-US" });
    const banner = await screen.findByTestId("settings-setup-return");
    fireEvent.click(within(banner).getByRole("button"));
    expect(pushMock).toHaveBeenCalledWith("/setup");
    window.history.replaceState(null, "", "/");
  });

  it("sends the former data source settings page to the team data source, keeping team setup's query", () => {
    window.history.replaceState(null, "", "/team/settings/datasource/?from=setup#list");
    render(<LegacyDataSourceRedirect />);
    expect(replaceMock).toHaveBeenCalledWith("/connections/team/?from=setup&focus=datarc-data-source#list");
  });

  it.each([
    ["/team/settings/tools/?oauth=success&source=ots_1#sources", LegacyTeamToolsRedirect],
    ["/settings/tools/?google=connected", LegacyToolsRedirect],
  ])("keeps %s working by redirecting with its query and hash", (url, Redirect) => {
    window.history.replaceState(null, "", url);
    render(<Redirect />);
    expect(replaceMock).toHaveBeenCalledWith(`/connections/team/${url.slice(url.indexOf("?"))}`);
  });
});
