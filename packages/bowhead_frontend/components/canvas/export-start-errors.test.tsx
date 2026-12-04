/**
 * Export could not start: pick the explanation and whether Retry can help, never “start export: 500”.
 * The export task's toast shows this copy (lib/use-canvas-export.test.tsx covers the toast).
 */
import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api-client";
import { exportStartErrorInfo } from "./export-ui";

/** Same shape as Gateway `_export_v2_error`: detail = { code, message, retryable, context }. */
function v2Failure(status: number, code?: string, retryable?: boolean): ApiError {
  const body = code === undefined ? { detail: "boom" } : { detail: { code, message: "服务端原话", retryable, context: {} } };
  return new ApiError(status, "服务端原话", { body, code, requestId: "0123456789abcdef0123456789abcdef" });
}

describe("export start failure", () => {
  it.each([
    [403, undefined, undefined, "start_failed_forbidden", false],
    [409, undefined, undefined, "start_failed_changed", false],
    [429, undefined, undefined, "start_failed_too_frequent", true],
    [503, undefined, undefined, "start_failed", true],
    [403, "asset_missing_or_forbidden", false, "start_failed_asset_missing", false],
    [403, "canvas_not_owned", false, "start_failed_not_owner", false],
    [413, "snapshot_too_large", false, "start_failed_too_large", false],
    [413, "asset_too_large", false, "start_failed_too_large", false],
    [422, "quarantined_sections", false, "start_failed_quarantined", false],
    [422, "unsupported_required_capability", false, "start_failed_unsupported", false],
    [409, "projection_conflict", true, "start_failed_changed", false],
    [409, "surface_projection_conflict", true, "start_failed_page_stale", false],
    [429, "export_capacity_exceeded", true, "start_failed_capacity", true],
    [500, "export_worker_down", false, "start_failed", false],
  ] as const)("status %s code %s (retryable %s) → %s, retry %s", (status, code, retryable, key, canRetry) => {
    expect(exportStartErrorInfo(v2Failure(status, code, retryable))).toEqual({ key, retryable: canRetry });
  });

  it("does not classify a programming exception as a network failure", () => {
    expect(exportStartErrorInfo(new TypeError("Cannot read properties of undefined"))).toEqual({ key: "start_failed", retryable: true });
  });

  it("network failure → start_failed_network, retryable", () => {
    expect(exportStartErrorInfo(new TypeError("Failed to fetch"))).toEqual({ key: "start_failed_network", retryable: true });
  });
});
