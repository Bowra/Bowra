import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push }) }));

import { Table, TableActionsCell, TableGroupRow, TableRow } from "./table";

function PortaledItem() {
  return createPortal(<div data-testid="portaled-item">Remove</div>, document.body);
}

function renderRow(props: { href?: string; onOpen?: () => void; selected?: boolean } = { href: "/knowledge/kb_1/" }) {
  return render(
    <Table label="Knowledge bases">
      <tbody>
        <TableRow {...props} data-testid="row">
          <td>
            {/* A fragment link: jsdom does not implement document navigation. */}
            <a href="#handbook" data-testid="name">Handbook</a>
            <span data-testid="text">Team handbook</span>
          </td>
          <td>
            <input type="checkbox" aria-label="Select Handbook" />
          </td>
          <TableActionsCell data-testid="actions">
            <button type="button">⋯</button>
            <span data-testid="actions-gap">gap</span>
            <PortaledItem />
          </TableActionsCell>
        </TableRow>
      </tbody>
    </Table>,
  );
}

beforeEach(() => push.mockClear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Table", () => {
  it("renders the shared frame around a ui-table with its accessible name", () => {
    const { container } = render(
      <Table label="Members" className="legacy-members-table" frameClassName="members-frame">
        <tbody><tr><td>Ada</td></tr></tbody>
      </Table>,
    );
    const frame = container.firstElementChild as HTMLElement;
    expect(frame.className.split(" ")).toEqual(["settings-table-frame", "ui-table-frame", "members-frame"]);
    const table = screen.getByRole("table", { name: "Members" });
    expect(table.parentElement).toBe(frame);
    expect(table.className.split(" ")).toEqual(["ui-table", "legacy-members-table"]);
    expect(table.querySelector("colgroup")).toBeNull();
  });

  it("adds the grid and fixed variants and renders column widths as a colgroup", () => {
    render(
      <Table label="Costs" grid fixed columns={[null, "8rem", "20%"]}>
        <tbody><tr><td>a</td><td>b</td><td>c</td></tr></tbody>
      </Table>,
    );
    const table = screen.getByRole("table", { name: "Costs" });
    expect(table.classList.contains("ui-table--grid")).toBe(true);
    expect(table.classList.contains("ui-table--fixed")).toBe(true);
    const cols = Array.from(table.querySelectorAll("colgroup > col")) as HTMLTableColElement[];
    expect(cols.map((col) => col.style.width)).toEqual(["", "8rem", "20%"]);
  });

  it("leaves the frame to the caller when frame is false", () => {
    const { container } = render(
      <div className="caller-frame">
        <Table frame={false} className="access-table" label="Resource grants">
          <tbody><tr><td>x</td></tr></tbody>
        </Table>
      </div>,
    );
    const table = container.querySelector("table")!;
    expect(table.parentElement?.className).toBe("caller-frame");
    expect(container.querySelector(".ui-table-frame")).toBeNull();
    expect(table.className).toBe("ui-table access-table");
  });
});

describe("TableRow", () => {
  it("opens the row's route on a plain click anywhere on the row", () => {
    renderRow();
    const row = screen.getByTestId("row");
    expect(row.classList.contains("ui-table-row--openable")).toBe(true);
    fireEvent.click(screen.getByTestId("text"));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/knowledge/kb_1/");
  });

  it("ignores modified and non-primary clicks so the browser keeps them", () => {
    renderRow();
    const text = screen.getByTestId("text");
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      fireEvent.click(text, modifier);
    }
    expect(push).not.toHaveBeenCalled();
  });

  it("does not open after a drag that selected text", () => {
    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "Team hand" } as Selection);
    renderRow();
    fireEvent.click(screen.getByTestId("text"));
    expect(push).not.toHaveBeenCalled();
  });

  it("leaves the name link and checkboxes to themselves", () => {
    renderRow();
    fireEvent.click(screen.getByTestId("name"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Handbook" }));
    expect(push).not.toHaveBeenCalled();
  });

  it("never opens from the actions cell, including a menu portaled out of it", () => {
    renderRow();
    fireEvent.click(screen.getByRole("button", { name: "⋯" }));
    fireEvent.click(screen.getByTestId("actions-gap"));
    const portaled = screen.getByTestId("portaled-item");
    expect(screen.getByTestId("row").contains(portaled)).toBe(false);
    fireEvent.click(portaled);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByTestId("actions").classList.contains("ui-table-actions")).toBe(true);
  });

  it("calls onOpen instead of routing when given", () => {
    const onOpen = vi.fn();
    renderRow({ onOpen });
    fireEvent.click(screen.getByTestId("text"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it("marks the selected row with aria-selected and leaves plain rows unmarked and unopenable", () => {
    const { rerender } = renderRow({ href: "/knowledge/kb_1/", selected: true });
    expect(screen.getByTestId("row").getAttribute("aria-selected")).toBe("true");
    rerender(
      <Table label="Knowledge bases">
        <tbody>
          <TableRow data-testid="row" className="row--creator"><td data-testid="text">Ada</td></TableRow>
        </tbody>
      </Table>,
    );
    const row = screen.getByTestId("row");
    expect(row.hasAttribute("aria-selected")).toBe(false);
    expect(row.className).toBe("row--creator");
    fireEvent.click(screen.getByTestId("text"));
    expect(push).not.toHaveBeenCalled();
  });
});

describe("TableGroupRow", () => {
  it("heads a group with its title, details and actions, and opens or closes only from its title", () => {
    const onOpenChange = vi.fn();
    const selectAll = vi.fn();
    render(
      <Table label="Tools">
        <tbody aria-label="Shopify">
          <TableGroupRow
            colSpan={4}
            title="Shopify"
            kind="Team connection"
            count="2 of 6 selected"
            note={null}
            open={false}
            onOpenChange={onOpenChange}
            actions={<button type="button" onClick={selectAll}>Select all</button>}
          />
        </tbody>
      </Table>,
    );
    const header = screen.getByRole("rowheader");
    expect(header.getAttribute("scope")).toBe("rowgroup");
    expect(header.getAttribute("colspan")).toBe("4");
    expect(header.textContent).toContain("Team connection");
    expect(header.textContent).toContain("2 of 6 selected");
    const toggle = screen.getByRole("button", { name: "Shopify" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(selectAll).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("has no button when the group does not open and close", () => {
    render(
      <Table label="Skills">
        <tbody>
          <TableGroupRow colSpan={3} title="Team Skills" />
        </tbody>
      </Table>,
    );
    expect(screen.getByRole("rowheader").textContent).toBe("Team Skills");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("puts cells after the header cell in the same row, so a group value lines up with its column", () => {
    render(
      <Table label="Tools">
        <tbody aria-label="Data">
          <TableGroupRow
            colSpan={2}
            title="Data"
            cells={
              <>
                <td>
                  <button type="button" role="switch" aria-checked="true" aria-label="Group switch: Data" />
                </td>
                <td />
              </>
            }
          />
        </tbody>
      </Table>,
    );
    const header = screen.getByRole("rowheader");
    expect(header.getAttribute("colspan")).toBe("2");
    const row = header.closest("tr")!;
    expect(row.className).toContain("ui-table-group-row");
    expect(Array.from(row.children).map((cell) => cell.tagName)).toEqual(["TH", "TD", "TD"]);
    expect(row.children[1]!.contains(screen.getByRole("switch", { name: "Group switch: Data" }))).toBe(true);
  });
});
