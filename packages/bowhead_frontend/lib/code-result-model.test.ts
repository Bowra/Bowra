// @vitest-environment node
import { describe, expect, it } from "vitest";

import { projectCodeRuns } from "./code-result-model";

describe("projectCodeRuns", () => {
  it("projects running and completed runs without inventing artifact outputs", () => {
    const runs = projectCodeRuns({
      executionSteps: [{
        turnId: "turn_1",
        stepId: "step_1",
        callId: null,
        label: "Computing",
        actor: "lead",
        state: "active",
        codeInput: null,
        stdout: null,
        durationMs: null,
        outputs: [],
      }],
      sections: [{
        id: "sec_1",
        kind: "code_block",
        call_id: "call_secret",
        lang: "python",
        code: "print('safe')",
        stdout_preview: "safe\n",
        output_artifacts: [{
          artifact_id: "art_output",
          filename: "result.csv",
          mime: "text/csv",
        }],
        summary_payload: {
          n_lines: 1,
          statement_summary: "Python script",
          dur_ms: 120,
        },
      }],
    });

    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ status: "running", code: null, outputs: [] });
    expect(runs[1]).toMatchObject({
      status: "success",
      code: "print('safe')",
      stdout: "safe\n",
      durationMs: 120,
      outputs: [{ artifactId: "art_output", filename: "result.csv" }],
    });
    expect(JSON.stringify(runs)).not.toContain("call_secret");
  });

  it("does not invent code runs without active execution or durable code sections", () => {
    const runs = projectCodeRuns({
      sections: [],
      executionSteps: [],
    });
    expect(runs).toEqual([]);
  });

  it("keeps a completed persisted Python step and its stable outputs", () => {
    const runs = projectCodeRuns({
      sections: [],
      executionSteps: [{
        turnId: "turn_1",
        stepId: "step_1",
        callId: "call_1",
        label: "运行 Python",
        actor: "subagent",
        state: "done",
        codeInput: {
          language: "python",
          code: "print('durable')",
          truncated: false,
        },
        stdout: "durable\n",
        durationMs: 42,
        outputs: [{
          artifactId: "art_1",
          filename: "result.csv",
          mime: "text/csv",
        }],
      }],
    });

    expect(runs).toEqual([expect.objectContaining({
      key: "event:turn_1:step_1",
      status: "success",
      code: "print('durable')",
      stdout: "durable\n",
      durationMs: 42,
      outputs: [{ artifactId: "art_1", filename: "result.csv", mime: "text/csv" }],
    })]);
  });

  it("deduplicates a persisted Python step when a matching code section exists", () => {
    const runs = projectCodeRuns({
      sections: [{
        id: "sec_1",
        kind: "code_block",
        call_id: "call_1",
        lang: "python",
        code: "print('section wins')",
      }],
      executionSteps: [{
        turnId: "turn_1",
        stepId: "step_1",
        callId: "call_1",
        label: "运行 Python",
        actor: "subagent",
        state: "done",
        codeInput: {
          language: "python",
          code: "print('event')",
          truncated: false,
        },
        stdout: null,
        durationMs: null,
        outputs: [],
      }],
    });

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      key: "section:sec_1",
      code: "print('section wins')",
    });
  });

  it("labels the printed output by the runner role kept on the section, never by its filename", () => {
    const runs = projectCodeRuns({
      sections: [{
        id: "sec_1",
        kind: "code_block",
        call_id: "call_1",
        lang: "python",
        code: "print(1)",
        output_artifacts: [
          // A workdir file may share the stdout filename; without the role it stays an ordinary output.
          { artifact_id: "art_named", filename: "sandbox-stdout.txt", mime: "text/plain" },
          { artifact_id: "art_stdout", filename: "sandbox-stdout.txt", mime: "text/plain", data_role: "stdout" },
        ],
        summary_payload: { n_lines: 1, statement_summary: "Python script", dur_ms: 5 },
      }],
    });

    expect(runs[0]!.outputs).toEqual([
      { artifactId: "art_named", filename: "sandbox-stdout.txt", mime: "text/plain" },
      { artifactId: "art_stdout", filename: "sandbox-stdout.txt", mime: "text/plain", dataRole: "stdout" },
    ]);
    expect(runs[0]!.label).toBe("sandbox-stdout.txt");
  });

  it("fills the role of a section stored without it from the same file on the session's execution steps", () => {
    const runs = projectCodeRuns({
      sections: [{
        id: "sec_old",
        kind: "code_block",
        call_id: "call_old",
        lang: "python",
        code: "print('old')",
        output_artifacts: [
          { artifact_id: "art_stdout", filename: "sandbox-stdout.txt", mime: "text/plain" },
          { artifact_id: "art_csv", filename: "rows.csv", mime: "text/csv" },
        ],
        summary_payload: { n_lines: 1, statement_summary: "Python script", dur_ms: 5 },
      }, {
        id: "sec_print_only",
        kind: "code_block",
        call_id: "call_print_only",
        lang: "python",
        code: "print('only')",
        output_artifact_ids: ["art_stdout_2"],
        summary_payload: { n_lines: 1, statement_summary: "Python script", dur_ms: 5 },
      }],
      executionSteps: [{
        turnId: "turn_1",
        stepId: "step_old",
        callId: "call_old",
        label: "运行代码",
        actor: "lead",
        state: "done",
        codeInput: null,
        stdout: null,
        durationMs: null,
        outputs: [
          { artifactId: "art_stdout", filename: "sandbox-stdout.txt", mime: "text/plain", dataRole: "stdout" },
          { artifactId: "art_csv", filename: "rows.csv", mime: "text/csv", dataRole: "structured" },
        ],
      }, {
        turnId: "turn_1",
        stepId: "step_print_only",
        callId: "call_print_only",
        label: "运行代码",
        actor: "lead",
        state: "done",
        codeInput: null,
        stdout: null,
        durationMs: null,
        outputs: [{ artifactId: "art_stdout_2", filename: "sandbox-stdout.txt", mime: "text/plain", dataRole: "stdout" }],
      }],
    });

    // The steps only lend their roles: each run still comes from its section.
    expect(runs.map((run) => run.key)).toEqual(["section:sec_old", "section:sec_print_only"]);
    expect(runs[0]!.outputs.map((output) => output.dataRole)).toEqual(["stdout", "structured"]);
    // The printed output never names the run.
    expect(runs[0]!.label).toBe("rows.csv");
    expect(runs[1]!.outputs).toEqual([{ artifactId: "art_stdout_2", filename: null, mime: null, dataRole: "stdout" }]);
    expect(runs[1]!.label).toBe("Python script");
  });

  it("keeps transient cells only for the explicit legacy rollback surface", () => {
    const runs = projectCodeRuns({
      sections: [],
      legacyPyCells: [{
        n: 2,
        name: "legacy analysis",
        status: "error",
        code: "raise ValueError()",
        output: "ValueError",
        durMs: 75,
        turnId: "turn_internal",
        subagentId: "agent_internal",
      }],
    });

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "error",
      code: "raise ValueError()",
      stdout: "ValueError",
    });
  });
});
