/**
 * Where the add wizard (`CreateToolCard`) reads and saves: the team Tool Source API or the member's own
 * personal MCP connections. The card keeps one implementation of every step; only these calls and a few
 * capability flags differ (Capability Center tech design, S6).
 */
import type { ConnectorPreset } from "@/components/canvas/sections/preset-directory";
import {
  authorizeSource,
  createSource,
  listConnectorPresets,
  previewSource,
  proposeDescriptions,
  teamMcpOAuthRecovery,
  type CreateSourceBody,
  type OpSummary,
  type PreviewResult,
  type ProposeResult,
} from "@/lib/team-tool-sources-api";
import { personalMcpApi, type PersonalMcpConnection } from "@/lib/personal-mcp-api";
import { toolDescriptionText } from "@/lib/tool-labels";
import { codedErrorMessage } from "@/lib/user-facing-error";

export type SourceMode = "url" | "mcp" | "json";
export type PreviewRequest = Parameters<typeof previewSource>[0];
export type FailureStep = "parse" | "authorize" | "create";

export interface CreatedSourceSummary {
  name: string;
  op_count: number;
  available_op_count?: number;
  approval_unavailable_count?: number;
  /** Personal: the connection was saved but the chosen Tools were not (why, in catalog copy). */
  selection_failed?: string;
  /** Personal: chosen Tools the service no longer listed when the connection was saved. */
  dropped_count?: number;
}

export interface CreateToolBackend {
  /** Step-1 source tabs, in order. A single mode renders no tab list. */
  readonly modes: readonly SourceMode[];
  /** Message namespace whose keys override `create_tool.*` copy (personal wording). */
  readonly copyNamespace?: string;
  /** Team only: the "members use this account" note on the sign-in step. */
  readonly sharedOAuthNote: boolean;
  /** Team only: per-tool description overrides sent with create. */
  readonly descriptionOverrides: boolean;
  /** Personal: an API key is sent in a header the member names. Team API keys use X-API-Key. */
  readonly apiKeyHeader: boolean;
  readonly nameMaxLength: number;
  listPresets(): Promise<ConnectorPreset[]>;
  preview(body: PreviewRequest): Promise<PreviewResult>;
  create(body: CreateSourceBody): Promise<CreatedSourceSummary>;
  /**
   * Start a sign-in for a connection that is not saved yet and return the provider URL.
   * `pendingId` is the id a previous failed attempt already created (team retry); `created`
   * reports a newly created id so failures after it are attributed to "authorize".
   */
  startOAuth(input: { name: string; url: string; pendingId: string | null }, phase: { created(id: string): void }): Promise<string>;
  /** OpenAPI description drafting; absent hides 「AI 建议描述」. */
  proposeDescriptions?: (body: { openapi_spec_json: string; selected_op_ids: string[] }) => Promise<ProposeResult>;
  /** Team only: map a sign-in start failure to a settings.tools recovery key. */
  oauthRecovery?: (error: unknown) => "oauth_callback_rejected" | "oauth_registration_rejected" | null;
  /** Backend-specific failure copy; receives the card's own message as the fallback. */
  failureMessage?: (step: FailureStep, cause: unknown, fallback: string) => string;
}

export const teamCreateToolBackend: CreateToolBackend = {
  modes: ["url", "mcp", "json"],
  sharedOAuthNote: true,
  descriptionOverrides: true,
  apiKeyHeader: false,
  nameMaxLength: 60,
  listPresets: () => listConnectorPresets(),
  preview: (body) => previewSource(body),
  create: (body) => createSource(body),
  async startOAuth({ name, url, pendingId }, phase) {
    // Create the empty source once: a retry after an authorize failure re-authorizes the same source.
    let id = pendingId;
    if (!id) {
      const source = await createSource({
        kind: "mcp",
        name,
        base_url: url,
        selected_op_ids: [],
        auth_type: "oauth",
        visibility: "team_wide",
      });
      id = source.id;
      phase.created(id);
    }
    const { authorization_url } = await authorizeSource(id);
    return authorization_url;
  },
  proposeDescriptions: (body) => proposeDescriptions(body),
  oauthRecovery: (error) => teamMcpOAuthRecovery(error),
};

