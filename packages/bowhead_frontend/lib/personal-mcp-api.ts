import { apiJson } from "@/lib/api-client";

export interface PersonalMcpTool {
  id: string;
  remote_name: string;
  description: string;
  /** The filter hid the service's description; `description` is empty. Older servers omit it. */
  description_hidden?: boolean;
  risk: "unknown" | "write" | "read";
  selected: number;
  schema_digest: string;
  /** One of the service's core tools that Bowhead has reviewed (Zapier); checked when nothing is chosen yet. */
  recommended?: boolean;
}
export interface PersonalMcpConnection {
  id: string;
  name: string;
  endpoint: string;
  /** "oauth": the member signed in at the service with their own account. */
  auth_type: "none" | "bearer" | "api_key" | "oauth";
  /** ready | authorizing (sign-in not finished) | needs_reauth | unreachable | disabled */
  status: string;
  version: number;
  /** Signed-in connections only: where the member signs in. */
  provider_host?: string;
  /** API key connections only: the header the key is sent in. */
  api_key_header?: string;
  tools: PersonalMcpTool[];
}
export interface PersonalMcpAgent {
  id: string;
  display_name: string;
  /** Route name; also displayed when display_name is empty (matching the creation wizard's empty-means-slug behavior). */
  slug: string;
  revision_id: string;
  tool_ids_json: string;
  binding_version: number;
}
export interface PersonalMcpConfirmation {
  id: string;
  turn_id: string;
  session_id: string;
  connection_name: string;
  tool_name: string;
  description: string;
  /** The filter hid the service's description; `description` is empty. Older servers omit it. */
  description_hidden?: boolean;
  agent_name: string;
  expires_at: string;
  arguments: Record<string, unknown>;
}
export function personalMcpApi<T>(
  path: string,
  method = "GET",
  body?: unknown,
) {
  return apiJson<T>(`/api/v1/personal-mcp${path}`, {
    method,
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}
