import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Field } from "./field";
import { Notice } from "./notice";

afterEach(cleanup);

describe("Notice / Field 的 className", () => {
  it("Notice 把 className 接在基础 class 之后；不传时只有基础 class", () => {
    const { rerender } = render(<Notice tone="error" className="legacy-notice--mt12">出错了</Notice>);
    const el = screen.getByRole("alert");
    expect(el.className).toBe("settings-notice settings-notice--error legacy-notice--mt12");
    rerender(<Notice tone="muted">提示</Notice>);
    expect(screen.getByRole("status").className).toBe("settings-notice settings-notice--muted");
  });

  it("Notice 有警告色调；announce=off 的静态说明不是播报区", () => {
    const { rerender } = render(<Notice tone="warning">授权 3 天后过期。</Notice>);
    expect(screen.getByRole("status").className).toBe("settings-notice settings-notice--warning");
    rerender(<Notice tone="info" announce="off">只能查看这个模板。</Notice>);
    const note = screen.getByText("只能查看这个模板。");
    expect(note.hasAttribute("role")).toBe(false);
    expect(note.hasAttribute("aria-live")).toBe(false);
  });

  it("puts data-* attributes on the Notice root", () => {
    render(<Notice tone="error" data-testid="upload-error" data-state="rejected">文件为空。</Notice>);
    const note = screen.getByTestId("upload-error");
    expect(note).toBe(screen.getByRole("alert"));
    expect(note.getAttribute("data-state")).toBe("rejected");
  });

  it("takes an id, so a field can point aria-describedby at it", () => {
    render(
      <>
        <input aria-label="文件" aria-describedby="limit-note" />
        <Notice tone="error" id="limit-note">一次最多加 20 个文件。</Notice>
      </>,
    );
    const field = screen.getByRole("textbox", { name: "文件" });
    expect(document.getElementById(field.getAttribute("aria-describedby")!)).toBe(screen.getByRole("alert"));
  });

  it("Field 把 className 接在 settings-field 之后；不传时只有 settings-field", () => {
    const { container, rerender } = render(
      <Field id="f1" label="空间" className="legacy-space-members-workspace-field"><input id="f1" /></Field>,
    );
    expect((container.firstChild as HTMLElement).className).toBe("settings-field legacy-space-members-workspace-field");
    rerender(<Field id="f1" label="空间"><input id="f1" /></Field>);
    expect((container.firstChild as HTMLElement).className).toBe("settings-field");
  });
});
