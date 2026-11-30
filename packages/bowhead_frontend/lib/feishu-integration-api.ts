import { apiJson } from "./api-client";

export interface FeishuBindingSession {
  id: string;
  state: string;
  tenant_key: string;
  feishu_email: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  current_user_email: string | null;
  current_user_id: string;
  already_bound_to_current_user: boolean;
  conflict: boolean;
  can_complete: boolean;
  requires_feishu_proof?: boolean;
}

export function fetchFeishuBindingSession(
  sessionId: string,
): Promise<FeishuBindingSession> {
  return apiJson<FeishuBindingSession>(
    `/api/v1/integrations/feishu/bindings/${encodeURIComponent(sessionId)}`,
  );
}

export async function completeFeishuBindingSession(
  sessionId: string,
): Promise<FeishuBindingSession> {
  return apiJson<FeishuBindingSession>(
    `/api/v1/integrations/feishu/bindings/${encodeURIComponent(sessionId)}/complete`,
    {
      method: "POST",
    },
  );
}

export function prepareFeishuBindingProof(
  sessionId: string,
  method: "bot" | "oauth",
) {
  return apiJson<{ command?: string; authorization_url?: string }>(
    `/api/v1/integrations/feishu/bindings/${encodeURIComponent(sessionId)}/proof`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method }),
    },
  );
}
