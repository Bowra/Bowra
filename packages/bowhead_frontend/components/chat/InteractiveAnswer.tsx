"use client";

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { Quote, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { A2uiSurface, createComponentImplementation } from "@a2ui/react";
import { Catalog, MessageProcessor, STRICT_VALIDATION } from "@a2ui/web_core";
import { CommonSchemas, CreateSurfaceMessageSchema } from "@a2ui/web_core/v1_0";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Disclosure } from "../ui/disclosure";
import { Notice } from "../ui/notice";
import { NumberInput } from "../ui/number-input";
import { AnswerCardQuoteContext } from "./BreakEvenCard";
import {
  catalogId,
  describe,
  evaluate,
  isCountUnit,
  readAnswer,
  type Answer,
  type Inputs,
  type Snapshot,
} from "./interactive-calculation";
import type { ComposerQuoteResult } from "./v2-composer";

// A reopened answer keeps the language of its original Turn, independently of the control locale.
const wording = {
  "en-US": ["Included", "Excluded", "Range midpoint example", "Higher", "Lower", "Equal"],
  "zh-CN": ["已选", "未选", "区间中点示例", "多", "少", "持平"],
  "de-DE": ["Enthalten", "Ausgeschlossen", "Beispiel mit Intervallmitte", "Mehr", "Weniger", "Gleich"],
  "fr-FR": ["Inclus", "Exclu", "Exemple au milieu de la plage", "Plus", "Moins", "Égalité"],
  "es-ES": ["Incluido", "Excluido", "Ejemplo en el punto medio", "Más", "Menos", "Igual"],
};
const unitWords: Record<string, string> = {
  person: "人",
  night: "晚",
  item: "件",
  unit: "件",
  table: "桌",
  use: "次",
  ticket: "张",
  day: "天",
  hour: "小时",
  CNY: "元",
  money: "金额",
};
function unitText(unit: string, language: Answer["language"]) {
  if (unit === "1" || unit === "money") return "";
  return language === "zh-CN"
    ? unit
        .split("/")
        .map((u) => (Object.hasOwn(unitWords, u) ? unitWords[u] : u))
        .join("/")
    : unit;
}
function measure(value: string, unit: string, language: Answer["language"]) {
  const suffix = unitText(unit, language);
  return value + (suffix ? (unit === "%" ? "" : " ") + suffix : "");
}
function verdict(answer: Answer, key: string, value: string) {
  const row = answer.message.createSurface.dataModel.plan.metrics.find(([id]) => id === key);
  if (!value || row?.[2] !== "difference") return "";
  return wording[answer.language][value === "0" ? 5 : value.includes("-") ? 4 : 3];
}

function quote(answer: Answer, inputs: Inputs) {
  const {
    components: [column, ...fields],
    dataModel: { plan, state: initial },
  } = answer.message.createSurface;
  const state = evaluate(answer, inputs);
  if (Object.keys(state.issues).length) return null;
  const language = answer.language,
    terms = wording[language];
  const lines = plan.facts.map(([, label, unit, value]) => label + " " + measure(value, unit, language));
  for (const field of fields) {
    const id = field.id;
    let value: string;
    if (field.component === "Toggle") value = terms[inputs[id] ? 0 : 1];
    else if (field.component === "Adjust")
      value =
        measure(String(inputs[id]).trim(), field.unit, language) +
        (field.origin && inputs[id] === initial.inputs[id] ? " (" + terms[2] + ")" : "");
    else {
      const direction = verdict(answer, id, state.results[id]);
      const amount = direction ? state.results[id].replace("-", "") : state.results[id];
      value = [direction, measure(amount, field.unit, language)].filter(Boolean).join(" ");
    }
    lines.push(field.label + " " + value);
  }
  return column.title + "\n" + lines.join(language === "zh-CN" ? "，" : ", ") + (language === "zh-CN" ? "。" : ".");
}

interface Host {
  answer: Answer;
  state: Snapshot;
  edit: (id: string, value: string | boolean, done?: boolean) => void;
  announce: () => void;
}
const HostContext = createContext<Host | null>(null);
function useHost() {
  const host = useContext(HostContext);
  if (!host) throw new Error("Missing answer surface");
  return host;
}
const label = z.string(),
  unit = z.string();
