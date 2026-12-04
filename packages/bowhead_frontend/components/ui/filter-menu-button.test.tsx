/**
 * jsdom drops the space after "Label:" from computed names (browsers keep it), so names built from the
 * "Label: value" text are checked as text content.
 *
 * FilterMenuButton: one value (radio items that close the menu), several values (checkbox items that keep it open),
 * labelled single-choice groups (a sort's field and order), option descriptions, a trailing action and a leading icon
 * that stands in for the visible label while the accessible name keeps it.
 */
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { FilterMenuButton, type FilterMenuGroup } from "./filter-menu-button";
import { MENU_DESCRIPTION_ATTR } from "./menu";

afterEach(cleanup);

const format = (value: string) => `Status: ${value}`;
const STATUS = [
  { value: "processing", label: "Processing", description: "Parsing has not finished" },
  { value: "done", label: "Done" },
  { value: "failed", label: "Failed" },
] as const;
type Status = (typeof STATUS)[number]["value"];

function Multiple({ initial = [], onChange }: { initial?: Status[]; onChange?: (value: Status[]) => void }) {
  const [value, setValue] = useState<Status[]>(initial);
  return (
    <FilterMenuButton<Status>
      multiple
      value={value}
      options={[...STATUS]}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
      format={format}
      menuLabel="Status"
      active={value.length > 0}
      action={value.length ? { label: "Clear status", onSelect: () => setValue([]) } : undefined}
      testId="status"
    />
  );
}

describe("one value", () => {
  it("reads Label: Value, checks the current radio item, and closes on a pick with focus back on the button", async () => {
    const onChange = vi.fn();
    renderIntl(
      <FilterMenuButton
        value="d30"
        options={[
          { value: "all", label: "All Time" },
          { value: "d30", label: "Last 30 Days" },
        ]}
        onChange={onChange}
        format={(value) => `Date: ${value}`}
        menuLabel="Date"
        active
        testId="date"
      />,
    );
    const button = screen.getByTestId("date");
    expect(button).toHaveTextContent(/^Date: Last 30 Days$/);
    expect(button).toHaveAttribute("data-active", "true");
    fireEvent.click(button);
    const menu = await screen.findByTestId("date-menu");
    expect(within(menu).getByRole("menuitemradio", { name: "Last 30 Days" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "All Time" }));
    expect(onChange).toHaveBeenCalledWith("all");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(button).toHaveFocus();
  });
});

describe("multiple", () => {
  it("shows the label alone with nothing picked, the picked labels in menu order, and the count past two", () => {
    renderIntl(<Multiple />);
    const button = screen.getByTestId("status");
    expect(button).toHaveAccessibleName("Status");
    expect(button).not.toHaveAttribute("data-active");
    cleanup();
    renderIntl(<Multiple initial={["failed", "done"]} />, { locale: "en-US" });
    expect(screen.getByTestId("status")).toHaveTextContent(/^Status: Done, Failed$/);
    cleanup();
    renderIntl(<Multiple initial={["failed", "done", "processing"]} />, { locale: "en-US" });
    expect(screen.getByTestId("status")).toHaveTextContent(/^Status: 3$/);
  });

  it("toggles checkbox items without closing the menu and reports the whole value", async () => {
    const onChange = vi.fn();
    renderIntl(<Multiple initial={["done"]} onChange={onChange} />, { locale: "en-US" });
    fireEvent.click(screen.getByTestId("status"));
    const menu = await screen.findByTestId("status-menu");
    const failed = within(menu).getByRole("menuitemcheckbox", { name: "Failed" });
    fireEvent.click(failed);
    expect(onChange).toHaveBeenLastCalledWith(["done", "failed"]);
    expect(failed).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Done" }));
    expect(onChange).toHaveBeenLastCalledWith(["failed"]);
    expect(screen.getByTestId("status-menu")).toBeInTheDocument();
    expect(screen.getByTestId("status")).toHaveTextContent(/^Status: Failed$/);
  });

  it("gives an option a second line as its description, and ends with the action after a separator", async () => {
    renderIntl(<Multiple initial={["done"]} />);
    fireEvent.click(screen.getByTestId("status"));
    const menu = await screen.findByTestId("status-menu");
    const processing = within(menu).getByRole("menuitemcheckbox", { name: "Processing" });
    expect(processing).toHaveAccessibleDescription("Parsing has not finished");
    expect(processing.querySelector(`[${MENU_DESCRIPTION_ATTR}]`)).not.toBeNull();
    const clear = within(menu).getByRole("menuitem", { name: "Clear status" });
    expect(clear.previousElementSibling).toHaveAttribute("role", "separator");
    fireEvent.click(clear);
    await waitFor(() => expect(screen.queryByTestId("status-menu")).toBeNull());
    expect(screen.getByTestId("status")).toHaveAccessibleName("Status");
    expect(screen.getByTestId("status")).toHaveFocus();
  });

  it("uses valueText instead of the default summary", () => {
    renderIntl(
      <FilterMenuButton<Status>
        multiple
        value={["done", "failed", "processing"]}
        options={[...STATUS]}
        onChange={vi.fn()}
        valueText="Processing + 2 more"
        format={format}
        menuLabel="Status"
        active
      />,
    );
    expect(screen.getByRole("button")).toHaveTextContent(/^Status: Processing \+ 2 more$/);
  });
});

