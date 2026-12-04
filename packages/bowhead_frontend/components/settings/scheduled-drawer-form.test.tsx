/**
 * Scheduled-task drawer on the configuration form rules (config-form S9): every input is named by its label,
 * optional fields say 「可选」, Save names what is missing instead of being disabled, and closing with unsaved
 * changes asks first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

const createScheduledJob = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchBindableWorkflows: vi.fn(async () => ({ items: [
    { form: "recipe", id_or_name: "weekly", display_name: "周报流程", is_own: true },
    { form: "personal_skill", id_or_name: "category-parallel-review", display_name: "category-parallel-review", is_own: true },
    { form: "team_skill", id_or_name: "sk_1", display_name: "周报方法", is_own: false },
  ] })),
  createScheduledJob: (...args: unknown[]) => createScheduledJob(...args),
}));

import { RoutineDrawer } from "./scheduled";

const t = (key: string, values?: Record<string, string | number>) => (values ? `${key}:${JSON.stringify(values)}` : key);

function setup(onClose = vi.fn()) {
  renderIntl(
    <RoutineDrawer mode="new" job={null} workspaces={[{ id: "ws_1", name: "空间A", desc: "" }]} t={t} onClose={onClose} onSaved={vi.fn()} />,
  );
  return onClose;
}

afterEach(() => {
  cleanup();
  createScheduledJob.mockReset();
});

describe("RoutineDrawer form rules", () => {
  it("names each input by its label and marks the optional ones", async () => {
    setup();
    expect(screen.getByRole("textbox", { name: "field_name" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "field_query" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "field_workspace" })).toBeTruthy();
    expect(await screen.findByRole("combobox", { name: "field_workflow 可选" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "field_notify 可选" })).toBeTruthy();
  });

  it("lists a workflow still named by its identifier in words, as the Skills page does", async () => {
    setup();
    const workflow = await screen.findByRole("combobox", { name: "field_workflow 可选" });
    await waitFor(() => expect(within(workflow).getByRole("option", { name: "Category parallel review" })).toBeTruthy());
    expect(within(workflow).getByRole("option", { name: "周报方法" })).toBeTruthy();
    expect(within(workflow).queryByRole("option", { name: "category-parallel-review" })).toBeNull();
  });

  it("names what Save still needs under each field instead of sending the request", async () => {
    setup();
    const save = screen.getByRole("button", { name: "save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    expect(createScheduledJob).not.toHaveBeenCalled();
    expect(screen.getByText("请填写「field_name」。")).toBeTruthy();
    expect(screen.getByText("请填写「field_query」。")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "field_name" })));

    fireEvent.change(screen.getByRole("textbox", { name: "field_name" }), { target: { value: "日报" } });
    expect(screen.queryByText("请填写「field_name」。")).toBeNull();
  });

  it("closes at once when nothing changed, and asks before discarding typed values", async () => {
    const onClose = setup();
    fireEvent.click(screen.getAllByRole("button", { name: "cancel" }).at(-1)!);
    expect(onClose).toHaveBeenCalledTimes(1);

    cleanup();
    const onClose2 = setup();
    fireEvent.change(screen.getByRole("textbox", { name: "field_name" }), { target: { value: "日报" } });
    fireEvent.click(screen.getAllByRole("button", { name: "cancel" }).at(-1)!);
    expect(onClose2).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "继续编辑" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "放弃修改" })).toBeNull());
    expect((screen.getByRole("textbox", { name: "field_name" }) as HTMLInputElement).value).toBe("日报");

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(onClose2).toHaveBeenCalledTimes(1));
  });
});