const column = createComponentImplementation(
  { name: "Column", schema: z.object({ title: label, children: CommonSchemas.ChildList }).strict() },
  function Column({ props, buildChild }) {
    const { answer } = useHost();
    const {
      components: [, ...fields],
      dataModel: { plan },
    } = answer.message.createSurface;
    const t = useTranslations("interactive_answer");
    const names = new Map(plan.facts.map(([id, name]) => [id, name]));
    for (const field of fields) names.set(field.id, field.label);
    const keys = Array.isArray(props.children)
      ? props.children.map((child) => (typeof child === "string" ? child : child.id))
      : [];
    const split = keys.length - plan.metrics.length;
    return (
      <>
        <h3>{props.title}</h3>
        <div className="ia-metrics">
          {keys.slice(split).map((key) => (
            <div key={key}>{buildChild(key)}</div>
          ))}
        </div>
        <div className="ia-fields">
          {keys.slice(0, split).map((key) => (
            <div key={key}>{buildChild(key)}</div>
          ))}
        </div>
        {plan.facts.length > 0 && (
          <div className="ia-facts">
            {plan.facts.map(([id, name, units, value]) => (
              <span key={id}>
                {name} <b>{measure(value, units, answer.language)}</b>
              </span>
            ))}
          </div>
        )}
        <Disclosure summary={t("details")}>
          {plan.metrics.map(([id, tree]) => (
            <div className="ia-formula" key={id}>
              {names.get(id)} = {describe(tree, names)}
            </div>
          ))}
        </Disclosure>
      </>
    );
  },
);

const adjust = createComponentImplementation(
  {
    name: "Adjust",
    schema: z
      .object({
        label,
        unit,
        min: z.string().optional(),
        max: z.string().optional(),
        step: z.string().optional(),
        origin: z.literal("midpoint").optional(),
        value: CommonSchemas.DynamicString,
      })
      .strict(),
  },
  function Adjust({ props: p, context }) {
    const { answer, state, edit, announce } = useHost();
    const t = useTranslations("interactive_answer");
    const key = context.componentModel.id,
      inputId = useId();
    const issue = state.issues[key];
    const separator =
      new Intl.NumberFormat(useLocale()).formatToParts(1.5).find((x) => x.type === "decimal")?.value ?? ".";
    const raw = p.value;
    const midpoint = p.origin && raw === answer.message.createSurface.dataModel.state.inputs[key];
    const showSlider = p.min !== undefined && p.max !== undefined && p.step !== undefined;
    return (
      <div className="ia-control">
        <div className="ia-row">
          <label htmlFor={inputId}>
            {p.label}
            {midpoint && <small>{wording[answer.language][2]}</small>}
          </label>
          <NumberInput
            id={inputId}
            inputMode={isCountUnit(p.unit) ? "numeric" : "decimal"}
            invalid={!!issue}
            unit={unitText(p.unit, answer.language)}
            value={raw.replace(".", separator)}
            aria-describedby={issue ? inputId + "-error" : undefined}
            onValueChange={(text) => edit(key, text.replace(separator, "."))}
            onBlur={announce}
            onKeyUp={(e) => {
              if (e.key === "Enter") announce();
            }}
          />
        </div>
        {showSlider && (
          <input
            className="ia-slider"
            type="range"
            aria-label={p.label}
            min={p.min}
            max={p.max}
            step={p.step}
            value={issue ? p.min : raw}
            onChange={(e) => edit(key, e.target.value)}
            onPointerUp={announce}
            onKeyUp={announce}
          />
        )}
        {issue && (
          <small id={inputId + "-error"} className="ia-error">
            {t(issue)}
          </small>
        )}
      </div>
    );
  },
);

const toggle = createComponentImplementation(
  { name: "Toggle", schema: z.object({ label, value: CommonSchemas.DynamicBoolean }).strict() },
  function Toggle({ props, context }) {
    const { edit } = useHost();
    return (
      <Checkbox
        label={props.label}
        checked={props.value}
        onCheckedChange={(checked) => edit(context.componentModel.id, checked, true)}
      />
    );
  },
);

const metric = createComponentImplementation(
  { name: "Metric", schema: z.object({ label, unit, value: CommonSchemas.DynamicString }).strict() },
  function Metric({ props, context }) {
    const { answer, state } = useHost();
    const t = useTranslations("interactive_answer");
    const key = context.componentModel.id;
    const issue = state.issues[key];
    const direction = verdict(answer, key, props.value);
    return (
      <div className="ia-metric">
        <span>{props.label}</span>
        {issue ? (
          <small className="ia-error">{t(issue)}</small>
        ) : (
          <strong>
            {direction && <small>{direction} </small>}
            {measure(direction ? props.value.replace("-", "") : props.value, props.unit, answer.language)}
          </strong>
        )}
      </div>
    );
  },
);

