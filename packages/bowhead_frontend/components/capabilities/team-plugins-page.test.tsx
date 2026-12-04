import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import { useSettingsHeaderSlot } from "@/components/shell/settings-header-slot";
import LegacyPluginsRedirect from "@/app/(app)/team/settings/plugins/page";
import { TeamPluginsPage } from "./team-plugins-page";

const state = vi.hoisted(() => ({ session: null as AuthSessionValue | null }));
const pushMock = vi.fn();
const replaceMock = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: pushMock, replace: replaceMock }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
// The management component has its own tests; here it only fills the head slot like the real one does.
vi.mock("@/components/settings/team-plugins-content", () => ({
  TeamPluginsContent: () => {
    useSettingsHeaderSlot({ actions: <button type="button">New plugin</button> });
    return <p data-testid="team-plugins-content">team plugins</p>;
  },
}));

function authenticate(role: "owner" | "team_admin" | "member") {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities: {} } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

describe("Plugins page 团队插件 tab", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("hosts team Plugin management under the Plugins head with the 全部插件 / 团队插件 tabs", async () => {
    authenticate("team_admin");
    renderIntl(<TeamPluginsPage />, { locale: "en-US" });
    expect(await screen.findByTestId("team-plugins-content")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Plugins" })).toBeTruthy();
    // The management component's New plugin action goes into this head.
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "New plugin" })).toBeTruthy();
    const tabs = screen.getByTestId("plugins-page-tabs");
    expect(within(tabs).getByRole("link", { name: "Team Plugins" }).getAttribute("aria-current")).toBe("page");
    expect(within(tabs).getByRole("link", { name: "All Plugins" }).getAttribute("href")).toBe("/capabilities/plugins/");
  });

  it("tells a member who opens it directly who may manage team Plugins and loads nothing", async () => {
    authenticate("member");
    renderIntl(<TeamPluginsPage />, { locale: "en-US" });
    const denied = await screen.findByTestId("team-plugins-denied");
    expect(denied.textContent).toContain("Only owners and admins can manage team Plugins");
    expect(screen.queryByTestId("team-plugins-content")).toBeNull();
    expect(screen.queryByTestId("plugins-page-tabs")).toBeNull();
    fireEvent.click(within(denied).getByRole("button", { name: "Open All Plugins" }));
    expect(pushMock).toHaveBeenCalledWith("/capabilities/plugins/");
  });

  it("keeps the old team settings route working by redirecting with its query and hash", () => {
    window.history.replaceState(null, "", "/team/settings/plugins/?focus=tcap_a#templates");
    render(<LegacyPluginsRedirect />);
    expect(replaceMock).toHaveBeenCalledWith("/capabilities/plugins/team/?focus=tcap_a#templates");
  });
});
