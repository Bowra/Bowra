/**
 * The settings head slot (components/shell/settings-header-slot.tsx): a page's description replaces the route head's,
 * null removes it, leaving it out keeps it, and the route's description returns when the page unmounts.
 */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

import { SettingsPageHeader } from "./page-frame";
import { SettingsHeaderHost, SettingsHeaderSlot } from "./settings-header-slot";

afterEach(cleanup);

function Route({ page }: { page?: React.ReactNode }) {
  return (
    <SettingsHeaderHost header={<SettingsPageHeader title="许可证管理" description="查看并安装许可证。" />}>
      {page}
    </SettingsHeaderHost>
  );
}

describe("SettingsHeaderSlot description", () => {
  it("keeps the route's description when the page leaves it out, and the page can replace or remove it", () => {
    const { rerender } = renderIntl(<Route page={<SettingsHeaderSlot actions={<button type="button">刷新</button>} />} />);
    expect(screen.getByText("查看并安装许可证。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "刷新" })).toBeTruthy();

    rerender(<Route page={<SettingsHeaderSlot description="由服务商管理。" />} />);
    expect(screen.queryByText("查看并安装许可证。")).toBeNull();
    expect(screen.getByText("由服务商管理。")).toBeTruthy();

    rerender(<Route page={<SettingsHeaderSlot description={null} />} />);
    expect(screen.queryByText("查看并安装许可证。")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "许可证管理" })).toBeTruthy();

    rerender(<Route />);
    expect(screen.getByText("查看并安装许可证。")).toBeTruthy();
  });
});
