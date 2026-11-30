import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en-US.json";
import type { KbFileDTO } from "@/lib/kb-api";
import type { SourceNavigation } from "@/lib/kb-source-navigation-api";
import { KbSourceNavigation } from "./kb-source-navigation";

const api = vi.hoisted(() => ({ fetchSourceNavigation: vi.fn(), saveSourceNavigation: vi.fn(), generateSourceDescription: vi.fn(), saveSourceCategory: vi.fn(), findSourceCategories: vi.fn() }));
vi.mock("@/lib/kb-source-navigation-api", () => api);
const file = { file_id: "file-a", version: 1, scope: "space" } as KbFileDTO;
const value: SourceNavigation = { file_id: "file-a", generation_id: "generation-a", source_version: 2, navigation_revision: 0, description: "", description_kind: "name", coverage: "sampled", categories: [], category_options: [], can_edit: true, generation_enabled: true, generation_model: "text-a", description_job: null };
const travel = { id: "category-a", name: "Travel", aliases: [], scope: "space" as const, parent_id: null, revision: 1 };
const mount = () => render(<NextIntlClientProvider locale="en-US" messages={messages}><KbSourceNavigation file={file} /></NextIntlClientProvider>);

beforeEach(() => { vi.clearAllMocks(); api.fetchSourceNavigation.mockResolvedValue(value); api.saveSourceNavigation.mockResolvedValue({}); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("source discovery editing", () => {
  it("submits generation over HTTP without native randomUUID and clears the busy state", async () => {
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(7) });
    try {
      api.generateSourceDescription.mockResolvedValue({ job_id: "job-http" });
      mount();
      const button = await screen.findByRole("button", { name: "Generate description" });
      fireEvent.click(button);
      await waitFor(() => expect(api.generateSourceDescription).toHaveBeenCalledTimes(1));
      expect(api.generateSourceDescription.mock.calls[0][1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      await waitFor(() => expect(button).not.toBeDisabled());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preserves manual drafts and their revision when a background job updates the displayed result", async () => {
    vi.useFakeTimers();
    api.fetchSourceNavigation.mockResolvedValueOnce({ ...value, description_job: { id: "job-a", state: "dispatching", error_code: null } });
    mount();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Manual description"), { target: { value: "My unsaved draft" } });
    api.fetchSourceNavigation.mockResolvedValue({ ...value, navigation_revision: 3, description: "Another maintainer's edit", description_kind: "manual" });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByLabelText("Manual description")).toHaveValue("My unsaved draft");
    // The description saves when the field is left, against the revision the draft started from.
    fireEvent.blur(screen.getByLabelText("Manual description"));
    await act(async () => {});
    expect(api.saveSourceNavigation.mock.calls[0][0].navigation_revision).toBe(0);
    expect(api.saveSourceNavigation.mock.calls[0][1]).toEqual({ manual_description: "My unsaved draft" });
  });

  it("does not turn Matrix text into a file-wide manual description when a category is added", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, description: "Private Matrix text", description_kind: "matrix", category_options: [travel] });
    mount();
    await screen.findByText("Private Matrix text");
    expect(screen.getByLabelText("Manual description")).toHaveValue("");
    fireEvent.focus(screen.getByTestId("kb-category-input"));
    fireEvent.click(screen.getByRole("option", { name: "Travel" }));
    await waitFor(() => expect(api.saveSourceNavigation).toHaveBeenCalled());
    expect(api.saveSourceNavigation.mock.calls[0][1]).toEqual({ category_ids: ["category-a"] });
  });

  it("lists matching categories as you type, Enter picks the highlighted one and saves at once", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, category_options: [travel, { ...travel, id: "category-b", name: "Contracts", aliases: ["agreements"] }] });
    mount();
    const input = await screen.findByTestId("kb-category-input");
    fireEvent.change(input, { target: { value: "agree" } });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Contracts", "Create category “agree”"]);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.saveSourceNavigation).toHaveBeenCalledTimes(1));
    expect(api.saveSourceNavigation.mock.calls[0][1]).toEqual({ category_ids: ["category-b"] });
    expect(api.saveSourceCategory).not.toHaveBeenCalled();
  });

  it("creates a category from the typed name when none matches, then adds it to the file", async () => {
    api.saveSourceCategory.mockResolvedValue({ id: "category-new", revision: 1 });
    mount();
    const input = await screen.findByTestId("kb-category-input");
    fireEvent.change(input, { target: { value: " Quarterly reviews " } });
    fireEvent.click(screen.getByRole("option", { name: "Create category “Quarterly reviews”" }));
    await waitFor(() => expect(api.saveSourceNavigation).toHaveBeenCalledTimes(1));
    expect(api.saveSourceCategory).toHaveBeenCalledWith({ scope: "space", name: "Quarterly reviews", aliases: [], parent_id: null });
    expect(api.saveSourceNavigation.mock.calls[0][1]).toEqual({ category_ids: ["category-new"] });
  });

  it("does not offer to create a name the file's scope already has", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, categories: [{ id: "category-a", name: "Travel", parent_id: null, revision: 1 }], category_options: [travel] });
    mount();
    const input = await screen.findByTestId("kb-category-input");
    fireEvent.change(input, { target: { value: "travel" } });
    expect(screen.queryByRole("option", { name: /Create category/ })).toBeNull();
  });

  it("removes a category with its chip, saving at once", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, categories: [{ id: "category-a", name: "Travel", parent_id: null, revision: 1 }], category_options: [travel] });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Remove category Travel" }));
    await waitFor(() => expect(api.saveSourceNavigation).toHaveBeenCalledTimes(1));
    expect(api.saveSourceNavigation.mock.calls[0][1]).toEqual({ category_ids: [] });
  });

  it("stops at eight categories and says why", async () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ id: `category-${i}`, name: `Topic ${i}`, parent_id: null, revision: 1 }));
    api.fetchSourceNavigation.mockResolvedValue({ ...value, categories: eight, category_options: eight.map((item) => ({ ...item, scope: "space" as const, aliases: [] })) });
    mount();
    expect(await screen.findByTestId("kb-category-input")).toBeDisabled();
    expect(screen.getAllByText("Up to 8 categories. Remove one to add another.").length).toBeGreaterThan(0);
  });

  it("keeps rename, aliases and parent in Manage categories", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, category_options: [travel] });
    mount();
    fireEvent.focus(await screen.findByTestId("kb-category-input"));
    fireEvent.click(screen.getByRole("button", { name: "Manage Categories…" }));
    const manager = await screen.findByTestId("kb-category-manager");
    fireEvent.click(screen.getByRole("button", { name: "Edit category Travel" }));
    expect(manager).toHaveTextContent("Aliases");
    expect(screen.getByRole("combobox", { name: /Parent category/ })).toBeInTheDocument();
  });

  it("names categories from another scope in Manage categories instead of saying there are none", async () => {
    const mine = { ...travel, id: "category-p", name: "KB Dogfood 1101", scope: "personal" as const };
    api.fetchSourceNavigation.mockResolvedValue({ ...value, category_options: [mine] });
    mount();
    fireEvent.focus(await screen.findByTestId("kb-category-input"));
    fireEvent.click(screen.getByRole("button", { name: "Manage Categories…" }));
    const manager = await screen.findByTestId("kb-category-manager");
    expect(manager).toHaveTextContent("This Space has no categories yet.");
    expect(manager).not.toHaveTextContent("No categories yet.");
    const elsewhere = screen.getByTestId("kb-category-elsewhere");
    expect(elsewhere).toHaveTextContent("KB Dogfood 1101");
    expect(elsewhere).toHaveTextContent("Personal");
    expect(elsewhere).toHaveTextContent("Edit personal categories from a file in My knowledge.");
    expect(screen.queryByRole("button", { name: "Edit category KB Dogfood 1101" })).toBeNull();
  });

  it("says every category is already added when the list has nothing left to pick", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, category_options: [travel], categories: [travel] });
    mount();
    fireEvent.focus(await screen.findByTestId("kb-category-input"));
    expect(screen.getByTestId("kb-category-list")).toHaveTextContent("Every existing category is already added.");
  });

  it("keeps read-only source information readable without offering edits or paid generation", async () => {
    api.fetchSourceNavigation.mockResolvedValue({ ...value, can_edit: false, description_kind: "manual", description: "Travel procedures", generation_model: null });
    mount();
    await screen.findByText("Travel procedures");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate description" })).not.toBeInTheDocument();
    expect(api.generateSourceDescription).not.toHaveBeenCalled();
  });

  it("reuses an uncertain action id on an explicit retry instead of submitting a new paid action", async () => {
    api.generateSourceDescription.mockRejectedValue(new Error("network failure"));
    mount();
    const button = await screen.findByRole("button", { name: "Generate description" });
    fireEvent.click(button);
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    await waitFor(() => expect(api.generateSourceDescription).toHaveBeenCalledTimes(2));
    expect(api.generateSourceDescription.mock.calls[0][1]).toBe(api.generateSourceDescription.mock.calls[1][1]);
  });

  it("preserves a read-only drawer even when the caller can maintain the source", async () => {
    render(<NextIntlClientProvider locale="en-US" messages={messages}><KbSourceNavigation file={file} readOnly /></NextIntlClientProvider>);
    await screen.findByText("Source discovery");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate description" })).not.toBeInTheDocument();
  });

  it("starts a fresh explicit retry only after reconciling its own terminal action receipt", async () => {
    api.generateSourceDescription.mockRejectedValue(new Error("network failure"));
    mount();
    const button = await screen.findByRole("button", { name: "Generate description" });
    fireEvent.click(button);
    await waitFor(() => expect(button).not.toBeDisabled());
    const original = api.generateSourceDescription.mock.calls[0][1];
    api.fetchSourceNavigation.mockResolvedValue({ ...value, description_job: { id: "old-job", state: "failed", error_code: "output_invalid", action_id: "different-action" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.fetchSourceNavigation).toHaveBeenCalledTimes(2));
    await act(async () => {});
    fireEvent.click(button);
    await waitFor(() => expect(api.generateSourceDescription).toHaveBeenCalledTimes(2));
    expect(api.generateSourceDescription.mock.calls[1][1]).toBe(original);
    await waitFor(() => expect(button).not.toBeDisabled());
    api.fetchSourceNavigation.mockResolvedValue({ ...value, description_job: { id: "own-job", state: "failed", error_code: "output_invalid", action_id: original } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.fetchSourceNavigation).toHaveBeenCalledTimes(3));
    await act(async () => {});
    fireEvent.click(button);
    await waitFor(() => expect(api.generateSourceDescription).toHaveBeenCalledTimes(3));
    expect(api.generateSourceDescription.mock.calls[2][1]).not.toBe(original);
  });

});
