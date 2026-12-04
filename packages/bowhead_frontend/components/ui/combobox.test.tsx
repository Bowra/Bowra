/**
 * Combobox (controls standard canvas 浮层 · 搜索选择; spike docs/sprints/ui-controls-build-2026-11-30/spike-c16): focus
 * stays in the input while the arrows move an aria-activedescendant highlight; unavailable options are reachable but not
 * picked; groups, status, Retry, Load more; IME composition neither navigates nor searches; Esc closes only the list;
 * results of an older search never get picked by a quick Enter (`optionsQuery`).
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { Combobox, type ComboboxOption, type ComboboxStatus } from "./combobox";
import { Field } from "./field";

afterEach(cleanup);

const PEOPLE: ComboboxOption[] = [
  { key: "u1", label: "周明", meta: "zhou.m***@example.com", group: "people" },
  { key: "u2", label: "周雅", meta: "zhou.y***@example.com", group: "people" },
  { key: "u3", label: "周晓", meta: "zhou.x***@example.com", disabled: true, reason: "已在名单里", group: "people" },
  { key: "g1", label: "周报审阅组", meta: "6 名成员", group: "groups" },
];
const GROUPS = [
  { key: "groups", label: "群组" },
  { key: "people", label: "人" },
];

function Harness({
  options = PEOPLE,
  status,
  more,
  presentation = "floating",
  onSelect = () => undefined,
  onQueryChange,
}: {
  options?: ComboboxOption[];
  status?: ComboboxStatus;
  more?: ComboboxOption[];
  presentation?: "floating" | "inline";
  onSelect?: (option: ComboboxOption) => void;
  onQueryChange?: (query: string) => void;
}) {
  const [value, setValue] = useState("");
  const [list, setList] = useState(options);
  const [loading, setLoading] = useState(false);
  return (
    <>
      <Combobox
        label="按姓名搜索成员或群组"
        inputValue={value}
        onInputValueChange={setValue}
        onQueryChange={onQueryChange}
        options={list}
        groups={GROUPS}
        listLabel="搜索结果"
        status={status}
        presentation={presentation}
        loadMore={more ? { loading, onLoadMore: () => setLoading(true) } : undefined}
        onSelect={(option) => {
          onSelect(option);
          setValue("");
        }}
      />
      {more ? (
        <button type="button" onClick={() => { setList((current) => [...current, ...more]); setLoading(false); }}>
          到达
        </button>
      ) : null}
      <button type="button">之后</button>
    </>
  );
}

const input = () => screen.getByRole("combobox", { name: "按姓名搜索成员或群组" });
const active = () => {
  const id = input().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id)?.querySelector(".ui-combobox__label")?.textContent : null;
};
const openList = () => {
  input().focus();
  fireEvent.focus(input());
};

describe("Combobox", () => {
  it("opens on focus as a named listbox, grouped in the given order, with the first option highlighted", () => {
    renderIntl(<Harness />);
    expect(input().getAttribute("aria-expanded")).toBe("false");
    openList();
    const listbox = screen.getByRole("listbox", { name: "搜索结果" });
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(input().getAttribute("aria-controls")).toBe(listbox.id);
    expect(screen.getAllByRole("group").map((group) => group.getAttribute("aria-labelledby") && document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent)).toEqual(["群组", "人"]);
    expect(screen.getAllByRole("option").map((option) => option.querySelector(".ui-combobox__label")?.textContent)).toEqual(["周报审阅组", "周明", "周雅", "周晓"]);
    expect(active()).toBe("周报审阅组");
  });

  it("moves the highlight with the keys while focus stays in the input, reaching an unavailable option", () => {
    renderIntl(<Harness />);
    openList();
    const seen: Array<string | null | undefined> = [];
    for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "Home", "End", "PageUp", "PageDown", "ArrowUp"]) {
      fireEvent.keyDown(input(), { key });
      seen.push(active());
    }
    expect(seen).toEqual(["周明", "周雅", "周晓", "周晓", "周报审阅组", "周晓", "周报审阅组", "周晓", "周雅"]);
    expect(document.activeElement).toBe(input());
    const unavailable = screen.getByRole("option", { name: /周晓/ });
    expect(unavailable.getAttribute("aria-disabled")).toBe("true");
    expect(unavailable.textContent).toContain("已在名单里");
  });

  it("picks with Enter or a click, never an unavailable option, and closes the list", () => {
    const onSelect = vi.fn();
    renderIntl(<Harness onSelect={onSelect} />);
    openList();
    fireEvent.keyDown(input(), { key: "End" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSelect.mock.calls.map(([option]) => option.key)).toEqual(["u2"]);
    expect(input().getAttribute("aria-expanded")).toBe("false");
    openList();
    const option = screen.getByRole("option", { name: /周明/ });
    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);
    expect(onSelect.mock.calls.map(([picked]) => picked.key)).toEqual(["u2", "u1"]);
  });

  it("closes only the list on Esc, keeping the text, and closes when focus leaves", () => {
    renderIntl(<Harness />);
    openList();
    fireEvent.change(input(), { target: { value: "周" } });
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect((input() as HTMLInputElement).value).toBe("周");
    openList();
    expect(input().getAttribute("aria-expanded")).toBe("true");
    fireEvent.blur(input(), { relatedTarget: screen.getByRole("button", { name: "之后" }) });
    expect(input().getAttribute("aria-expanded")).toBe("false");
  });

  it("does not navigate, pick or search while an IME is composing", () => {
    const onQueryChange = vi.fn();
    const onSelect = vi.fn();
    renderIntl(<Harness onQueryChange={onQueryChange} onSelect={onSelect} />);
    openList();
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: "zh" } });
    fireEvent.keyDown(input(), { key: "ArrowDown", keyCode: 229 });
    fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
    expect(active()).toBe("周报审阅组");
    expect(onSelect).not.toHaveBeenCalled();
    expect(onQueryChange).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: "周" } });
    fireEvent.compositionEnd(input());
    expect(onQueryChange.mock.calls).toEqual([["周"]]);
    fireEvent.change(input(), { target: { value: "周明" } });
    expect(onQueryChange.mock.calls.at(-1)).toEqual(["周明"]);
  });

  it("reads the status politely and offers Retry, also on Enter when nothing is listed", () => {
    const onRetry = vi.fn();
    renderIntl(<Harness options={[]} status={{ kind: "error", text: "没能搜索通讯录", onRetry }} />);
    openList();
    expect(screen.getByRole("status").textContent).toBe("没能搜索通讯录");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("loads more after the list and keeps the highlight when the page is appended", () => {
    renderIntl(<Harness more={[{ key: "u9", label: "周静", group: "people" }]} />);
    openList();
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(active()).toBe("周明");
    const more = screen.getByRole("button", { name: "加载更多" });
    expect(more.closest('[role="listbox"]')).toBeNull();
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "正在加载…" }).getAttribute("aria-busy")).toBe("true");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "到达" }));
    });
    openList();
    expect(screen.getAllByRole("option")).toHaveLength(5);
    expect(active()).toBe("周明");
  });

  it("renders the list in place when inline", () => {
    const { container } = renderIntl(<Harness presentation="inline" />);
    openList();
    const listbox = screen.getByRole("listbox");
    expect(container.contains(listbox)).toBe(true);
    expect(listbox.closest(".ui-combobox__popup")?.className).toContain("ui-combobox__popup--inline");
  });

  describe("results of an older search (optionsQuery)", () => {
    /** An async caller: `answered` is the text the shown results were found for; the test answers by hand. */
    function AsyncHarness({ onSelect, status, more }: { onSelect: (option: ComboboxOption) => void; status?: ComboboxStatus; more?: boolean }) {
      const [value, setValue] = useState("");
      const [answered, setAnswered] = useState("");
      return (
        <>
          <Combobox
            label="按姓名搜索成员或群组"
            inputValue={value}
            onInputValueChange={setValue}
            options={answered === "" ? PEOPLE : PEOPLE.filter((option) => String(option.label).includes(answered))}
            optionsQuery={answered}
            groups={GROUPS}
            listLabel="搜索结果"
            status={status}
            loadMore={more ? { loading: false, onLoadMore: () => undefined } : undefined}
            presentation="floating"
            onSelect={onSelect}
          />
          <button type="button" onClick={() => setAnswered(value.trim())}>
            答复
          </button>
        </>
      );
    }
    const labels = () => screen.queryAllByRole("option").map((option) => option.querySelector(".ui-combobox__label")?.textContent);

    it("narrows to options that contain the new text until the answer arrives, so a quick Enter picks a match", () => {
      const onSelect = vi.fn();
      renderIntl(<AsyncHarness onSelect={onSelect} more />);
      openList();
      expect(screen.getByRole("button", { name: "加载更多" })).toBeTruthy();
      fireEvent.change(input(), { target: { value: "周雅" } });
      expect(labels()).toEqual(["周雅"]);
      expect(screen.queryByRole("button", { name: "加载更多" })).toBeNull();
      fireEvent.keyDown(input(), { key: "Enter" });
      expect(onSelect.mock.calls.map(([option]) => option.key)).toEqual(["u2"]);
    });

    it("reads Searching… instead of a stale list or a stale 'nothing found', and never picks while nothing matches", () => {
      const onSelect = vi.fn();
      renderIntl(<AsyncHarness onSelect={onSelect} status={{ kind: "empty", text: "没有找到" }} />);
      openList();
      fireEvent.change(input(), { target: { value: "林" } });
      expect(labels()).toEqual([]);
      expect(screen.getByRole("status").textContent).toBe("正在搜索…");
      fireEvent.keyDown(input(), { key: "Enter" });
      expect(onSelect).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "答复" }));
      expect(screen.getByRole("status").textContent).toBe("没有找到");
    });

    it("does not narrow by partial pinyin while an IME is composing", () => {
      renderIntl(<AsyncHarness onSelect={() => undefined} />);
      openList();
      fireEvent.compositionStart(input());
      fireEvent.change(input(), { target: { value: "zh" } });
      expect(labels()).toEqual(["周报审阅组", "周明", "周雅", "周晓"]);
      fireEvent.change(input(), { target: { value: "周明" } });
      fireEvent.compositionEnd(input());
      expect(labels()).toEqual(["周明"]);
    });
  });

  it("takes the Field's id, description and invalid state inside a form kit Field", () => {
    renderIntl(
      <Field id="member-search" label="团队成员" hint="按姓名或邮箱搜索" error="请选择一位成员">
        <Combobox label="团队成员" listLabel="团队成员" inputValue="" onInputValueChange={() => {}} options={[]} onSelect={() => {}} />
      </Field>,
    );
    const input = screen.getByRole("combobox", { name: "团队成员" });
    const label = screen.getByText("团队成员", { selector: "label" });
    expect(input.id).toBe("member-search");
    expect(label.getAttribute("for")).toBe(input.id);
    expect(input.hasAttribute("aria-label")).toBe(false);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const described = (input.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described.join(" ")).toContain("按姓名或邮箱搜索");
  });
});
