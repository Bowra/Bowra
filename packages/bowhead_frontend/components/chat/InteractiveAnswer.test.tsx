import "@testing-library/jest-dom/vitest";
import { StrictMode, useState } from "react";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import fixture from "../../../bowhead_core/tests/fixtures/interactive-answer.json";
import { AnswerCardQuoteContext, ChatAnswerCard } from "./BreakEvenCard";
import { evaluate, readAnswer } from "./interactive-calculation";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const surfaceId = "t_example-g1";
const payload = { execution_generation: 1, answer_card: fixture.card };
const answer = readAnswer(fixture.card, surfaceId);

it("edits the registered A2UI surface, freezes the quote, survives duplicate delivery and restores initial values", async () => {
  const quote = vi.fn(() => "inserted" as const);
  const fetch = vi.spyOn(globalThis, "fetch");
  function Replay() {
    const [seq, setSeq] = useState(1);
    return (
      <StrictMode>
        <AnswerCardQuoteContext.Provider value={quote}>
          <button onClick={() => setSeq(seq + 1)}>Replay {seq}</button>
          <ChatAnswerCard turnId="t_example" generation={1} payload={structuredClone(payload)} />
        </AnswerCardQuoteContext.Provider>
      </StrictMode>
    );
  }
  renderIntl(<Replay />, { locale: "en-US" });
  const guests = await screen.findByRole("textbox", { name: "Guests" }, { timeout: 5000 });
  expect(screen.getByText("360 CNY/person")).toBeVisible();
  fireEvent.change(screen.getByRole("slider", { name: "Nights" }), { target: { value: "4" } });
  expect(screen.getByText("465 CNY/person")).toBeVisible();
  fireEvent.change(guests, { target: { value: "5" } });
  expect(screen.getByText("372 CNY/person")).toBeVisible();
  fireEvent.click(screen.getByText("Replay 1"));
  expect(screen.getByRole("textbox", { name: "Guests" })).toHaveValue("5");
  fireEvent.click(screen.getByText("Quote current result"));
  expect(quote).toHaveBeenCalledTimes(1);
  expect(quote).toHaveBeenCalledWith(
    "Shared rental\nNightly rate 420 CNY/night, Cleaning once per stay 180 CNY, Guests 5 person, Nights 4 night, Total cost 1860 CNY, Per guest 372 CNY/person.",
  );
  fireEvent.change(guests, { target: { value: "0" } });
  expect(screen.queryByText("372 CNY/person")).not.toBeInTheDocument();
  expect(screen.getByText("1860 CNY")).toBeVisible();
  expect(screen.getByText(/Cannot divide by zero/)).toBeVisible();
  fireEvent.click(screen.getByText("Quote current result"));
  expect(quote).toHaveBeenCalledTimes(1);
  fireEvent.change(guests, { target: { value: "3.5" } });
  expect(screen.getByText(/Enter a whole number/)).toBeVisible();
  fireEvent.change(guests, { target: { value: "24" } });
  expect(screen.getByText("77.5 CNY/person")).toBeVisible();
  fireEvent.click(screen.getByText("Reset values"));
  expect(screen.getByText("360 CNY/person")).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it("shows no partial surface for a different generation", () => {
  renderIntl(<ChatAnswerCard turnId="t_example" generation={2} payload={payload} />);
  expect(screen.queryByRole("slider")).toBeNull();
});

it("preserves the answer when a stored graph no longer matches its initial results", async () => {
  const broken = structuredClone(payload);
  broken.answer_card.message.createSurface.dataModel.state.results.each = "1";
  vi.spyOn(console, "error").mockImplementation(() => {});
  renderIntl(<ChatAnswerCard payload={broken} turnId="t_example" />, { locale: "en-US" });
  await waitFor(() => expect(screen.getByText(/could not load/)).toBeVisible());
  expect(screen.queryByRole("slider")).toBeNull();
});

it("validates paths, graph and initial data before creating an SDK instance", () => {
  for (const mutate of [
    (s: any) => (s.components[1].value = { "@path": "/state/inputs/nights" }),
    (s: any) => (s.components[1].action = { event: "send" }),
    (s: any) => (s.components[1].component = "Script"),
    (s: any) => (s.dataModel.plan.metrics[0][1] = ["pick", "guests", "rate", "0"]),
    (s: any) => (s.dataModel.plan.metrics[1][1] = ["mul", "total", "guests"]),
    (s: any) => (s.dataModel.plan.metrics[0][1] = ["add", "each", "clean"]),
    (s: any) => (s.dataModel.plan.metrics[0][1] = ["run", "guests"]),
    (s: any) => (s.sendDataModel = true),
    (s: any) => (s.catalogId = "other"),
    (s: any) => (s.dataModel.state.inputs.guests = "5"),
    (s: any) => (s.surfaceId = "t_other-g1"),
  ]) {
    const broken = structuredClone(fixture.card);
    mutate(broken.message.createSurface);
    expect(() => readAnswer(broken, surfaceId)).toThrow();
  }
});

it("uses exact amounts and never carries results over between edits", () => {
  for (let n = 1; n <= 14; n++)
    for (let g = 1; g <= 20; g++) {
      const result = evaluate(answer, { guests: String(g), nights: String(n) });
      expect(result.results.total).toBe(String(420 * n + 180));
      const scaled = (420 * n + 180) * 100;
      const cents = Math.floor((2 * scaled + g) / (2 * g));
      expect(result.results.each).toBe((scaled % g ? "≈" : "") + String(cents / 100));
    }
  expect(evaluate(answer, { guests: "5", nights: "5" }).results.each).toBe("456");
});
function customCard(
  inputs: Record<string, string | boolean>,
  facts: string[][],
  rows: [string, string, string, unknown, string?][],
  results: Record<string, string>,
) {
  const fields = Object.entries(inputs).map(([id, v]) => ({
    component: typeof v === "boolean" ? "Toggle" : "Adjust",
    id,
    label: id,
    ...(typeof v === "boolean" ? {} : { unit: "1" }),
    value: { "@path": "/state/inputs/" + id },
  }));
  const metrics = rows.map(([id, label, unit]) => ({
    id,
    component: "Metric",
    label,
    unit,
    value: { "@path": "/state/results/" + id },
  }));
  return {
    ...fixture.card,
    message: {
      version: "1.0",
      createSurface: {
        ...fixture.card.message.createSurface,
        components: [
          { component: "Column", id: "root", title: "Calculation", children: [...fields, ...metrics].map((x) => x.id) },
          ...fields,
          ...metrics,
        ],
        dataModel: {
          plan: { facts, metrics: rows.map(([id, , , tree, hint]) => (hint ? [id, tree, hint] : [id, tree])) },
          state: { inputs, issues: {}, results },
        },
      },
    },
  };
}

it("uses every independent selection, quotes explicit exclusions and reports composer refusals", async () => {
  const snacks = customCard(
    { Coffee: true, Fruit: true, Cake: false },
    [
      ["priceA", "Coffee price", "CNY", "120"],
      ["priceB", "Fruit price", "CNY", "85"],
      ["priceC", "Cake price", "CNY", "145"],
      ["budget", "Budget", "CNY", "300"],
    ],
    [
      [
        "remaining",
        "Remaining",
        "CNY",
        [
          "sub",
          "budget",
          [
            "add",
            ["pick", "Coffee", "priceA", "0"],
            ["add", ["pick", "Fruit", "priceB", "0"], ["pick", "Cake", "priceC", "0"]],
          ],
        ],
        "difference",
      ],
    ],
    { remaining: "95" },
  );
  const insert = vi.fn(() => "quote_locked" as const);
  renderIntl(
    <AnswerCardQuoteContext.Provider value={insert}>
      <ChatAnswerCard payload={{ ...payload, answer_card: snacks }} turnId="t_example" />
    </AnswerCardQuoteContext.Provider>,
    { locale: "en-US" },
  );
  const cake = await screen.findByRole("checkbox", { name: "Cake" });
  expect(cake).not.toBeChecked();
  fireEvent.click(screen.getByText("Quote current result"));
  expect(insert).toHaveBeenCalledWith(expect.stringContaining("Cake Excluded"));
  expect(screen.getByText(/message box is locked/)).toBeVisible();
  fireEvent.click(cake);
  expect(screen.getByText(/50 CNY/, { selector: "strong" })).toHaveTextContent("Lower 50 CNY");
  const boxes = screen.getAllByRole("checkbox");
  for (let mask = 0; mask < 8; mask++) {
    boxes.forEach((box, index) => {
      if ((box as HTMLInputElement).checked !== !!(mask & (1 << index))) fireEvent.click(box);
    });
    const left = 300 - (mask & 1 ? 120 : 0) - (mask & 2 ? 85 : 0) - (mask & 4 ? 145 : 0);
    expect(document.querySelector(".ia-metric strong")?.textContent).toContain(String(Math.abs(left)) + " CNY");
  }
});

it("rejects fractional print counts in the editor and quote, then recovers without a request", async () => {
  const card = customCard(
    { copies: "60" },
    [["rate", "Price", "元/本", "8"]],
    [["total", "Total", "元", ["mul", "rate", "copies"]]],
    { total: "480" },
  );
  Object.assign(card.message.createSurface.components[1], { unit: "本", min: "10", max: "100", step: "1" });
  const insert = vi.fn(() => "inserted" as const);
  const fetch = vi.spyOn(globalThis, "fetch");
  renderIntl(
    <AnswerCardQuoteContext.Provider value={insert}>
      <ChatAnswerCard payload={{ ...payload, answer_card: card }} turnId="t_example" />
    </AnswerCardQuoteContext.Provider>,
    { locale: "zh-CN" },
  );
  const input = await screen.findByRole("textbox", { name: "copies" });
  expect(input).toHaveAttribute("inputmode", "numeric");
  expect(screen.getByText("480 元")).toBeVisible();
  fireEvent.change(input, { target: { value: "75.5" } });
  expect(screen.getByText("请输入大于或等于零的整数。")).toBeVisible();
  expect(screen.queryByText("480 元")).toBeNull();
  expect(screen.queryByText("604 元")).toBeNull();
  const quote = screen.getByRole("button", { name: "引用当前结果" });
  expect(quote).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(quote);
  expect(insert).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "75" } });
  expect(screen.getByText("600 元")).toBeVisible();
  fireEvent.click(quote);
  expect(insert).toHaveBeenCalledWith(expect.stringContaining("75 本"));
  expect(fetch).not.toHaveBeenCalled();
});

