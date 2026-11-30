import "@testing-library/jest-dom/vitest";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import type { KbFileDTO } from "@/lib/kb-api";
import messagesZh from "@/messages/zh-CN.json";
import { KbPreviewContent, kbPreviewSupported } from "./kb-preview";

afterEach(cleanup);

const file = {
  file_id: "kbf_preview",
  filename: "slides.pptx",
  mime_type: "application/vnd.ms-powerpoint",
} as KbFileDTO;

describe("KbPreviewContent", () => {
  it("renders in place, without a dialog of its own, and names a format it cannot show", () => {
    renderIntl(<KbPreviewContent file={file} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("kb-preview-unsupported")).toBeInTheDocument();
    expect(messagesZh.knowledge_base.preview.unsupported_type).toBeTruthy();
  });

  it("knows which formats the reader shows as they look", () => {
    expect(kbPreviewSupported("application/pdf")).toBe(true);
    expect(kbPreviewSupported("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(true);
    expect(kbPreviewSupported("text/markdown")).toBe(true);
    expect(kbPreviewSupported("text/plain")).toBe(true);
    expect(kbPreviewSupported("application/vnd.ms-powerpoint")).toBe(false);
    expect(kbPreviewSupported("text/csv")).toBe(false);
  });
});
