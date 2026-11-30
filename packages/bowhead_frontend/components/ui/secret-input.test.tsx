/**
 * SecretInput (config-form tech design §5.2): Empty, Saved and Replacing states. A stored secret never appears in an
 * input; 取消更换 drops the typed value; focus follows 更换 / 取消更换; 清除 only where the form supports it.
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { Field } from "./field";
import { SecretInput } from "./secret-input";

afterEach(() => {
  cleanup();
});

function Harness({ saved, onClear }: { saved: { hint?: string } | null; onClear?: () => void }) {
  const [value, setValue] = useState("");
  const [replacing, setReplacing] = useState(false);
  return (
    <>
      <Field id="key" label="访问密钥" hint="只发给这个服务。">
        <SecretInput value={value} onValueChange={setValue} saved={saved} replacing={replacing} onReplacingChange={setReplacing} onClear={onClear} />
      </Field>
      <output data-testid="state">{JSON.stringify({ value, replacing })}</output>
    </>
  );
}

const state = () => JSON.parse(screen.getByTestId("state").textContent ?? "{}");

describe("SecretInput", () => {
  it("Empty: a password input named by the Field, with a show/hide toggle", () => {
    renderIntl(<Harness saved={null} />);
    const input = screen.getByLabelText("访问密钥") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.autocomplete).toBe("new-password");
    expect(input.getAttribute("aria-describedby")).toBe("key-hint");
    const toggle = screen.getByRole("button", { name: "显示" });
    fireEvent.click(toggle);
    expect(input.type).toBe("text");
    // One state signal: the label changes, no aria-pressed on top of it.
    expect(screen.getByRole("button", { name: "隐藏" }).getAttribute("aria-pressed")).toBeNull();
    expect(screen.queryByRole("button", { name: "取消更换" })).toBeNull();
  });

  it("Saved: no input, the backend hint, and 更换 named with the field", () => {
    renderIntl(<Harness saved={{ hint: "尾号 9a27" }} />);
    expect(document.querySelector("input")).toBeNull();
    expect(screen.getByText("尾号 9a27")).toBeTruthy();
    const replace = screen.getByRole("button", { name: "更换 访问密钥" });
    expect(replace.getAttribute("aria-describedby")).toBe("key-saved key-hint");
    // Clicking the field label does not start a replace.
    fireEvent.click(screen.getByText("访问密钥"));
    expect(state()).toEqual({ value: "", replacing: false });
    expect(screen.queryByRole("button", { name: "清除" })).toBeNull();
  });

  it("Replacing: 更换 focuses the new input; 取消更换 drops the typed value and returns focus", () => {
    renderIntl(<Harness saved={{ hint: "尾号 9a27" }} />);
    fireEvent.click(screen.getByRole("button", { name: "更换 访问密钥" }));
    const input = screen.getByLabelText("访问密钥") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "new-secret" } });
    expect(state()).toEqual({ value: "new-secret", replacing: true });

    fireEvent.click(screen.getByRole("button", { name: "取消更换" }));
    expect(state()).toEqual({ value: "", replacing: false });
    expect(document.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "更换 访问密钥" }));
  });

  it("offers 清除 only when the form passes onClear", () => {
    const onClear = vi.fn();
    renderIntl(<Harness saved={{}} onClear={onClear} />);
    expect(screen.getByText("已保存")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
