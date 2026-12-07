import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { CanvasDraftSuggestion } from "@/lib/subagent-drafts-api";
import { AgentDraftSuggestions, type AgentDraftSuggestionsModel } from "./agent-draft-suggestions";

afterEach(cleanup);

const clarification: CanvasDraftSuggestion = {
  schema_version: 2,
  kind: "team_subagent_canvas_suggestion",
  suggestion_id: "sas_000000000001",
  draft_id: "sad_a",
  base_version: 1,
  suggestion_kind: "clarification",
  status: "pending",
  payload: { question: "它主要分析哪些业务线？" },
  created_at: "2026-10-05T06:00:00Z",
  expires_at: "2026-10-06T06:00:00Z",
};

function model(overrides: Partial<AgentDraftSuggestionsModel> = {}): AgentDraftSuggestionsModel {
  return {
    items: [clarification],
    fieldsOf: () => [],
    busy: false,
    error: null,
    generation: null,
    onCommit: vi.fn(async () => true),
    onDismiss: vi.fn(async () => true),
    ...overrides,
  };
}

function view(value: AgentDraftSuggestionsModel) {
  return renderIntl(
    <AgentDraftSuggestions
      model={value}
      idBase="draft"
      label={(field) => field}
      current={() => null}
      format={() => ({ before: { kind: "empty" }, after: { kind: "empty" } })}
    />,
  );
}

it("asks the AI clarification as an input card that can be dismissed or answered in chat", () => {
  const value = model({ onAnswerInChat: vi.fn() });
  view(value);
  const card = screen.getByTestId("agent-draft-clarification");
  expect(card.getAttribute("data-intent")).toBe("input");
  expect(card.textContent).toContain("需要你补充");
  expect(card.textContent).toContain("它主要分析哪些业务线？");
  fireEvent.click(screen.getByRole("button", { name: "去对话回答" }));
  expect(value.onAnswerInChat).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "忽略" }));
  expect(value.onDismiss).toHaveBeenCalledWith(clarification);
});

it("offers only Dismiss when the chat is not connected to the draft", () => {
  view(model());
  expect(screen.getByRole("button", { name: "忽略" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "去对话回答" })).toBeNull();
});

it("offers a first AI draft on a blank draft, and regeneration only once there is a description", () => {
  const generation = {
    open: false, purpose: "", generating: false, initial: false,
    onPurpose: vi.fn(), onOpen: vi.fn(), onGenerate: vi.fn(), onStop: vi.fn(), onCancel: vi.fn(),
  };
  view(model({ items: [], generation }));
  expect(screen.getByRole("button", { name: "描述需求，让 AI 起草…" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "根据新的描述重新生成…" })).toBeNull();
  cleanup();
  view(model({ items: [], generation: { ...generation, purpose: "每周汇总销售" } }));
  expect(screen.getByRole("button", { name: "根据新的描述重新生成…" })).toBeTruthy();
});

it("beside a chat composer, the draft button names Coach and hands over to the chat instead of opening the form", () => {
  const generation = {
    open: false, purpose: "", generating: false, initial: false,
    onPurpose: vi.fn(), onOpen: vi.fn(), onCoach: vi.fn(), onGenerate: vi.fn(), onStop: vi.fn(), onCancel: vi.fn(),
  };
  view(model({ items: [], generation }));
  fireEvent.click(screen.getByRole("button", { name: "让 Coach 起草" }));
  expect(generation.onCoach).toHaveBeenCalledOnce();
  expect(generation.onOpen).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "描述需求，让 AI 起草…" })).toBeNull();
  cleanup();
  // Under existing suggestions (a described draft), the same hand-over offers a redraft.
  view(model({ generation: { ...generation, purpose: "每周汇总销售" } }));
  fireEvent.click(screen.getByRole("button", { name: "让 Coach 重新起草" }));
  expect(generation.onCoach).toHaveBeenCalledTimes(2);
  expect(generation.onOpen).not.toHaveBeenCalled();
});

it("without a chat composer, the draft button keeps the description form", () => {
  const generation = {
    open: false, purpose: "每周汇总销售", generating: false, initial: false,
    onPurpose: vi.fn(), onOpen: vi.fn(), onGenerate: vi.fn(), onStop: vi.fn(), onCancel: vi.fn(),
  };
  view(model({ generation }));
  fireEvent.click(screen.getByRole("button", { name: "根据新的描述重新生成…" }));
  expect(generation.onOpen).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: /Coach/ })).toBeNull();
});

it("shows an accepted field's value and says it is written once the suggestion's other fields are decided", async () => {
  // IA P3 §8.2 U3: the server applies a suggestion in one step, so an accepted field waits for its siblings.
  const definition: CanvasDraftSuggestion = {
    ...clarification,
    suggestion_id: "sas_000000000002",
    suggestion_kind: "definition",
    payload: { definition: { display_name: "周报助手", description: "汇总每周销售", system_prompt: "先读数据再写结论" } },
  };
  const value = model({ items: [definition], fieldsOf: () => ["display_name", "description", "system_prompt"] });
  renderIntl(
    <AgentDraftSuggestions
      model={value}
      idBase="draft"
      label={(field) => field}
      current={() => ""}
      format={(_field, before, after) => ({ before: { kind: "text", text: String(before) }, after: { kind: "text", text: String(after) } })}
    />,
  );
  const row = (field: string) => document.getElementById(`draft-suggestion-${field}`)!;

  fireEvent.click(within(row("display_name")).getByRole("button", { name: "采用" }));
  expect(within(row("display_name")).getByText("已采用")).toBeTruthy();
  expect(within(row("display_name")).getByText("周报助手")).toBeTruthy();
  expect(within(row("display_name")).getByText("已采用，其余 2 项处理完后一起写入")).toBeTruthy();

  fireEvent.click(within(row("description")).getByRole("button", { name: "忽略" }));
  expect(within(row("display_name")).getByText("已采用，其余 1 项处理完后一起写入")).toBeTruthy();
  expect(value.onCommit).not.toHaveBeenCalled();

  fireEvent.click(within(row("system_prompt")).getByRole("button", { name: "采用" }));
  await waitFor(() => expect(value.onCommit).toHaveBeenCalledWith(definition, ["display_name", "system_prompt"]));
  expect(screen.queryByText(/处理完后一起写入/)).toBeNull();
});
