// @vitest-environment node
import { describe, expect, it } from "vitest";

import enUS from "../messages/en-US.json";
import zhCN from "../messages/zh-CN.json";
import { ApiError } from "./api-client";
import { cleanedFileError, fileError, fileErrorFromCode, fileErrorMessage } from "./file-error";
import { UploadHttpError, UploadTerminalError } from "./upload-xhr";

type Bundle = {
  files_page: {
    errors: Record<string, string>;
  };
};

const expectedKeys = [
  "sign_in_again",
  "access_denied",
  "file_not_found",
  "file_cleaned_up",
  "file_cleaned_up_with_result",
  "file_in_knowledge_base",
  "file_too_large",
  "file_type_unsupported",
  "office_type_mismatch",
  "office_invalid_package",
  "office_active_content_unsupported",
  "office_package_limit",
  "office_multipart_required",
  "invalid_request",
  "upload_rate_limited",
  "upload_pending_limit",
  "upload_expired",
  "upload_not_received",
  "upload_in_progress",
  "file_content_missing",
  "service_unavailable",
  "network",
  "load_failed",
  "upload_failed",
  "delete_failed",
  "restore_failed",
  "purge_failed",
  "preview_failed",
  "category_failed",
  "usages_failed",
] as const;

describe("fileError", () => {
  it.each([
    ["file_office_type_mismatch", "errors.office_type_mismatch"],
    ["file_office_invalid_package", "errors.office_invalid_package"],
    ["file_office_duplicate_part", "errors.office_duplicate_part"],
    ["file_office_unsafe_xml", "errors.office_invalid_package"],
    ["file_office_active_content_unsupported", "errors.office_active_content_unsupported"],
    ["file_office_package_limit", "errors.office_package_limit"],
    ["file_office_multipart_required", "errors.office_multipart_required"],
  ])("maps Office rejection %s", (code, key) => {
    expect(fileError(new ApiError(415, "UNTRUSTED", { code }), "upload")).toBe(key);
  });

  it("has a non-empty bilingual message for every output key", () => {
    for (const key of expectedKeys) {
      expect((zhCN as Bundle).files_page.errors[key], `zh ${key}`).toBeTruthy();
      expect((enUS as Bundle).files_page.errors[key], `en ${key}`).toBeTruthy();
    }
  });

  it("maps API and XHR codes without returning backend prose or status", () => {
    expect(
      fileError(
        new ApiError(409, "RAW_DB_PATH", {
          code: "file_in_knowledge_base",
        }),
        "delete",
      ),
    ).toBe("errors.file_in_knowledge_base");

    const xhr = new UploadHttpError(
      413,
      JSON.stringify({
        detail: { error: { code: "file_too_large" } },
      }),
    );
    expect(fileError(new UploadTerminalError(xhr), "upload")).toBe(
      "errors.file_too_large",
    );
    expect(xhr.message).not.toContain("413");
    expect(xhr.message).not.toContain("file_too_large");
  });

  it("shows one not-found-or-no-access message for every per-file refusal", () => {
    for (const operation of ["load", "preview", "delete", "restore", "category", "usages"] as const) {
      expect(
        fileError(new ApiError(404, "RAW", { code: "file_not_found" }), operation),
      ).toBe("errors.file_not_found");
    }
    expect(fileErrorFromCode("file_not_found", "preview")).toBe("errors.file_not_found");
  });

  it("uses safe operation fallbacks for unknown errors and HTTP 200 codes", () => {
    expect(
      fileError(
        new ApiError(409, "RAW_CONFIRM_STATE", {
          code: "future_file_code",
        }),
        "restore",
      ),
    ).toBe("errors.restore_failed");
    expect(fileError(new Error("TOKEN_AND_URL"), "upload")).toBe(
      "errors.upload_failed",
    );
    expect(fileErrorFromCode("file_preview_failed", "preview")).toBe(
      "errors.preview_failed",
    );
    expect(fileErrorFromCode("future_preview_code", "preview")).toBe(
      "errors.preview_failed",
    );
  });
});


describe("fileErrorMessage for a cleaned process file", () => {
  const cleaned = (extra: Record<string, unknown>) => new ApiError(410, "UNTRUSTED", {
    code: "file_cleaned_up",
    body: { detail: { error: { code: "file_cleaned_up", filename: "page.html", cleaned_at: "2026-12-08T10:00:00+00:00", ...extra } } },
  });

  it("names the file and the Turn's final file when it still exists", () => {
    const error = cleaned({ result_artifact_id: "art_new", result_filename: "final.html" });
    expect(fileErrorMessage(error, "preview")).toEqual({
      key: "errors.file_cleaned_up_with_result",
      values: { filename: "page.html", result_filename: "final.html" },
    });
    expect(cleanedFileError(error)).toEqual({
      filename: "page.html",
      cleanedAt: "2026-12-08T10:00:00+00:00",
      resultArtifactId: "art_new",
      resultFilename: "final.html",
    });
    const bundle = zhCN as Bundle;
    expect(bundle.files_page.errors.file_cleaned_up_with_result).toContain("{result_filename}");
    expect((enUS as Bundle).files_page.errors.file_cleaned_up).toContain("{filename}");
  });

  it("names only the file when no final file is left", () => {
    expect(fileErrorMessage(cleaned({}), "preview")).toEqual({ key: "errors.file_cleaned_up", values: { filename: "page.html" } });
    // A result name without its id is not offered.
    expect(fileErrorMessage(cleaned({ result_filename: "final.html" }), "preview").key).toBe("errors.file_cleaned_up");
  });

  it("keeps everyone else, and callers that cannot name the file, on not-found", () => {
    expect(fileErrorMessage(new ApiError(404, "UNTRUSTED", { code: "file_not_found" }), "preview")).toEqual({ key: "errors.file_not_found" });
    expect(fileError(cleaned({}), "preview")).toBe("errors.file_not_found");
    expect(fileErrorMessage(new ApiError(410, "UNTRUSTED", { code: "file_cleaned_up" }), "preview")).toEqual({ key: "errors.file_not_found" });
  });
});