// ── personal MCP ────────────────────────────────────────────────────────────

interface PersonalPreviewResponse {
  endpoint: string;
  tools: Array<{ remote_name: string; description: string; description_hidden?: boolean; risk: string; recommended?: boolean }>;
}

function errorCode(cause: unknown): string | undefined {
  const code = cause && typeof cause === "object" ? (cause as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}

function personalMessage(cause: unknown, fallback: string): string {
  return codedErrorMessage(cause, fallback, ["personal_mcp_"]);
}

/** The card's `{auth_type, auth: {value, header_name}}` in the personal API's `{auth_type, value, header}` form. */
function personalCredential(body: { auth_type?: string; auth?: Record<string, string> | null }) {
  const authType = body.auth_type === "bearer" || body.auth_type === "api_key" ? body.auth_type : "none";
  const value = body.auth?.value;
  if (authType === "none" || !value) return { auth_type: authType };
  return authType === "api_key"
    ? { auth_type: authType, value, header: body.auth?.header_name || "X-API-Key" }
    : { auth_type: authType, value };
}

export const personalCreateToolBackend: CreateToolBackend = {
  modes: ["mcp"],
  copyNamespace: "personalMcp.wizard",
  sharedOAuthNote: false,
  descriptionOverrides: false,
  apiKeyHeader: true,
  nameMaxLength: 40,
  async listPresets() {
    const { items } = await personalMcpApi<{ items: ConnectorPreset[] }>("/presets");
    return items;
  },
  async preview(body) {
    const endpoint = body.mcp_url ?? "";
    try {
      const result = await personalMcpApi<PersonalPreviewResponse>("/preview", "POST", { endpoint, ...personalCredential(body) });
      const operations: OpSummary[] = result.tools.map((tool) => ({
        operation_id: tool.remote_name,
        method: "MCP",
        path: "",
        summary: toolDescriptionText(tool),
        // Personal discovery never trusts remote annotations: an unreviewed tool asks the member on every call.
        is_write: false,
        approval_executable: null,
        tags: [],
        ...(tool.recommended ? { recommended: true } : {}),
      }));
      return {
        route_away: false,
        kind: "mcp",
        operations,
        count: operations.length,
        tags: [],
        tools_schema: [],
        prompts_schema: [],
        prompts_count: 0,
      };
    } catch (cause) {
      // The same 409 create raises when the service wants the member to sign in.
      if (errorCode(cause) === "personal_mcp_needs_oauth") {
        return { route_away: false, kind: "mcp", needs_oauth: true, mcp_url: endpoint, provider_hint: null };
      }
      throw cause;
    }
  },
  async create(body) {
    // Create reads the tool list again on the server (the browser never supplies it), and saves
    // every Tool unselected; the chosen ones are then selected by name.
    const saved = await personalMcpApi<{ connection_id: string; connections: PersonalMcpConnection[] }>("", "POST", {
      name: body.name,
      endpoint: body.base_url,
      ...personalCredential(body),
    });
    const connection = saved.connections.find((item) => item.id === saved.connection_id);
    const wanted = new Set(body.selected_op_ids);
    if (!connection) return { name: body.name, op_count: 0, available_op_count: 0, dropped_count: 0, selection_failed: "" };
    const ids = connection.tools.filter((tool) => wanted.has(tool.remote_name)).map((tool) => tool.id);
    const summary = { name: connection.name, op_count: ids.length, available_op_count: ids.length, dropped_count: wanted.size - ids.length };
    try {
      await personalMcpApi(`/${connection.id}`, "PATCH", { version: connection.version, status: "ready", selected_tool_ids: ids });
    } catch (cause) {
      return { ...summary, op_count: 0, available_op_count: 0, selection_failed: personalMessage(cause, "") };
    }
    return summary;
  },
  async startOAuth({ name, url }) {
    // The route creates the waiting connection itself and removes it again if the sign-in cannot start.
    const { authorize_url } = await personalMcpApi<{ authorize_url: string; connection_id: string }>("/oauth/authorize", "POST", {
      name,
      endpoint: url,
    });
    return authorize_url;
  },
  failureMessage: (_step, cause, fallback) => personalMessage(cause, fallback),
};
