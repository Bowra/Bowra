import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

import { PluginUpdateNotice } from "./plugin-update-notice";

const update = { kind: "team" as const, id: "plg_1", name: "CRM", release_version: 2, current_version: 3, changed_at: null };

describe("PluginUpdateNotice", () => {
  it("is information on the page, not an error and not announced", () => {
    const { container } = renderIntl(<PluginUpdateNotice updates={[update]} />);
    const banner = container.querySelector(".ui-banner");
    expect(banner?.getAttribute("data-tone")).toBe("info");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(banner?.textContent).toContain("CRM");
  });

  it("offers re-evaluation only when the page can start it", () => {
    const onReevaluate = vi.fn();
    const first = renderIntl(<PluginUpdateNotice updates={[update]} />);
    expect(screen.queryByRole("button")).toBeNull();
    first.unmount();
    renderIntl(<PluginUpdateNotice updates={[update]} onReevaluate={onReevaluate} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onReevaluate).toHaveBeenCalledTimes(1);
  });
});