describe("groups", () => {
  function Sort({ onField, onOrder, valueText }: { onField: (v: string) => void; onOrder: (v: string) => void; valueText?: string }) {
    const groups: FilterMenuGroup[] = [
      {
        label: "Sort By",
        value: "size",
        options: [
          { value: "date", label: "Upload Date" },
          { value: "size", label: "Size" },
        ],
        onChange: onField,
      },
      {
        label: "Order",
        value: "desc",
        options: [
          { value: "desc", label: "Largest First" },
          { value: "asc", label: "Smallest First" },
        ],
        onChange: onOrder,
      },
    ];
    return (
      <FilterMenuButton
        groups={groups}
        valueText={valueText}
        format={(value) => `Sort: ${value}`}
        menuLabel="Sort"
        icon={<svg data-testid="sort-icon" />}
        active={false}
        testId="sort"
      />
    );
  }

  it("lists labelled sections, each its own single choice, and closes on a pick", async () => {
    const onField = vi.fn();
    const onOrder = vi.fn();
    renderIntl(<Sort onField={onField} onOrder={onOrder} valueText="Size · largest first" />);
    fireEvent.click(screen.getByTestId("sort"));
    const field = await screen.findByRole("group", { name: "Sort By" });
    const order = screen.getByRole("group", { name: "Order" });
    expect(within(field).getByRole("menuitemradio", { name: "Size" })).toHaveAttribute("aria-checked", "true");
    expect(within(order).getByRole("menuitemradio", { name: "Largest First" })).toHaveAttribute("aria-checked", "true");
    expect(within(order).getByRole("menuitemradio", { name: "Smallest First" })).toHaveAttribute("aria-checked", "false");
    fireEvent.click(within(order).getByRole("menuitemradio", { name: "Smallest First" }));
    expect(onOrder).toHaveBeenCalledWith("asc");
    expect(onField).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("sort-menu")).toBeNull());
  });

  it("lets the icon stand in for the visible label while the name keeps it, and shows the label alone without a value", () => {
    renderIntl(<Sort onField={vi.fn()} onOrder={vi.fn()} valueText="Size · largest first" />);
    const button = screen.getByTestId("sort");
    expect(button).toHaveAccessibleName("Sort: Size · largest first");
    expect(button).toHaveTextContent(/^Size · largest first$/);
    expect(button.querySelector(".ui-filter-menu-button__icon")).toHaveAttribute("aria-hidden", "true");
    cleanup();
    renderIntl(<Sort onField={vi.fn()} onOrder={vi.fn()} />);
    expect(screen.getByTestId("sort")).toHaveAccessibleName("Sort");
  });
});
