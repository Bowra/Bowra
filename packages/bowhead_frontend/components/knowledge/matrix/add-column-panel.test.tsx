/**
 * Add-column panel: the question alone is enough to create a column (its name follows the question until the person
 * names it, as the server's draft fallback does, and the type is a question column). Unavailable create buttons say why.
 */
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import messagesZh from "@/messages/zh-CN.json";

const mocks = vi.hoisted(() => ({ draftColumn: vi.fn() }));
vi.mock("@/lib/kb-matrix/run-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kb-matrix/run-api")>();
  return { ...actual, draftColumn: (...args: unknown[]) => mocks.draftColumn(...args) };
});

import { AddColumnPanel } from "./add-column-panel";

const m = messagesZh.kbMatrix;

function renderPanel() {
  const onCreate = vi.fn();
  render(
    <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
      <AddColumnPanel matrixId="mx_1" onClose={vi.fn()} onCreate={onCreate} creating={false} />
    </NextIntlClientProvider>,
  );
  return onCreate;
}

const createRun = () => screen.getByRole("button", { name: m.addcol_create_run });
const createOnly = () => screen.getByRole("button", { name: m.addcol_create_only });
const question = () => screen.getByPlaceholderText(m.addcol_placeholder);
const nameInput = () => screen.getByRole("textbox", { name: m.addcol_name_placeholder });

beforeEach(() => mocks.draftColumn.mockReset());
afterEach(cleanup);

describe("AddColumnPanel", () => {
  it("says what to do while nothing is typed", () => {
    renderPanel();
    expect(createRun()).toBeDisabled();
    expect(createOnly()).toBeDisabled();
    expect(screen.getByTestId("kb-matrix-addcol-reason")).toHaveTextContent(m.addcol_need_question);
    expect(createRun()).toHaveAttribute("aria-describedby", "kb-matrix-addcol-reason");
  });

  it("creates from the question alone: the name follows the question and the type is a question column", () => {
    const onCreate = renderPanel();
    fireEvent.change(question(), { target: { value: "  合同的付款方式和付款期限分别是什么？请写明比例  " } });
    expect(createRun()).toBeEnabled();
    expect(createOnly()).toBeEnabled();
    expect(screen.queryByTestId("kb-matrix-addcol-reason")).toBeNull();
    expect(nameInput()).toHaveValue("合同的付款方式和付款期限分别是什么？请写");
    expect(screen.getByTestId("kb-matrix-addcol-fields")).toHaveTextContent(m.addcol_hint_default);
    fireEvent.click(createOnly());
    expect(onCreate).toHaveBeenCalledWith(
      { name: "合同的付款方式和付款期限分别是什么？请写", type: "question", question: "合同的付款方式和付款期限分别是什么？请写明比例", extraction_hint: undefined },
      false,
    );
    expect(mocks.draftColumn).not.toHaveBeenCalled();
  });

  it("keeps a name the person typed, and says a cleared name blocks creating", () => {
    const onCreate = renderPanel();
    fireEvent.change(question(), { target: { value: "付款方式" } });
    fireEvent.change(nameInput(), { target: { value: "" } });
    expect(createRun()).toBeDisabled();
    expect(screen.getByTestId("kb-matrix-addcol-reason")).toHaveTextContent(m.addcol_need_name);
    fireEvent.change(nameInput(), { target: { value: "付款" } });
    fireEvent.change(question(), { target: { value: "付款方式是什么" } });
    expect(nameInput()).toHaveValue("付款");
    fireEvent.click(createRun());
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: "付款", question: "付款方式是什么" }), true);
  });

  it("AI suggestions still fill name, type and options; a choice column without options says so", async () => {
    mocks.draftColumn.mockResolvedValue({ name: "付款方式", type: "select", options: [], extraction_hint: "", fallback: false });
    renderPanel();
    fireEvent.change(question(), { target: { value: "合同用什么方式付款？" } });
    fireEvent.click(screen.getByRole("button", { name: m.addcol_ai_suggest }));
    await waitFor(() => expect(nameInput()).toHaveValue("付款方式"));
    expect(screen.getByTestId("kb-matrix-addcol-fields")).toHaveTextContent(m.addcol_hint_ready);
    expect(createRun()).toBeDisabled();
    expect(screen.getByTestId("kb-matrix-addcol-reason")).toHaveTextContent(m.err_options_required);
  });
});
