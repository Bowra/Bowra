/**
 * Configuration form kit (docs/sprints/config-form-2026-11-29/tech-design.md §5): Field marker, read-only value and
 * context; Input / Select / Textarea / NumberInput / Checkbox take their id, description and invalid state from the
 * Field; SegmentedControl is named by the Field label when it has no name of its own.
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { Checkbox } from "./checkbox";
import { ConsoleKeyLabel, Field } from "./field";
import { focusFirstInvalid } from "./field-context";
import { Input, Select, Textarea } from "./input";
import { NumberInput } from "./number-input";
import { SecretInput } from "./secret-input";
import { Segment, SegmentedControl } from "./segmented-control";

afterEach(() => {
  cleanup();
});

describe("Field", () => {
  it("marks only optional fields, after the label, without needing the intl provider otherwise", () => {
    render(
      <Field id="name" label="名称">
        <Input value="" />
      </Field>,
    );
    expect(document.querySelector(".settings-field__marker")).toBeNull();
    cleanup();

    renderIntl(
      <Field id="uid" label="账号 UID" marker="optional">
        <Input value="" />
      </Field>,
    );
    expect(screen.getByText("可选").className).toBe("settings-field__marker");
    expect(screen.getByRole("textbox", { name: "账号 UID 可选" })).toBeTruthy();
  });

  it("announces a required field to assistive technology without marking the label", () => {
    renderIntl(
      <>
        <Field id="host" label="主机" required>
          <Input value="" />
        </Field>
        <Field id="region" label="区域" required>
          <Select value="" options={[{ value: "cn", label: "中国" }]} placeholder="选择区域" onValueChange={() => {}} />
        </Field>
        <Field id="note" label="说明" required>
          <Textarea value="" />
        </Field>
        <Field id="port" label="端口" required>
          <NumberInput value="" />
        </Field>
        <Field id="secret" label="密钥" required>
          <SecretInput value="" onValueChange={() => {}} saved={null} replacing={false} onReplacingChange={() => {}} />
        </Field>
        <Field id="alias" label="别名" required marker="optional">
          <Input value="" />
        </Field>
        <Field id="plain" label="普通">
          <Input value="" aria-required="true" />
        </Field>
      </>,
    );
    for (const id of ["host", "region", "note", "port", "secret"]) {
      expect(document.getElementById(id)?.getAttribute("aria-required"), id).toBe("true");
    }
    // No visible mark: configuration forms mark only optional fields (D1).
    expect(screen.getByText("主机").textContent).toBe("主机");
    // An optional field is never announced as required, even if both are passed.
    expect(document.getElementById("alias")?.hasAttribute("aria-required")).toBe(false);
    // Outside a required Field the caller's own aria-required stays.
    expect(document.getElementById("plain")?.getAttribute("aria-required")).toBe("true");
  });

  it("puts read-only value actions after the value on its line, outside the value text", () => {
    render(
      <Field id="token" label="令牌" readOnly={{ mono: true, actions: <button type="button">复制令牌</button> }}>
        tok_123
      </Field>,
    );
    const value = screen.getByText("tok_123");
    expect(value.className).toBe("settings-field__value-text settings-field__value-text--mono");
    const copy = screen.getByRole("button", { name: "复制令牌" });
    expect(copy.parentElement?.className).toBe("settings-field__value-actions");
    expect(copy.parentElement?.parentElement?.className).toBe("settings-field__value-row");
    expect(screen.getByRole("group", { name: "令牌" }).contains(copy)).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows a read-only value as text with its reason, not as an input", () => {
    render(
      <Field id="url" label="地址" readOnly={{ reason: "保存后不能修改。" }}>
        https://demo.datarc.cn
      </Field>,
    );
    expect(document.querySelector("input")).toBeNull();
    expect(document.querySelector("label")).toBeNull();
    const group = screen.getByRole("group", { name: "地址" });
    expect(group.textContent).toContain("https://demo.datarc.cn");
    expect(group.getAttribute("aria-describedby")).toBe("url-reason");
    expect(screen.getByText("保存后不能修改。").id).toBe("url-reason");
  });
});

describe("Input, Select, Textarea", () => {
  it("take the Field id, hint and error, and default autocomplete to off", () => {
    render(
      <Field id="base-url" label="接入地址" hint="https:// 开头" error="请填写接入地址">
        <Input type="url" value="" mono onValueChange={vi.fn()} />
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: "接入地址" }) as HTMLInputElement;
    expect(input.id).toBe("base-url");
    expect(input.getAttribute("aria-describedby")).toBe("base-url-hint base-url-error");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.autocomplete).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.className).toBe("ui-input ui-input--full ui-input--mono");
  });

  it("let explicit props win over the Field and report typed values", () => {
    const onValueChange = vi.fn();
    const onChange = vi.fn();
    render(
      <Field id="field-id" label="名称" error="错">
        <Input id="own-id" value="" invalid={false} autoComplete="organization" aria-describedby="extra" width="compact" size="sm" onChange={onChange} onValueChange={onValueChange} />
      </Field>,
    );
    const input = document.getElementById("own-id") as HTMLInputElement;
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBe("field-id-error extra");
    expect(input.autocomplete).toBe("organization");
    expect(input.className).toBe("ui-input ui-input--compact ui-input--sm");
    fireEvent.change(input, { target: { value: "abc" } });
    expect(onValueChange).toHaveBeenCalledWith("abc");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("Input shows a prefix inside its box without adding it to the value or the name", () => {
    const onValueChange = vi.fn();
    render(
      <Field id="identifier" label="标识名称" error="格式不对">
        <Input value="sales" prefix="#" mono width="compact" className="extra" onValueChange={onValueChange} />
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: "标识名称" }) as HTMLInputElement;
    const box = input.parentElement as HTMLElement;
    expect(box.className).toBe("ui-input ui-input--compact ui-input--mono ui-input-affix extra");
    expect(input.className).toBe("ui-input-affix__control");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("identifier-error");
    const prefix = screen.getByText("#");
    expect(prefix.getAttribute("aria-hidden")).toBe("true");
    fireEvent.mouseDown(prefix);
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "sales-2" } });
    expect(onValueChange).toHaveBeenCalledWith("sales-2");
  });

  it("Input takes date and time types and still reads the Field", () => {
    render(
      <Field id="from" label="开始时间" hint="按本地时间">
        <Input type="datetime-local" value="2026-11-30T09:00" />
      </Field>,
    );
    const input = document.getElementById("from") as HTMLInputElement;
    expect(input.type).toBe("datetime-local");
    expect(input.value).toBe("2026-11-30T09:00");
    expect(input.getAttribute("aria-describedby")).toBe("from-hint");
  });

  it("Select renders a disabled placeholder before data options", () => {
    const onValueChange = vi.fn();
    render(
      <Field id="protocol" label="调用协议">
        <Select value="" placeholder="选择协议" options={[{ value: "a", label: "dashscope_native" }, { value: "b", label: "openai", disabled: true }]} onValueChange={onValueChange} />
      </Field>,
    );
    const select = screen.getByRole("combobox", { name: "调用协议" }) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => [o.value, o.disabled])).toEqual([["", true], ["a", false], ["b", true]]);
    fireEvent.change(select, { target: { value: "a" } });
    expect(onValueChange).toHaveBeenCalledWith("a");
  });

  it("Select disabled with a reason beside it stays focusable, is described by it and ignores changes", () => {
    const onValueChange = vi.fn();
    render(
      <Field id="merge" label="合并到">
        <Select value="a" disabled disabledReasonId="merge-reason" onValueChange={onValueChange} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />
      </Field>,
    );
    const select = screen.getByRole("combobox", { name: "合并到" }) as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect(select.getAttribute("aria-disabled")).toBe("true");
    expect(select.getAttribute("aria-describedby")).toBe("merge-reason");
    expect(fireEvent.mouseDown(select)).toBe(false);
    expect(document.activeElement).toBe(select);
    fireEvent.change(select, { target: { value: "b" } });
    expect(onValueChange).not.toHaveBeenCalled();
    cleanup();

    render(<Select aria-label="合并到" value="a" disabled options={[{ value: "a", label: "A" }]} />);
    expect((screen.getByRole("combobox", { name: "合并到" }) as HTMLSelectElement).disabled).toBe(true);
  });

  it("Textarea while busy is read-only but focusable and announced as busy", () => {
    const onValueChange = vi.fn();
    render(
      <Field id="brief" label="工作说明">
        <Textarea value="草稿" busy onValueChange={onValueChange} />
      </Field>,
    );
    const box = screen.getByRole("textbox", { name: "工作说明" }) as HTMLTextAreaElement;
    expect(box.readOnly).toBe(true);
    expect(box.disabled).toBe(false);
    expect(box.getAttribute("aria-busy")).toBe("true");
    box.focus();
    expect(document.activeElement).toBe(box);
    cleanup();

    render(<Textarea aria-label="工作说明" value="草稿" />);
    const idle = screen.getByRole("textbox", { name: "工作说明" }) as HTMLTextAreaElement;
    expect(idle.readOnly).toBe(false);
    expect(idle.getAttribute("aria-busy")).toBeNull();
  });

  it("Textarea defaults to three rows and can fix its height", () => {
    render(
      <Field id="summary" label="一句话介绍">
        <Textarea value="通过联网检索获取商品价格" resize="none" />
      </Field>,
    );
    const area = screen.getByRole("textbox", { name: "一句话介绍" }) as HTMLTextAreaElement;
    expect(area.rows).toBe(3);
    expect(area.className).toBe("ui-input ui-input--full ui-textarea ui-input--fixed");
  });
});

describe("NumberInput", () => {
  it("is a compact text box whose unit is part of its description", () => {
    const onValueChange = vi.fn();
    render(
      <Field id="timeout" label="超时" hint="1–600">
        <NumberInput value="120" unit="分钟" onValueChange={onValueChange} />
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: "超时" }) as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("numeric");
    expect(input.getAttribute("aria-describedby")).toBe("timeout-unit timeout-hint");
    expect(document.getElementById("timeout-unit")?.textContent).toBe("分钟");
    expect(input.className).toContain("ui-input--compact");
    // A partial value is kept as typed; the caller validates.
    fireEvent.change(input, { target: { value: "1e" } });
    expect(onValueChange).toHaveBeenCalledWith("1e");
  });
});

describe("Checkbox", () => {
  function Harness({ busy = false, disabled = false }: { busy?: boolean; disabled?: boolean }) {
    const [on, setOn] = useState(false);
    return (
      <Checkbox
        checked={on}
        onCheckedChange={setOn}
        busy={busy}
        disabled={disabled}
        label="群聊里也回答"
        description="被 @ 时回答。"
        disabledReason="先连接飞书。"
      />
    );
  }

  it("is a labelled row with its description, and toggles from the whole row", () => {
    render(<Harness />);
    const box = screen.getByRole("checkbox", { name: "群聊里也回答" }) as HTMLInputElement;
    expect(box.getAttribute("aria-describedby")).toBe(`${box.id}-desc`);
    fireEvent.click(screen.getByText("群聊里也回答"));
    expect(box.checked).toBe(true);
  });

  it("shows why it is disabled, and ignores changes while busy", () => {
    render(<Harness disabled />);
    const box = screen.getByRole("checkbox", { name: "群聊里也回答" }) as HTMLInputElement;
    // Still focusable so the reason can be reached; changes are ignored.
    expect(box.disabled).toBe(false);
    expect(box.getAttribute("aria-disabled")).toBe("true");
    expect(box.getAttribute("aria-describedby")).toBe(`${box.id}-desc ${box.id}-reason`);
    expect(screen.getByText("先连接飞书。")).toBeTruthy();
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    cleanup();

    render(<Checkbox checked={false} onCheckedChange={vi.fn()} disabled label="群聊里也回答" />);
    expect((screen.getByRole("checkbox", { name: "群聊里也回答" }) as HTMLInputElement).disabled).toBe(true);
    cleanup();

    render(<Harness busy />);
    const busyBox = screen.getByRole("checkbox", { name: "群聊里也回答" }) as HTMLInputElement;
    expect(busyBox.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(busyBox);
    expect(busyBox.checked).toBe(false);
    expect(screen.queryByText("先连接飞书。")).toBeNull();
  });

  it("stays focusable when one reason for the whole list is shown elsewhere, without repeating it", () => {
    const onCheckedChange = vi.fn();
    render(
      <>
        <p id="kb-limit">最多选 5 个知识库。</p>
        <Checkbox label="销售知识库" checked={false} disabled disabledReasonId="kb-limit" onCheckedChange={onCheckedChange} />
      </>,
    );
    const box = screen.getByRole("checkbox", { name: "销售知识库" }) as HTMLInputElement;
    expect(box.disabled).toBe(false);
    expect(box.getAttribute("aria-disabled")).toBe("true");
    expect(box.getAttribute("aria-describedby")).toBe("kb-limit");
    expect(document.querySelectorAll(".ui-check__reason")).toHaveLength(0);
    fireEvent.click(box);
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it("keeps a reason without a visible label for screen readers, so the description resolves", () => {
    render(<Checkbox aria-label="选择 报告 A" checked={false} disabled disabledReason="正在导出，不能选择。" onCheckedChange={() => {}} />);
    const box = screen.getByRole("checkbox", { name: "选择 报告 A" }) as HTMLInputElement;
    expect(box.disabled).toBe(false);
    expect(box.getAttribute("aria-disabled")).toBe("true");
    const describedBy = box.getAttribute("aria-describedby") ?? "";
    const reason = document.getElementById(describedBy);
    expect(reason?.textContent).toBe("正在导出，不能选择。");
    expect(reason?.className).toBe("sr-only");
  });

  it("sets the native mixed state without a label for selection cells", () => {
    render(<Checkbox checked={false} indeterminate onCheckedChange={vi.fn()} aria-label="全选" />);
    const box = screen.getByRole("checkbox", { name: "全选" }) as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    expect(box.closest("label")).toBeNull();
  });
});

describe("ConsoleKeyLabel", () => {
  it("adds the console's name after the label, and leaves it out when the label already is that name", () => {
    render(
      <>
        <Field id="app-id" label={<ConsoleKeyLabel label="应用 ID" consoleKey="APP_ID" />}>
          <Input value="" />
        </Field>
        <Field id="client-id" label={<ConsoleKeyLabel label="Client ID" consoleKey="Client ID" />}>
          <Input value="" />
        </Field>
      </>,
    );
    expect(screen.getByRole("textbox", { name: "应用 ID APP_ID" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Client ID" })).toBeTruthy();
    expect(document.querySelectorAll(".settings-field__key")).toHaveLength(1);
  });

  it("names a checkbox inside a Field by its own text, not the Field label", () => {
    render(
      <Field id="answers" label="频道公开回答">
        <Checkbox checked={false} onCheckedChange={vi.fn()} label="允许公开回答" />
      </Field>,
    );
    expect(screen.getByRole("checkbox", { name: "允许公开回答" })).toBeTruthy();
  });
});

describe("SegmentedControl inside a Field", () => {
  it("is named and described by the Field when it has no name of its own", () => {
    render(
      <Field id="auth" label="认证方式" hint="服务需要鉴权时选择。">
        <SegmentedControl value="bearer" onValueChange={vi.fn()}>
          <Segment value="none">无需认证</Segment>
          <Segment value="bearer">Bearer</Segment>
        </SegmentedControl>
      </Field>,
    );
    const group = screen.getByRole("radiogroup", { name: "认证方式" });
    expect(group.getAttribute("aria-describedby")).toBe("auth-hint");
  });

  it("keeps an explicit name", () => {
    render(
      <Field id="auth" label="认证方式">
        <SegmentedControl value="none" onValueChange={vi.fn()} aria-label="鉴权">
          <Segment value="none">无需认证</Segment>
        </SegmentedControl>
      </Field>,
    );
    const group = screen.getByRole("radiogroup", { name: "鉴权" });
    expect(group.getAttribute("aria-labelledby")).toBeNull();
  });
});

describe("focusFirstInvalid", () => {
  function SaveHarness() {
    const [errors, setErrors] = useState<{ name?: string; key?: string }>({});
    const save = () => {
      setErrors({ key: "请填写密钥。" });
      focusFirstInvalid();
    };
    return (
      <>
        <Input aria-label="对话框外" value="" invalid onChange={() => {}} />
        <div role="dialog" aria-label="添加">
          <Field id="name" label="名称" error={errors.name}>
            <Input value="ok" onChange={() => {}} />
          </Field>
          <Field id="key" label="密钥" error={errors.key}>
            <Input value="" onChange={() => {}} />
          </Field>
          <button type="button" onClick={save}>
            保存
          </button>
        </div>
      </>
    );
  }

  it("moves focus from Save to the first invalid field in the same dialog", async () => {
    render(<SaveHarness />);
    const save = screen.getByRole("button", { name: "保存" });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("密钥")));
  });
});
