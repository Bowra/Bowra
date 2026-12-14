/** The client half of urn:bowhead:answers:1. Never interpret formula source or dispatch actions. */
import { z } from "zod";

export const catalogId = "urn:bowhead:answers:1";
const id = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,47}$/)
  .refine((x) => !["root", "__proto__", "prototype", "constructor"].includes(x));
const label = z
  .string()
  .min(1)
  .max(96)
  .regex(/^[^\p{C}<>\[\]\x60]+$/u);
const unit = z
  .string()
  .max(32)
  .regex(/^(?:1|%|[\p{L}_][\p{L}\p{N}_]*(?:\/[\p{L}_][\p{L}\p{N}_]*){0,3})$/u);
const value = z.object({ "@path": z.string() }).strict();
const numeric = z.string().max(64);
const field = { id, label, value };
const control = z.discriminatedUnion("component", [
  z
    .object({
      ...field,
      component: z.literal("Adjust"),
      unit,
      min: numeric.optional(),
      max: numeric.optional(),
      step: numeric.optional(),
      origin: z.literal("midpoint").optional(),
    })
    .strict(),
  z.object({ ...field, component: z.literal("Toggle") }).strict(),
  z.object({ ...field, component: z.literal("Metric"), unit }).strict(),
]);
const root = z
  .object({ id: z.literal("root"), component: z.literal("Column"), title: label, children: z.array(id).min(2).max(48) })
  .strict();
