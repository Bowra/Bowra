"use client";

import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";

// FEATURE_AGENT_CREATE_CONFIG_FORM, from the `/me` capabilities like the other deployment switches the browser needs
// (rollout register: Agent creation in the Configure form, IA P3 F4). Fails closed: without an answer the creation
// section keeps its own card.
let forcedForTest: boolean | null = null;

/** Test hook: force the capability (null returns to the `/me` answer). */
export function setAgentCreateConfigFormCapabilityForTest(value: boolean | null): void {
  forcedForTest = value;
}

export function useAgentCreateConfigFormCapability(): boolean {
  const enabled = useOptionalAuthSession()?.me?.capabilities?.agent_create_config_form === true;
  return forcedForTest ?? enabled;
}
