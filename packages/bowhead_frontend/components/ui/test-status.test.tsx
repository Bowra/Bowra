/**
 * TestStatus (config-form tech design §5.3): one live status line per tested section; time once a result exists;
 * 复制诊断信息 only for a failure that carries diagnostics, outside the live region.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { HttpStatusError } from "@/lib/api-client";

import { TestStatus } from "./test-status";

const failure = () =>
  new HttpStatusError("tool-sources", new Response(null, { status: 502, headers: { "x-request-id": "0123456789abcdef0123456789abcdef" } }));

afterEach(() => {
  cleanup();
});

describe("TestStatus", () => {
  it("announces a running test without a time", () => {
    renderIntl(<TestStatus state="running" title="正在测试连接…" checkedAt={new Date()} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("正在测试连接…");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(document.querySelector("time")).toBeNull();
  });

  it("shows the result with when it was checked and what to do", () => {
    renderIntl(<TestStatus state="ok" title="连接正常" detail="读到 12 个工具。" checkedAt={new Date()} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("连接正常");
    expect(status.textContent).toContain("读到 12 个工具。");
    expect(status.querySelector("time")).not.toBeNull();
    expect(document.querySelector(".ui-test-status")?.getAttribute("data-state")).toBe("ok");
  });

  it("offers diagnostics for a failure, outside the live region", () => {
    renderIntl(<TestStatus state="failed" title="连不上服务" detail="请检查地址后再测试。" error={failure()} />);
    const copy = screen.getByTestId("error-copy-diagnostics");
    expect(document.querySelector(".ui-test-status__body")?.contains(copy)).toBe(false);
  });

  it("adds no diagnostics to a passing test", () => {
    renderIntl(<TestStatus state="ok" title="连接正常" error={failure()} />);
    expect(screen.queryByTestId("error-copy-diagnostics")).toBeNull();
  });
});
