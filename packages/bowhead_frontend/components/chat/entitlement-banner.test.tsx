/**
 * Licensing FE slice A (§13.2) — <EntitlementBanner/> renders the right severity variant per
 * entitlement state (driven by the entitlement-store), and is silent when active.
 */

import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen } from "@testing-library/react";

// The license actions are ButtonLinks, which navigate through the app router.
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { renderIntl } from "@/__tests__/intl-render";
import { EntitlementBanner } from "./entitlement-banner";
import {
  _resetEntitlement,
  applyEntitlementDenial,
  applyEntitlementHeaders,
} from "@/lib/entitlement-store";

function resp(headers: Record<string, string>): { headers: Headers } {
  return { headers: new Headers(headers) };
}

beforeEach(() => _resetEntitlement());
afterEach(() => {
  cleanup();
  _resetEntitlement();
});

describe("EntitlementBanner", () => {
  it("active → renders nothing (healthy is silent)", () => {
    const { container } = renderIntl(<EntitlementBanner />);
    expect(container.querySelector("[data-testid='ent-banner']")).toBeNull();
  });

  it("grace → warning Banner with the deadline + a close button", () => {
    act(() => applyEntitlementHeaders(resp({ "X-Entitlement-Health": "grace", "X-Entitlement-Grace-Until": "2026-06-30" })));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn).not.toBeNull();
    expect(bn.getAttribute("data-state")).toBe("grace");
    expect(bn).toHaveAttribute("data-tone", "warning");
    expect(screen.getByRole("status")).toHaveTextContent("2026-06-30");
    const x = screen.getByRole("button", { name: "关闭" });
    act(() => x.click());
    expect(container.querySelector("[data-testid='ent-banner']")).toBeNull(); // dismissed
  });

  it("over_grace → error Banner titled read-only, renewal actions, not dismissible", () => {
    act(() => applyEntitlementDenial("over_grace"));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn.getAttribute("data-state")).toBe("over_grace");
    expect(bn).toHaveAttribute("data-tone", "error");
    expect(screen.getByRole("alert")).toHaveTextContent("只读模式");
    expect(screen.getByRole("region", { name: "只读模式" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "立即续期" })).toHaveAttribute("href", "/team/settings/license/");
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull(); // persistent
  });

  it("suspended → red alert, admin-directed, no self-serve CTA", () => {
    act(() => applyEntitlementDenial("suspended"));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn.getAttribute("data-state")).toBe("suspended");
    expect(bn).toHaveAttribute("data-tone", "error");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link").textContent).toContain("查看暂停原因");
  });

  it("needs_license → info Banner with the upload action", () => {
    act(() => applyEntitlementDenial("needs_license"));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn.getAttribute("data-state")).toBe("needs_license");
    expect(bn).toHaveAttribute("data-tone", "info");
    expect(screen.getByRole("link", { name: "上传许可证" })).toBeInTheDocument();
  });

  it("tamper → error Banner that keeps the error code", () => {
    act(() => applyEntitlementDenial("tamper"));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn.getAttribute("data-state")).toBe("tamper");
    expect(bn).toHaveAttribute("data-tone", "error");
    expect(bn.querySelector("code")?.textContent).toContain("E-LIC-403");
  });

  it("grace + degraded → the warning Banner carries the degraded tag", () => {
    act(() => applyEntitlementHeaders(resp({ "X-Entitlement-Health": "grace;degraded", "X-Entitlement-Grace-Until": "2026-07-01" })));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn.getAttribute("data-state")).toBe("grace");
    expect(bn).toHaveAttribute("data-tone", "warning");
    expect(screen.getByText("降级模式：使用最近一次校验结果")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "关闭" })).toBeInTheDocument(); // still dismissible
  });

  it("active + degraded → quiet neutral Banner", () => {
    act(() => applyEntitlementHeaders(resp({ "X-Entitlement-Health": "active;degraded" })));
    const { container } = renderIntl(<EntitlementBanner />);
    const bn = container.querySelector("[data-testid='ent-banner']") as HTMLElement;
    expect(bn.getAttribute("data-state")).toBe("degraded");
    expect(bn).toHaveAttribute("data-tone", "neutral");
  });
});