it("allows exact decimal entry for continuous quantities even with an integer slider step", () => {
  const card = customCard({ hours: "4" }, [], [["double", "Double", "hour", ["mul", "hours", "2"]]], { double: "8" });
  Object.assign(card.message.createSurface.components[1], { unit: "hour", min: "1", max: "10", step: "1" });
  expect(evaluate(readAnswer(card, surfaceId), { hours: "4.25" }).results.double).toBe("8.5");
});

it("retains exact intermediates, rounds toward the correct infinities and recovers after overflow", () => {
  const test = customCard(
    { n: "1" },
    [],
    [
      ["third", "Third", "1", ["div", "n", "3"]],
      ["exact", "Exact", "1", ["mul", "third", "3"]],
      ["percentage", "Share", "%", ["mul", "third", "100"]],
      ["down", "Floor", "1", ["floor", ["sub", "0", "third"]]],
      ["up", "Ceiling", "1", ["ceil", ["min", "third", ["max", "0", "n"]]]],
    ],
    { third: "≈0.333333", exact: "1", percentage: "≈33.3", down: "-1", up: "1" },
  );
  expect(evaluate(readAnswer(test, surfaceId), { n: "2" }).results).toEqual({
    third: "≈0.666667",
    exact: "2",
    percentage: "≈66.7",
    down: "-1",
    up: "1",
  });
  const ids = Array.from({ length: 10 }, (_, i) => "m" + i);
  const powers = customCard(
    { n: "1" },
    [],
    ids.map((id, i) => {
      const prev = i ? ids[i - 1] : "n";
      return [id, "Power", "1", ["mul", prev, prev]];
    }),
    Object.fromEntries(ids.map((id) => [id, "1"])),
  );
  const compiled = readAnswer(powers, surfaceId);
  expect(evaluate(compiled, { n: "2" }).issues).toEqual({ m8: "overflow", m9: "dependency" });
  expect(evaluate(compiled, { n: "1" }).results.m9).toBe("1");
});
