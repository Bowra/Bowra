/**
 * FileDropzone (controls standard canvas 操作 · 拖放区): one button that opens the picker, picks and drops checked for
 * type, count and size, a drag state that does not flicker over the zone's own icon and text, a refusal that names its
 * reason, the same file picked twice, busy and the compact form once a file is chosen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { FileDropzone, fileMatchesAccept } from "./file-dropzone";

afterEach(cleanup);

const zip = (name = "s.zip", size = 4) => new File(["x".repeat(size)], name, { type: "application/zip" });
const input = () => document.querySelector('input[type="file"]') as HTMLInputElement;
const zone = () => screen.getByRole("button", { name: "拖入文件，或点击选择" });
const description = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent).join(" ");
/** A drag carrying files: `items` holds what the browser exposes while dragging (kind and MIME type, no names). */
const files = (items: Array<{ type: string }>, dropped: File[] = []) => ({
  types: ["Files"],
  items: items.map((item) => ({ kind: "file", type: item.type })),
  files: dropped,
  dropEffect: "",
});

function setup(props: Partial<React.ComponentProps<typeof FileDropzone>> = {}) {
  const onFiles = vi.fn();
  const onReject = vi.fn();
  renderIntl(
    <FileDropzone accept=".zip,.md" maxBytes={10} title="拖入文件，或点击选择" hint=".zip / .md · 单个 ≤ 10 B" onFiles={onFiles} onReject={onReject} {...props} />,
  );
  return { onFiles, onReject };
}

describe("fileMatchesAccept", () => {
  it("matches extensions by name and MIME types (with wildcards) by type", () => {
    expect(fileMatchesAccept({ name: "A.ZIP", type: "" }, ".zip,.md")).toBe(true);
    expect(fileMatchesAccept({ name: "a.pdf", type: "application/pdf" }, ".zip,.md")).toBe(false);
    expect(fileMatchesAccept({ name: "a.png", type: "image/png" }, "image/*")).toBe(true);
    expect(fileMatchesAccept({ name: "a.csv", type: "text/csv" }, "")).toBe(true);
  });
});

describe("FileDropzone", () => {
  it("is one button named by its title and described by the format line that opens the hidden picker", () => {
    setup();
    expect(zone().getAttribute("type")).toBe("button");
    expect(description(zone())).toBe(".zip / .md · 单个 ≤ 10 B");
    expect(input().hidden).toBe(true);
    expect(input().tabIndex).toBe(-1);
    const click = vi.spyOn(input(), "click");
    fireEvent.click(zone());
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("puts inputTestId on the hidden file input", () => {
    const { onFiles } = setup({ inputTestId: "skill-file-input" });
    const field = screen.getByTestId<HTMLInputElement>("skill-file-input");
    expect(field).toBe(input());
    fireEvent.change(field, { target: { files: [zip()] } });
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it("checks a pick for type and size, and takes the same file again after it was cleared", () => {
    const { onFiles, onReject } = setup();
    const file = zip();
    fireEvent.change(input(), { target: { files: [file] } });
    fireEvent.change(input(), { target: { files: [file] } });
    expect(onFiles).toHaveBeenCalledTimes(2);
    expect(input().value).toBe("");
    fireEvent.change(input(), { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] } });
    fireEvent.change(input(), { target: { files: [zip("big.zip", 20)] } });
    expect(onReject.mock.calls.map(([reason]) => [reason.kind, reason.file?.name])).toEqual([["type", "a.pdf"], ["size", "big.zip"]]);
  });

  it("refuses several picked files as a batch and says how many there were", () => {
    const { onFiles, onReject } = setup();
    fireEvent.change(input(), { target: { files: [zip("a.zip"), zip("b.zip"), zip("c.zip")] } });
    expect(onFiles).not.toHaveBeenCalled();
    expect(onReject).toHaveBeenCalledWith({ kind: "count", count: 3 });
  });

  it("does not flicker while the drag crosses its own icon and text", () => {
    setup();
    const icon = zone().querySelector(".ui-dropzone__icon") as HTMLElement;
    fireEvent.dragEnter(zone(), { dataTransfer: files([{ type: "application/zip" }]) });
    expect(zone().className).toContain("is-active");
    expect(screen.getByRole("status").textContent).toBe("松开即可添加");
    fireEvent.dragEnter(icon, { dataTransfer: files([{ type: "application/zip" }]) });
    fireEvent.dragLeave(zone(), { relatedTarget: icon });
    expect(zone().className).toContain("is-active");
    fireEvent.dragLeave(icon, { relatedTarget: document.body });
    expect(zone().className).not.toContain("is-active");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("refuses several files on a single-file zone with the reason, as a batch after the drop", () => {
    const { onFiles, onReject } = setup();
    const drag = files([{ type: "application/zip" }, { type: "application/zip" }], [zip("a.zip"), zip("b.zip")]);
    fireEvent.dragEnter(zone(), { dataTransfer: drag });
    fireEvent.dragOver(zone(), { dataTransfer: drag });
    expect(zone().className).toContain("is-rejected");
    expect(drag.dropEffect).toBe("copy");
    expect(screen.getByRole("status").textContent).toBe("一次只能添加 1 个文件");
    fireEvent.drop(zone(), { dataTransfer: drag });
    expect(onFiles).not.toHaveBeenCalled();
    expect(onReject).toHaveBeenCalledWith({ kind: "count", count: 2 });
    expect(zone().className).not.toContain("is-rejected");
  });

  it("refuses a known wrong type while dragging only when it accepts MIME types, and lets uncertain drags through", () => {
    setup({ accept: "image/*" });
    const pdf = files([{ type: "application/pdf" }]);
    fireEvent.dragEnter(zone(), { dataTransfer: pdf });
    fireEvent.dragOver(zone(), { dataTransfer: pdf });
    expect(pdf.dropEffect).toBe("none");
    expect(zone().className).toContain("is-rejected");
    cleanup();
    setup();
    const markdown = files([{ type: "" }]);
    fireEvent.dragEnter(zone(), { dataTransfer: markdown });
    fireEvent.dragOver(zone(), { dataTransfer: markdown });
    expect(markdown.dropEffect).toBe("copy");
    expect(zone().className).toContain("is-active");
  });

  it("ignores text drags, and drops and clicks while busy", () => {
    const { onFiles } = setup({ busy: true });
    fireEvent.dragEnter(zone(), { dataTransfer: { types: ["text/plain"], items: [], files: [], dropEffect: "" } });
    expect(zone().className).not.toContain("is-active");
    expect(zone().getAttribute("aria-busy")).toBe("true");
    const click = vi.spyOn(input(), "click");
    fireEvent.click(zone());
    fireEvent.drop(zone(), { dataTransfer: files([{ type: "application/zip" }], [zip()]) });
    expect(click).not.toHaveBeenCalled();
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("shrinks to a compact choose-another-file target once a file is chosen", () => {
    setup({ selected: <div data-testid="card">s.zip</div> });
    expect(screen.getByTestId("card")).toBeTruthy();
    const compact = screen.getByRole("button", { name: "重新选择文件" });
    expect(compact.className).toContain("ui-dropzone--compact");
  });
});
