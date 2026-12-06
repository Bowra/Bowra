import type { AgentConfigFormValue } from "@/components/agents/agent-config-form";
import { withoutSkillOperationToolRefs } from "@/lib/agent-tool-selection";
import type { ManualSubagentDraftDefinition } from "@/lib/subagent-drafts-api";

/**
 * A creation draft (`ManualDefinitionBody`) and the Configure form's value, both ways (IA P3 F4). Creating is the first
 * draft of the Configure form: the draft keeps its own shape and save path, and the form edits it through this adapter.
 */

const DEFAULT_MAX_ITERATIONS = 12;

/** Team connections with a selected Tool (`teammcp.<connection>.<operation>`): a connection is picked whole (IA P3 F2). */
export function draftToolConnectionIds(toolRefs: readonly string[]): string[] {
  return [...new Set(toolRefs
    .filter((ref) => ref.startsWith("teammcp.") && ref.split(".").length >= 3)
    .map((ref) => ref.split(".")[1]))].sort();
}

function outputSchemaText(definition: Partial<ManualSubagentDraftDefinition>): string {
  if (typeof definition.output_schema_text === "string") return definition.output_schema_text;
  return definition.output_schema ? JSON.stringify(definition.output_schema, null, 2) : "";
}

/** The draft as the form edits it. Before v1 an Agent is private and has no listing extras, knowledge sources or extensions. */
export function agentConfigValueFromDraft(definition: Partial<ManualSubagentDraftDefinition>, options: { locale: string }): AgentConfigFormValue {
  // Stored Skill operation Tools are granted by the selected Skills; they are never picked on their own.
  const toolRefs = [...new Set(withoutSkillOperationToolRefs(definition.tool_refs ?? []))].sort();
  const grants = [...(definition.skill_grants ?? [])].sort((left, right) => left.skill_ref.name.localeCompare(right.skill_ref.name));
  return {
    identifier: definition.name ?? "",
    displayName: definition.display_name ?? "",
    description: definition.description ?? "",
    systemPrompt: definition.system_prompt ?? "",
    outputSchema: outputSchemaText(definition),
    // Unset means the Team default; creating shows no model, and a model the draft carries is kept (IA P3 F1).
    model: typeof definition.model === "string" ? definition.model : "",
    maxIterations: definition.max_iterations ?? DEFAULT_MAX_ITERATIONS,
    pluginIds: [...(definition.capability_ids ?? [])],
    builtinPluginIds: [...new Set(definition.builtin_plugin_ids ?? [])].sort(),
    toolConnectionIds: draftToolConnectionIds(toolRefs),
    toolRefs,
    skillNames: grants.map((grant) => grant.skill_ref.name),
    skillGrants: grants,
    sourceLocale: options.locale,
    listingExtras: {},
    capabilityProtocolBlock: false,
    primaryCapabilityRef: null,
    extensionFields: {},
    knowledgeAccess: undefined,
    audienceMode: "private",
    userIds: [],
    groupIds: [],
  };
}

/**
 * The form's value as the draft stores it. The texts are kept as typed (the draft saves incomplete input); the structured
 * output keeps its text and, when it is a JSON object, the parsed schema. Team connections follow the selected Tools.
 */
export function draftDefinitionFromAgentConfigValue(value: AgentConfigFormValue): ManualSubagentDraftDefinition {
  let outputSchema: Record<string, unknown> | null = null;
  if (value.outputSchema.trim()) {
    try {
      const parsed = JSON.parse(value.outputSchema) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) outputSchema = parsed as Record<string, unknown>;
    } catch {
      outputSchema = null;
    }
  }
  const toolRefs = [...new Set(value.toolRefs)].sort();
  const connections = draftToolConnectionIds(toolRefs);
  return {
    name: value.identifier ?? "",
    display_name: value.displayName,
    description: value.description,
    system_prompt: value.systemPrompt,
    tool_refs: toolRefs,
    skill_grants: [...value.skillGrants],
    capability_ids: [...value.pluginIds],
    ...(value.builtinPluginIds.length ? { builtin_plugin_ids: [...value.builtinPluginIds].sort() } : {}),
    ...(connections.length ? { team_tool_connections: connections } : {}),
    max_iterations: value.maxIterations,
    model: value.model.trim() ? value.model : null,
    output_schema: outputSchema,
    output_schema_text: value.outputSchema,
    visibility: "creator_only",
  };
}
