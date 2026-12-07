import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import CapabilityTeamPluginsRedirect from "@/app/(app)/capabilities/plugins/team/page";
import LegacyCapabilitiesRedirect from "@/app/(app)/team/settings/capabilities/page";
import LegacyPluginsRedirect from "@/app/(app)/team/settings/plugins/page";

const replace = vi.fn();

vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => ({ replace }),
}));

describe("former Team Plugins addresses", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it.each([
    ["/capabilities/plugins/team/", CapabilityTeamPluginsRedirect],
    ["/team/settings/plugins/", LegacyPluginsRedirect],
    ["/team/settings/capabilities/", LegacyCapabilitiesRedirect],
  ])("opens the Plugins list's Team group from %s, keeping the query and hash", async (path, Page) => {
    window.history.replaceState(null, "", `${path}?capability_return=team#list`);
    render(<Page />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/capabilities/plugins/?source=team&capability_return=team#list"));
  });

  it("replaces an old source and works without a query", async () => {
    window.history.replaceState(null, "", "/capabilities/plugins/team/?source=builtin&q=desk");
    render(<CapabilityTeamPluginsRedirect />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/capabilities/plugins/?source=team&q=desk"));
    cleanup();
    replace.mockClear();
    window.history.replaceState(null, "", "/bowhead/team/settings/plugins/");
    render(<LegacyPluginsRedirect />);
    // useAppRouter adds the deployment prefix; the redirect names the unprefixed route.
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/capabilities/plugins/?source=team"));
  });
});
