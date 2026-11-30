import { describe, expect, it } from "vitest";
import {
  COACH_AGENT_ID, draftConnectionKind, referenceStartAddressesCoach, sendCarriesDraftBinding, startCarriesDraftBinding,
  type DraftBindingSend,
} from "./coach-alignment-continue";
import type { InputDocument, ResourceRef } from "./composer-input-document";

const agent = (resource: ResourceRef, index = 1) => ({
  type: "reference" as const, node_id: `00000000-0000-4000-8000-00000000000${index}`, label: "Agent", parameters: {}, resource,
});
const start = (...resources: ResourceRef[]): InputDocument => ({
  schema_version: 1,
  nodes: [...resources.map((resource, index) => agent(resource, index + 1)), { type: "text", text: " 我想创建一个新的智能体" }],
});
const coach: ResourceRef = { kind: "agent", source_kind: "system", id: COACH_AGENT_ID, version: `sha256:${"a".repeat(64)}` };

describe("referenceStartAddressesCoach", () => {
  it("accepts an @ start whose only Agent is the system Coach", () => {
    expect(referenceStartAddressesCoach(start(coach))).toBe(true);
    expect(referenceStartAddressesCoach(start(coach, { kind: "skill", source_kind: "builtin", id: "sales-sop", version: `sha256:${"b".repeat(64)}` }))).toBe(true);
  });

  it("refuses other Agents, a second Agent, Skill-only starts and plain text", () => {
    expect(referenceStartAddressesCoach(start({ ...coach, id: "system:configuration-agent" }))).toBe(false);
    expect(referenceStartAddressesCoach(start({ kind: "agent", source_kind: "team", id: "system:agent-coach", version: "arv_1", assignment_id: "asg_1", release_id: "rel_1" }))).toBe(false);
    expect(referenceStartAddressesCoach(start(coach, { ...coach, id: "compute" }))).toBe(false);
    expect(referenceStartAddressesCoach(start({ kind: "skill", source_kind: "builtin", id: "sales-sop", version: `sha256:${"b".repeat(64)}` }))).toBe(false);
    expect(referenceStartAddressesCoach(null)).toBe(false);
  });
});

describe("startCarriesDraftBinding", () => {
  it("keeps the open draft for an ordinary start and an @Coach start", () => {
    expect(startCarriesDraftBinding("start", null, null)).toBe(true);
    expect(startCarriesDraftBinding("start", null, "planning")).toBe(true);
    expect(startCarriesDraftBinding("start", start(coach), null)).toBe(true);
    expect(startCarriesDraftBinding("start", start(coach), "off")).toBe(true);
  });

  it("leaves it off other @ starts, plan-mode @Coach starts and steers", () => {
    expect(startCarriesDraftBinding("start", start({ ...coach, id: "system:configuration-agent" }), null)).toBe(false);
    expect(startCarriesDraftBinding("start", start(coach), "planning")).toBe(false);
    expect(startCarriesDraftBinding("steer", start(coach), null)).toBe(false);
    expect(startCarriesDraftBinding("steer", null, null)).toBe(false);
  });
});

describe("draft connection line follows the binding predicate", () => {
  const send = (change: Partial<DraftBindingSend> = {}): DraftBindingSend => ({
    bound: true, trialChat: false, documentRevision: false, actionKind: "start", referenceInput: null, planningMode: null, ...change,
  });

  it("says the chat edits the draft for an ordinary start, and @Coach does for an @Coach start", () => {
    expect(draftConnectionKind(send())).toBe("chat");
    expect(draftConnectionKind(send({ planningMode: "planning" }))).toBe("chat");
    expect(draftConnectionKind(send({ referenceInput: start(coach) }))).toBe("coach");
    expect(draftConnectionKind(send({ referenceInput: start(coach), planningMode: "off" }))).toBe("coach");
  });

  it("shows nothing whenever the send would not carry the binding", () => {
    for (const change of [
      { bound: false },
      { actionKind: "steer" as const },
      { referenceInput: start({ ...coach, id: "system:configuration-agent" }) },
      { referenceInput: start(coach), planningMode: "planning" as const },
      { referenceInput: start(coach), trialChat: true },
      { documentRevision: true },
    ]) {
      expect(sendCarriesDraftBinding(send(change))).toBe(false);
      expect(draftConnectionKind(send(change))).toBe("none");
    }
  });

  it("agrees with startCarriesDraftBinding for every bound start and steer", () => {
    for (const actionKind of ["start", "steer"] as const)
      for (const referenceInput of [null, start(coach), start({ ...coach, id: "compute" })])
        for (const planningMode of [null, "off", "planning"] as const)
          expect(sendCarriesDraftBinding(send({ actionKind, referenceInput, planningMode })))
            .toBe(startCarriesDraftBinding(actionKind, referenceInput, planningMode));
  });
});