const catalog = new Catalog(catalogId, "1.0", [column, adjust, toggle, metric], []);
function mount(answer: Answer) {
  const processor = new MessageProcessor([catalog], undefined, { validationConfig: STRICT_VALIDATION });
  const surfaceId = answer.message.createSurface.surfaceId;
  try {
    processor.processMessages(CreateSurfaceMessageSchema.parse(structuredClone(answer.message)));
    const surface = processor.model.surfacesMap.get(surfaceId);
    if (!surface) throw new Error("Invalid answer surface");
    return {
      surface,
      dispose: () => processor.dispose(),
      replace: (value: Snapshot) => {
        processor.processMessages({ version: "1.0", updateDataModel: { surfaceId, path: "/state", value } });
      },
    };
  } catch (error) {
    processor.dispose();
    throw error;
  }
}

export default function InteractiveAnswer({ card, surfaceId }: { card: unknown; surfaceId: string }) {
  // Terminal events can be replayed. Only the parent generation key starts another instance.
  const [answer] = useState(() => readAnswer(card, surfaceId));
  const initial = answer.message.createSurface.dataModel.state;
  const [runtime, setRuntime] = useState<ReturnType<typeof mount>>();
  const [state, setState] = useState<Snapshot>(initial);
  const current = useRef<Snapshot>(initial);
  const [announcement, setAnnouncement] = useState("");
  const [failed, setFailed] = useState(false);
  const [quoteError, setQuoteError] = useState<Exclude<ComposerQuoteResult, "inserted"> | null>(null);
  const insert = useContext(AnswerCardQuoteContext);
  const ui = useTranslations("interactive_answer");
  const actions = useTranslations("break_even");
  const errorId = useId();
  useEffect(() => {
    const instance = mount(answer);
    setRuntime(instance);
    return instance.dispose;
  }, [answer]);
  if (failed) return <Notice tone="muted">{ui("unavailable")}</Notice>;
  if (!runtime) return null;

  function announce() {
    const snapshot = current.current;
    const fields = answer.message.createSurface.components;
    setAnnouncement(
      fields
        .flatMap((field) => {
          if (field.component !== "Metric") return [];
          const issue = snapshot.issues[field.id];
          return [
            field.label + " " + (issue ? ui(issue) : measure(snapshot.results[field.id], field.unit, answer.language)),
          ];
        })
        .join(", "),
    );
  }
  function replace(inputs: Inputs, done = false) {
    try {
      const next = evaluate(answer, inputs);
      runtime!.replace(next);
      current.current = next;
      setState(next);
      setQuoteError(null);
      if (done) announce();
    } catch {
      setFailed(true);
    }
  }
  function edit(id: string, value: string | boolean, done = false) {
    if (Object.hasOwn(initial.inputs, id) && typeof initial.inputs[id] === typeof value)
      replace({ ...current.current.inputs, [id]: value }, done);
  }
  const invalid = Object.keys(state.issues).length > 0;
  const changed = Object.keys(initial.inputs).some((id) => initial.inputs[id] !== state.inputs[id]);
  return (
    <section className="interactive-answer" aria-label={answer.message.createSurface.components[0].title}>
      <HostContext.Provider value={{ answer, state, edit, announce }}>
        <A2uiSurface surface={runtime.surface} />
      </HostContext.Provider>
      <div className="ia-actions">
        {insert && (
          <Button
            variant="ghost"
            size="sm"
            icon={Quote}
            aria-disabled={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onClick={() => {
              const snapshot = quote(answer, current.current.inputs);
              if (snapshot === null) return;
              const outcome = insert(snapshot);
              setQuoteError(outcome === "inserted" ? null : outcome);
            }}
          >
            {actions("quote")}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          icon={RotateCcw}
          disabled={!changed}
          onClick={() => replace({ ...initial.inputs }, true)}
        >
          {actions("reset")}
        </Button>
      </div>
      {invalid && insert && (
        <small className="ia-error" id={errorId}>
          {ui("correct")}
        </small>
      )}
      {quoteError && <Notice tone="error">{actions(quoteError)}</Notice>}
      <span className="ia-live" role="status" aria-atomic="true">
        {announcement}
      </span>
    </section>
  );
}
