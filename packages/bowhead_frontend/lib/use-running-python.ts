/**
 * Durable Python execution projection for Results > Code.
 *
 * Python steps arrive as persisted step_started/step_done events. Reading all
 * turn-store entries for the current session makes live, archived and F5 replay
 * share one source instead of dropping the row when the active step completes.
 */

import { useMemo } from "react";

import { stepDisplayName } from "@/components/chat/step-list/step-name";
import type { StepCodeInput } from "@/components/chat/step-list/types";
import { useTurns } from "./turn-store";

export interface PythonExecutionOutput {
  artifactId: string;
  filename: string | null;
  mime: string | null;
  /** The runner's role for the file; `stdout` is the run's printed output. */
  dataRole?: "stdout" | "structured";
}

export interface PythonExecutionStep {
  turnId: string;
  stepId: string;
  callId: string | null;
  /** Card title: the step's name in the interface language, else the run's stated intent. */
  label: string | null;
  actor: "lead" | "subagent";
  state: "active" | "done" | "failed" | "partial";
  codeInput: StepCodeInput | null;
  stdout: string | null;
  durationMs: number | null;
  outputs: readonly PythonExecutionOutput[];
}

export function useSessionPythonSteps(turnIds: readonly string[]): PythonExecutionStep[] {
  const turns = useTurns(turnIds);
  return useMemo(() => turns.flatMap((turn) => turn.steps
    .filter((step): step is typeof step & { state: PythonExecutionStep["state"] } => (
      step.toolName === "python_sandbox"
      && step.state !== "pending"
      // Preparing (model still writing parameters) is not execution: no codeInput, nothing running yet.
      // Including it flashes a running entry without code in Results > Code; when execution arrives,
      // closing writing (done, no code) filters it away. Execution steps (`step_<call_id>`) are the code entries,
      // matching step-list `foldWritingSteps`: show the execution step only after execution begins.
      && step.stepType !== "lead_thinking_writing"
    ))
    .map((step): PythonExecutionStep => ({
      turnId: turn.turnId,
      stepId: step.stepId,
      callId: step.callId,
      // The backend heading is Chinese by definition; the shared step name follows the interface language.
      label: stepDisplayName(step) || step.label,
      actor: step.subagentId ? "subagent" : "lead",
      state: step.state,
      codeInput: step.codeInput,
      stdout: step.detail?.kind === "stdout" ? step.detail.text : null,
      durationMs: step.durationMs,
      outputs: (step.outputArtifacts ?? []).map((output) => ({
        artifactId: output.artifactId,
        filename: output.filename ?? null,
        mime: output.mime ?? null,
        ...(output.dataRole ? { dataRole: output.dataRole } : {}),
      })),
    }))), [turns]);
}
