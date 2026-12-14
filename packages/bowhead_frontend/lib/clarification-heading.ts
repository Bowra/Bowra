/**
 * Question card headings the product writes itself (english-run-audit S4).
 *
 * The `clarification_required` event names such a heading by code (`fallback_kind`) and parameters
 * (`fallback_params`) instead of text, and each surface words it in its own language: the web from the
 * `clarification` messages, IM channels from their own catalog. A heading the model wrote stays in
 * `fallback_text`. Events stored before the codes existed carry text only and keep showing it.
 */

export type ClarificationHeadingParams = Record<string, string | number>;

/** Codes and the parameters each one takes (`clarification_tool.CLARIFICATION_HEADINGS`). */
const HEADING_PARAMS: Record<string, readonly string[]> = {
  multi_default: [],
  rephrase: [],
  datarc_workspace_select: ["count"],
  datarc_workspace_match: ["query", "count"],
  datarc_workspace_plan: ["count"],
  datarc_workspace_plan_running: ["count"],
};

export interface ClarificationHeadingFields {
  fallbackKind?: string;
  fallbackParams?: ClarificationHeadingParams;
}

/** The heading code and parameters of an event payload; `{}` when absent or not recognised. */
export function readClarificationHeading(payload: Record<string, unknown>): ClarificationHeadingFields {
  const message = clarificationHeadingMessage(payload.fallback_kind, payload.fallback_params);
  return message ? { fallbackKind: String(payload.fallback_kind), fallbackParams: message.values } : {};
}

/** The `clarification` message key and values for a heading code, or null when it is not recognised. */
export function clarificationHeadingMessage(
  kind: unknown,
  params: unknown,
): { key: string; values: ClarificationHeadingParams } | null {
  if (typeof kind !== "string" || !Object.hasOwn(HEADING_PARAMS, kind)) return null;
  const record = params && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
  const values: ClarificationHeadingParams = {};
  for (const name of HEADING_PARAMS[kind]!) {
    const value = record[name];
    if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) values[name] = value;
    else return null;
  }
  // The several-questions default is the card's existing title.
  return { key: kind === "multi_default" ? "multi_title" : `heading.${kind}`, values };
}

/** The card heading to show: the model's text, else the coded heading in `t`'s language, else null. */
export function clarificationHeadingText(
  state: ClarificationHeadingFields & { fallbackText?: string | null },
  t: (key: string, values?: ClarificationHeadingParams) => string,
): string | null {
  if (state.fallbackText) return state.fallbackText;
  const message = clarificationHeadingMessage(state.fallbackKind, state.fallbackParams);
  return message ? t(message.key, message.values) : null;
}
