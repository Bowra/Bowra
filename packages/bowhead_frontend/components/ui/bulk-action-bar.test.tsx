import { useRef, useState } from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { BulkActionBar } from "./bulk-action-bar";
import { Table, TableActionsCell, TableRow } from "./table";
import { TableSelectAllCell, TableSelectCell } from "./table-select-cell";
import { useSelection } from "./use-selection";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("BulkActionBar", () => {
  it("renders nothing without a selection and names the group, the count and the actions in order", () => {
    const actions = { pause: vi.fn(), archive: vi.fn(), open: vi.fn() };
    renderIntl(<BulkActionBar count={0} countLabel="已选 0 个智能体" label="批量操作所选智能体" onClear={vi.fn()} />);
    expect(screen.queryByRole("group")).toBeNull();
    cleanup();
    renderIntl(
      <BulkActionBar
        count={2}
        countLabel="已选 2 个智能体"
        label="批量操作所选智能体"
        primary={{ id: "open", label: "打开", onSelect: actions.open }}
        actions={[
          { id: "archive", label: "归档…", danger: true, onSelect: actions.archive },
          { id: "pause", label: "停用", onSelect: actions.pause },
        ]}
        onClear={vi.fn()}
      />,
    );
    const bar = screen.getByRole("group", { name: "批量操作所选智能体" });
    expect(within(bar).getByRole("status").textContent).toBe("已选 2 个智能体");
    const names = within(bar).getAllByRole("button").map((button) => button.textContent);
    expect(names).toEqual(["打开", "停用", "归档…", "取消选择"]);
    expect(within(bar).getByRole("button", { name: "归档…" }).className).toContain("settings-button--danger");
    fireEvent.click(within(bar).getByRole("button", { name: "停用" }));
    expect(actions.pause).toHaveBeenCalledTimes(1);
  });

  it("keeps a disabled action reachable with its reason and ignores its click", () => {
    const onSelect = vi.fn();
    renderIntl(
      <BulkActionBar
        count={1}
        countLabel="已选 1 个智能体"
        label="批量操作"
        actions={[{ id: "enable", label: "启用", disabled: true, disabledReason: "选中的智能体都在用", onSelect }]}
        onClear={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: "启用" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    const reason = document.getElementById(button.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("选中的智能体都在用");
    fireEvent.click(button);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows a select-all failure with Retry instead of swallowing it", () => {
    const onSelect = vi.fn();
    renderIntl(
      <BulkActionBar
        count={1}
        countLabel="已选 1 个智能体"
        label="批量操作"
        selectAll={{ label: "选择筛选出的全部 9 个智能体", onSelect, state: "error", errorLabel: "没能选中全部智能体。" }}
        onClear={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("没能选中全部智能体。");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("clears on Escape and Clear, returning focus to the header checkbox", () => {
    function Harness() {
      const headerRef = useRef<HTMLInputElement | null>(null);
      const ids = ["osa_1", "osa_2"] as const;
      const selection = useSelection<(typeof ids)[number]>({ pageIds: ids });
      return (
        <>
          <BulkActionBar
            count={selection.count}
            countLabel={`已选 ${selection.count} 个智能体`}
            label="批量操作"
            actions={[{ id: "pause", label: "停用", onSelect: vi.fn() }]}
            onClear={selection.clear}
            returnFocus={() => headerRef.current}
          />
          <Table label="我创建的智能体">
            <thead>
              <tr>
                <TableSelectAllCell ref={headerRef} state={selection.pageState} onToggle={selection.togglePage} label="选择筛选出的全部智能体" />
                <th scope="col">智能体</th>
              </tr>
            </thead>
            <tbody>
              {ids.map((id) => (
                <TableRow key={id}>
                  <TableSelectCell checked={selection.isSelected(id)} onChange={() => selection.toggle(id)} label={`选择 ${id}`} />
                  <td>{id}</td>
                </TableRow>
              ))}
            </tbody>
          </Table>
        </>
      );
    }
    renderIntl(<Harness />);
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 osa_1" }));
    const header = screen.getByRole("checkbox", { name: "选择筛选出的全部智能体" }) as HTMLInputElement;
    expect(header.indeterminate).toBe(true);
    const pause = screen.getByRole("button", { name: "停用" });
    pause.focus();
    fireEvent.keyDown(pause, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "批量操作" })).toBeNull();
    expect(document.activeElement).toBe(header);

    fireEvent.click(header);
    expect(header.checked).toBe(true);
    const clear = screen.getByRole("button", { name: "取消选择" });
    clear.focus();
    fireEvent.click(clear);
    expect(screen.queryByRole("group", { name: "批量操作" })).toBeNull();
    expect(document.activeElement).toBe(header);
  });
});

describe("selection cells in a TableRow", () => {
  it("toggle the row without opening it; the actions cell does not open it either", () => {
    const onOpen = vi.fn();
    function Harness() {
      const [checked, setChecked] = useState(false);
      return (
        <Table label="智能体">
          <tbody>
            <TableRow onOpen={onOpen}>
              <TableSelectCell checked={checked} onChange={setChecked} label="选择 商品比价" />
              <td>商品比价</td>
              <TableActionsCell><button type="button">⋯</button></TableActionsCell>
            </TableRow>
          </tbody>
        </Table>
      );
    }
    renderIntl(<Harness />);
    const box = screen.getByRole("checkbox", { name: "选择 商品比价" }) as HTMLInputElement;
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    fireEvent.click(box.closest("td")!);
    fireEvent.click(screen.getByRole("button", { name: "⋯" }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("商品比价"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
