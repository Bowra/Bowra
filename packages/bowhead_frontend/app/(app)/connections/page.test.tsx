import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";

import ConnectionsPage from "./page";

const state = vi.hoisted(() => ({ session: null as AuthSessionValue | null }));
const pushMock = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: pushMock, replace: vi.fn() }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/capabilities/personal-capability-page", () => ({
  PersonalCapabilityPage: ({ children, mobileTitle }: { children: ReactNode; mobileTitle: string }) => (
    <>
      <div data-testid="bar-title">{mobileTitle}</div>
      {children}
    </>
  ),
}));
vi.mock("@/components/settings/google-connection-card", () => ({
  GoogleConnectionCard: () => <h2>Google</h2>,
}));
vi.mock("@/components/settings/personal-mcp-settings", () => ({
  PersonalMcpSettings: () => <h2>Personal MCP</h2>,
}));

function authenticate(role: "owner" | "team_admin" | "member", capabilities: MeUser["capabilities"]) {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("Connections page 我的连接 tab", () => {
  it.each(["en-US", "zh-CN", "de-DE", "fr-FR"] as const)(
    "titles Connections once with the top-bar text as its only H1 (%s)",
    (locale) => {
      authenticate("member", { personal_mcp: true });
      renderIntl(<ConnectionsPage />, { locale });
      const headings = screen.getAllByRole("heading", { level: 1 });
      // The large-title pattern hides the bar title only while an H1 with the same text is on screen.
      expect(headings).toHaveLength(1);
      expect(headings[0].textContent).toBe(screen.getByTestId("bar-title").textContent);
      expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
      // A member has only this tab, so no tab row.
      expect(screen.queryByTestId("connections-page-tabs")).toBeNull();
    },
  );

  it("offers administrators the 团队连接 tab next to their own connections", () => {
    authenticate("team_admin", { personal_mcp: true });
    renderIntl(<ConnectionsPage />, { locale: "en-US" });
    const tabs = screen.getByTestId("connections-page-tabs");
    expect(within(tabs).getByRole("link", { name: "My Connections" }).getAttribute("aria-current")).toBe("page");
    expect(within(tabs).getByRole("link", { name: "Team Connections" }).getAttribute("href")).toBe("/connections/team/");
    expect(screen.getByRole("heading", { level: 2, name: "Personal MCP" })).toBeTruthy();
  });

  it("returns to the Tools list it was opened from, and only to the Tools page", async () => {
    window.history.replaceState({}, "", "/connections/?connection=pcm_1&back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dmine");
    authenticate("member", { personal_mcp: true });
    renderIntl(<ConnectionsPage />, { locale: "en-US" });
    expect((await screen.findByRole("link", { name: "Back to Tools" })).getAttribute("href")).toBe("/capabilities/tools/?source=mine");
    cleanup();

    window.history.replaceState({}, "", "/connections/?back=https%3A%2F%2Fevil.example%2F");
    renderIntl(<ConnectionsPage />, { locale: "en-US" });
    await screen.findByRole("heading", { level: 2, name: "Personal MCP" });
    expect(screen.queryByRole("link", { name: "Back to Tools" })).toBeNull();
  });

  it("points an administrator to 团队连接 when the team offers no personal connection", () => {
    authenticate("owner", {});
    renderIntl(<ConnectionsPage />, { locale: "en-US" });
    const none = screen.getByTestId("my-connections-none");
    expect(none.textContent).toContain("Your team offers no personal connections");
    expect(screen.queryByRole("heading", { level: 2, name: "Personal MCP" })).toBeNull();
    fireEvent.click(within(none).getByRole("button", { name: "Open Team Connections" }));
    expect(pushMock).toHaveBeenCalledWith("/connections/team/");
  });
});
