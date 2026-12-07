import { apiFetch, readApiError } from "./api-client";
import type { AgentAuthoringTool } from "./agents-api";

export type DiscoveryTool = Pick<
  AgentAuthoringTool,
  | "stable_ref"
  | "display_name"
  | "description"
  | "display_name_zh"
  | "description_zh"
  | "display_name_en"
  | "description_en"
  | "display_name_de"
  | "description_de"
  | "display_name_fr"
  | "description_fr"
  | "source_kind"
  | "source_display_name"
  | "risk"
  | "selectable"
  | "locked_reason"
> & {
  /** The Team Plugin template that added this copy of a connection's Tool (`notion_knowledge`); absent otherwise. */
  plugin_template?: string | null;
} & Partial<TeamToolFacts>;

/** Whose account a team connection's calls use and whether it needs attention (no credential or address). */
export interface TeamToolConnection {
  account: "none" | "credential" | "oauth";
  workspace_name: string | null;
  /** The service stopped renewing the OAuth sign-in: every call fails until an administrator authorizes again. */
  attention: "sign_in_ended" | null;
}

/** What the Tools page states about a team-connection Tool (Tools page S4 tech design 3.1); absent on older servers. */
export interface TeamToolFacts {
  /** The service's own name for it: the MCP Tool name or the OpenAPI operationId. */
  operation_id: string | null;
  /** The HTTP method of an OpenAPI operation, else null. */
  method: string | null;
  /** Owners and team administrators only: the OpenAPI path. */
  path?: string | null;
  risk_source: "native_registry" | "openapi_method" | "mcp_annotation" | "admin_override" | "unknown_default";
  /** Calls wait for the member who started the task. */
  requester_confirms: boolean;
  /** Its category can be confirmed in the connection's category dialog. */
  category_confirmable: boolean;
  /** An administrator confirmed a category, and the service has since changed this Tool's definition. */
  category_needs_reconfirmation: boolean;
  /** The description is the team's rewrite, not the service's text. */
  description_edited: boolean;
  /** Null for Tools that do not come from a team connection (built-in providers). */
  connection: TeamToolConnection | null;
}
export interface DiscoveryPlugin {
  id: string;
  name: string;
  description: string;
  tool_count: number;
  skill_count: number;
  /** Team Plugins only. Owners and team admins also receive disabled ones; members get active ones only. */
  status?: "active" | "disabled";
}
export interface CapabilityDiscoveryCatalog {
  tools: DiscoveryTool[];
  /** Read-only resources used by enabled system Agents; not team-selectable IDs. */
  builtin_plugins?: Omit<DiscoveryPlugin, "description">[];
  /** Team plugins; retain the discovery API's compatibility field name. */
  capabilities: DiscoveryPlugin[];
}

export async function fetchCapabilityDiscoveryCatalog(): Promise<CapabilityDiscoveryCatalog> {
  const response = await apiFetch("/api/v1/capability-catalog");
  if (!response.ok) throw await readApiError(response);
  return response.json() as Promise<CapabilityDiscoveryCatalog>;
}