const metric = z.union([z.tuple([id, z.unknown()]), z.tuple([id, z.unknown(), z.literal("difference")])]);
const schema = z
  .object({
    kind: z.literal("a2ui"),
    version: z.literal(1),
    language: z.enum(["en-US", "zh-CN", "fr-FR", "de-DE", "es-ES"]).default("en-US"),
    message: z
      .object({
        version: z.literal("1.0"),
        createSurface: z
          .object({
            surfaceId: z.string().min(1).max(160),
            catalogId: z.literal(catalogId),
            sendDataModel: z.literal(false),
            components: z.tuple([root]).rest(control),
            dataModel: z
              .object({
                plan: z
                  .object({
                    facts: z.array(z.tuple([id, label, unit, numeric])).max(24),
                    metrics: z.array(metric).min(1).max(24),
                  })
                  .strict(),
                state: z
                  .object({
                    inputs: z.record(id, z.union([numeric, z.boolean()])),
                    results: z.record(id, z.string()),
                    issues: z.record(id, z.enum(["zero_divisor", "dependency"])),
                  })
                  .strict(),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export type Answer = z.infer<typeof schema>;
export type Control = z.infer<typeof control>;
export type Inputs = Record<string, string | boolean>;
type Issue = "invalid" | "count" | "zero_divisor" | "overflow" | "dependency";
export type Snapshot = { inputs: Inputs; results: Record<string, string>; issues: Record<string, Issue> };
type Rational = { n: bigint; d: bigint };
type Expression = string | [string, ...Expression[]];
const counts = new Set([
  "person",
  "item",
  "unit",
  "night",
  "use",
  "table",
  "ticket",
  "count",
  "copy",
  "copies",
  "人",
  "件",
  "晚",
  "次",
  "桌",
  "张",
  "本",
  "台",
]);
export function isCountUnit(unit: string) {
  return counts.has(unit);
}
const arities = new Map(Object.entries({ add: 2, sub: 2, mul: 2, div: 2, min: 2, max: 2, ceil: 1, floor: 1, pick: 3 }));
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid interactive calculation");
}
class Unavailable extends Error {
  constructor(readonly issue: Issue) {
    super(issue);
  }
}
function fraction(n: bigint, d = 1n): Rational {
  if (!d) throw new Unavailable("zero_divisor");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  let a = n < 0n ? -n : n,
    b = d;
  while (b) {
    [a, b] = [b, a % b];
  }
  n /= a;
  d /= a;
  if ((n < 0n ? -n : n) >= 1n << 512n || d >= 1n << 512n) throw new Unavailable("overflow");
  return { n, d };
}
function decimal(text: string, units = "1", canonical = false): Rational {
  const raw = text.trim();
  if (text.length > 64 || !/^-?[0-9]+(?:\.[0-9]+)?$/.test(raw)) throw new Unavailable("invalid");
  const [integer, decimalPart = ""] = raw.replace(/^-/, "").split(".");
  const whole = integer.replace(/^0+/, "") || "0",
    part = decimalPart.replace(/0+$/, "");
  if (part.length > 6 || whole.length + part.length > 15) throw new Unavailable("invalid");
  const num = BigInt(whole + part) * (raw.startsWith("-") ? -1n : 1n);
  if (isCountUnit(units) && (num < 0n || part)) throw new Unavailable("count");
  if (canonical) check(text === (num < 0n ? "-" : "") + whole + (part ? "." + part : ""));
  return fraction(num, 10n ** BigInt(part.length));
}
function format({ n, d }: Rational, units: string) {
  const places = units === "%" ? 1 : /^(?:[A-Z]{3}|money|元)(?:\/.*)?$/.test(units) ? 2 : 6;
  const scale = 10n ** BigInt(places),
    amount = (n < 0n ? -n : n) * scale;
  const rounded = amount / d + (2n * (amount % d) >= d ? 1n : 0n);
  const tail = (rounded % scale).toString().padStart(places, "0").replace(/0+$/, "");
  return (amount % d ? "≈" : "") + (n < 0n ? "-" : "") + String(rounded / scale) + (tail ? "." + tail : "");
}
function combine(op: string, a: Rational, b: Rational) {
  const left = a.n * b.d,
    right = b.n * a.d;
  switch (op) {
    case "mul":
      return fraction(a.n * b.n, a.d * b.d);
    case "div":
      return fraction(left, right);
    case "add":
      return fraction(left + right, a.d * b.d);
    case "sub":
      return fraction(left - right, a.d * b.d);
    case "min":
      return left < right ? a : b;
    case "max":
      return left > right ? a : b;
    default:
      throw new Error("Unknown operator");
  }
}
function compute(tree: Expression, values: Map<string, Rational | boolean | null>): Rational {
  if (typeof tree === "string") {
    if (!values.has(tree)) return decimal(tree);
    const v = values.get(tree);
    if (!v || typeof v === "boolean") throw new Unavailable("dependency");
    return v;
  }
  const [op, ...args] = tree;
  if (op === "pick") return compute(args[values.get(args[0] as string) ? 1 : 2], values);
  const a = compute(args[0], values);
  if (op === "ceil" || op === "floor") {
    const delta = a.n % a.d && a.n < 0n === (op === "floor") ? (a.n < 0n ? -1n : 1n) : 0n;
    return fraction(a.n / a.d + delta);
  }
  return combine(op, a, compute(args[1], values));
}
export function evaluate(answer: Answer, inputs: Inputs): Snapshot {
  const {
    components,
    dataModel: { plan },
  } = answer.message.createSurface;
  const values = new Map<string, Rational | boolean | null>();
  for (const [key, , , amount] of plan.facts) values.set(key, decimal(amount));
  const state: Snapshot = { inputs, results: {}, issues: {} };
  let index = 0;
  for (const field of components) {
    if (field.component === "Column") continue;
    const key = field.id;
    try {
      if (field.component === "Toggle") {
        check(typeof inputs[key] === "boolean");
        values.set(key, inputs[key] as boolean);
      } else if (field.component === "Adjust") {
        check(typeof inputs[key] === "string");
        values.set(key, decimal(inputs[key] as string, field.unit));
      } else {
        const result = compute(plan.metrics[index++][1] as Expression, values);
        state.results[key] = format(result, field.unit);
        values.set(key, result);
      }
    } catch (error) {
      if (!(error instanceof Unavailable)) throw error;
      state.issues[key] = error.issue;
      if (field.component === "Metric") state.results[key] = "";
      values.set(key, null);
    }
  }
  return state;
}

type Dimensions = Map<string, number>;
function merge(a: Dimensions, b: Dimensions, sign = 1) {
  const result = new Map(a);
  for (const [key, v] of b) {
    const sum = (result.get(key) ?? 0) + sign * v;
    if (sum) result.set(key, sum);
    else result.delete(key);
  }
  return result;
}
function dimensions(unit: string): Dimensions {
  if (unit === "1" || unit === "%") return new Map();
  const [head, ...denominators] = unit.split("/");
  let result = new Map([[head, 1]]);
  for (const divisor of denominators) result = merge(result, new Map([[divisor, 1]]), -1);
  return result;
}

export function readAnswer(raw: unknown, surfaceId: string): Answer {
  const answer = schema.parse(raw);
  const surface = answer.message.createSurface;
  const {
    components: [column, ...fields],
    dataModel: { plan, state },
  } = surface;
  check(surface.surfaceId === surfaceId && fields.length === column.children.length);
  const symbols = new Map<string, Dimensions | null>();
  const used = new Set<string>();
  let nodes = 0;
  function validate(tree: unknown, depth = 1): Dimensions | null {
    check(++nodes <= 256 && depth <= 16);
    if (typeof tree === "string") {
      if (symbols.has(tree)) {
        used.add(tree);
        return symbols.get(tree)!;
      }
      decimal(tree, "1", true);
      return new Map();
    }
    check(Array.isArray(tree) && typeof tree[0] === "string" && arities.get(tree[0]) === tree.length - 1);
    const [op, ...args] = tree;
    const dims = args.map((arg) => validate(arg, depth + 1));
    if (op === "pick") {
      check(dims.shift() === null);
      args.shift();
    }
    const [a, b] = dims;
    check(a && b !== null);
    if (op === "mul" || op === "div") return merge(a, b!, op === "mul" ? 1 : -1);
    if (!b || args[1] === "0") return a;
    check(args[0] === "0" || merge(a, b, -1).size === 0);
    return b;
  }
  for (const [key, , units, amount] of plan.facts) {
    check(!symbols.has(key));
    decimal(amount, units, true);
    symbols.set(key, dimensions(units));
  }
  let metrics = 0;
  const required = [...symbols.keys()];
  fields.forEach((field, i) => {
    const { id: key } = field;
    const result = field.component === "Metric";
    check(
      !symbols.has(key) &&
        column.children[i] === key &&
        field.value["@path"] === "/state/" + (result ? "results" : "inputs") + "/" + key,
    );
    if (field.component === "Metric") {
      const entry = plan.metrics[metrics++];
      check(entry && entry[0] === key);
      const dims = validate(entry[1]);
      check(dims && (entry[1] === "0" || merge(dims, dimensions(field.unit), -1).size === 0));
    } else {
      check(metrics === 0);
      required.push(key);
      const current = state.inputs[key];
      if (field.component === "Adjust") {
        check(typeof current === "string");
        const initial = decimal(current, field.unit, true);
        if ([field.min, field.max, field.step, field.origin].some((x) => x !== undefined)) {
          check(field.min && field.max && field.step);
          const low = decimal(field.min, field.unit, true),
            high = decimal(field.max, field.unit, true),
            step = decimal(field.step, field.unit, true);
          check(step.n > 0n);
          const span = combine("div", combine("sub", high, low), step);
          const offset = combine("div", combine("sub", initial, low), step);
          check(
            span.d === 1n &&
              span.n > 0n &&
              offset.d === 1n &&
              offset.n >= 0n &&
              offset.n <= span.n &&
              (!field.origin || offset.n === span.n / 2n),
          );
        }
      } else check(typeof current === "boolean");
    }
    symbols.set(key, field.component === "Toggle" ? null : dimensions(field.unit));
  });
  check(metrics === plan.metrics.length && required.every((key) => used.has(key)));
  const n = fields.length - metrics;
  check(n > 0 && n <= 24 && Object.keys(state.inputs).length === n);
  const actual = evaluate(answer, state.inputs);
  for (const key of ["results", "issues"] as const) {
    check(Object.keys(actual[key]).length === Object.keys(state[key]).length);
    check(Object.entries(actual[key]).every(([k, v]) => state[key][k] === v));
  }
  return answer;
}

export function describe(tree: unknown, names: Map<string, string>): string {
  if (typeof tree === "string") return names.get(tree) ?? tree;
  check(Array.isArray(tree));
  const [op, ...args] = tree;
  const symbol = new Map([
    ["add", "+"],
    ["sub", "−"],
    ["mul", "×"],
    ["div", "÷"],
  ]).get(op);
  const parts = args.map((arg) => describe(arg, names));
  return symbol ? "(" + parts.join(" " + symbol + " ") + ")" : op + "(" + parts.join(", ") + ")";
}
