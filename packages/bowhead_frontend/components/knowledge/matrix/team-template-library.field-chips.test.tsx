/** Team template field chips: the "+N" chip names the remaining fields joined in the interface language. */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

import { FieldChips } from "./team-template-library";

const FIELDS = ["Supplier", "Amount", "Signed on", "Expires on", "Payment terms"].map((name) => ({ name, type: "string" }));

afterEach(cleanup);

describe("FieldChips", () => {
  it("joins the remaining field names with the interface language's separator", () => {
    renderIntl(<FieldChips fields={FIELDS} max={3} />, { locale: "en-US" });
    expect(screen.getByLabelText("Another 2 fields: Expires on, Payment terms")).toBeTruthy();
    cleanup();
    renderIntl(<FieldChips fields={FIELDS} max={3} />, { locale: "zh-CN" });
    expect(screen.getByLabelText("另有 2 个字段：Expires on、Payment terms")).toBeTruthy();
  });
});
