import type { PyCellSpec, ReportSection } from "@/lib/types";
import type { PythonExecutionStep } from "@/lib/use-running-python";

type CodeSection = Extract<ReportSection, { kind: "sql_block" | "code_block" }>;

export type CodeOutputRef = {
  artifactId: string;
  filename: string | null;
  mime: string | null;
  /** The runner's role for the file; `stdout` is the run's printed output. Never inferred from the filename. */
  dataRole?: OutputDataRole;
};

type OutputDataRole = "stdout" | "structured";

/** Output roles by artifact id, as the session's execution steps carry them. */
type OutputRoles = ReadonlyMap<string, OutputDataRole>;

export type CodeRunItem = {
  key: string;
  language: "python" | "sql" | "shell";
  label: string | null;
  actor: "lead" | "subagent" | null;
  status: "running" | "success" | "error";
  code: string | null;
  codeTruncated: boolean;
  stdout: string | null;
  durationMs: number | null;
  outputs: readonly CodeOutputRef[];
};

function outputRolesFromSteps(steps: readonly PythonExecutionStep[]): OutputRoles {
  const roles = new Map<string, OutputDataRole>();
  for (const step of steps) {
    for (const output of step.outputs) {
      if (output.dataRole && !roles.has(output.artifactId)) roles.set(output.artifactId, output.dataRole);
    }
  }
  return roles;
}

function outputsFromSection(section: CodeSection, stepRoles: OutputRoles): CodeOutputRef[] {
  if (section.kind !== "code_block") return [];
  const refs: Array<{ artifact_id: string; filename?: string; mime?: string; data_role?: string }> = section.output_artifacts?.length
    ? section.output_artifacts
    : (section.output_artifact_ids ?? []).map((artifact_id) => ({ artifact_id }));
  return refs
    .filter((ref) => Boolean(ref.artifact_id))
    .map((ref) => {
      // Sections persisted before the role was kept take it from the same file on the session's execution steps,
      // so a live, persisted and replayed run label the printed output alike.
      const dataRole = ref.data_role === "stdout" || ref.data_role === "structured"
        ? ref.data_role
        : stepRoles.get(ref.artifact_id);
      return {
        artifactId: ref.artifact_id,
        filename: ref.filename ?? null,
        mime: ref.mime ?? null,
        ...(dataRole ? { dataRole } : {}),
      };
    });
}

function runFromSection(section: CodeSection, stepRoles: OutputRoles): CodeRunItem | null {
  const language = section.lang;
  const code = section.code;
  if (!code) return null;
  const outputs = outputsFromSection(section, stepRoles);
  return {
    key: `section:${section.id}`,
    language,
    // The run's printed output is not what the run made, so its stored filename never names the run.
    label: outputs.filter((output) => output.dataRole !== "stdout").map((output) => output.filename).find(Boolean)
      ?? (section.kind === "code_block"
        ? section.summary_payload?.statement_summary ?? null
        : null),
    actor: "lead",
    status: "success",
    code,
    codeTruncated: false,
    stdout: section.kind === "code_block" ? section.stdout_preview ?? null : null,
    durationMs: section.kind === "code_block"
      ? section.summary_payload?.dur_ms ?? section.dur_ms ?? null
      : null,
    outputs,
  };
}

function runFromLegacyCell(cell: PyCellSpec, index: number): CodeRunItem {
  return {
    key: `legacy-cell:${index}:${cell.n}`,
    language: "python",
    label: cell.name || null,
    actor: cell.subagentId ? "subagent" : "lead",
    status: cell.status,
    code: cell.code || null,
    codeTruncated: false,
    stdout: cell.output,
    durationMs: cell.durMs,
    outputs: [],
  };
}

export function projectCodeRuns({
  sections,
  executionSteps = [],
  legacyPyCells = [],
}: {
  sections: readonly ReportSection[];
  executionSteps?: readonly PythonExecutionStep[];
  legacyPyCells?: readonly PyCellSpec[];
}): CodeRunItem[] {
  const codeSections = sections.filter((section): section is CodeSection => (
    section.kind === "code_block"
  ));
  const sectionCallIds = new Set(codeSections
    .filter((section) => section.kind === "code_block")
    .map((section) => section.call_id));
  const eventRuns: CodeRunItem[] = executionSteps
    .filter((step) => !step.callId || !sectionCallIds.has(step.callId))
    .filter((step) => (
      step.state === "active"
      || Boolean(step.codeInput)
      || Boolean(step.stdout)
      || step.outputs.length > 0
    ))
    .map((step) => ({
    key: `event:${step.turnId}:${step.stepId}`,
    language: "python",
    label: step.label || null,
    actor: step.actor,
    status: step.state === "active"
      ? "running"
      : step.state === "failed"
        ? "error"
        : "success",
    code: step.codeInput?.code ?? null,
    codeTruncated: step.codeInput?.truncated ?? false,
    stdout: step.stdout,
    durationMs: step.durationMs,
    outputs: step.outputs,
  }));
  const stepRoles = outputRolesFromSteps(executionSteps);
  const completed = codeSections
    .map((section) => runFromSection(section, stepRoles))
    .filter((run): run is CodeRunItem => run !== null);
  const running = eventRuns.filter((run) => run.status === "running");
  const completedEvents = eventRuns.filter((run) => run.status !== "running").reverse();
  return [
    ...running,
    ...completed,
    ...completedEvents,
    ...legacyPyCells.map(runFromLegacyCell),
  ];
}
