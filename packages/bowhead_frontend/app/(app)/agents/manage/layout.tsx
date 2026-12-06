import { Suspense, type ReactNode } from "react";
import { AgentManagementRoute } from "@/components/agents/agent-management-route";
import { AgentPageFrame } from "@/components/agents/agent-page-frame";

/**
 * My Agents and its tabs (hired, created, shared, archived, and the Team tabs governance, team and builtin, with each
 * built-in Agent's page at builtin/<name>/) are separate routes. Hosting the frame
 * and the management view here keeps the header, the tab bar and the loaded rows mounted when a tab changes,
 * so only the list area updates. The routes' pages render nothing; the view follows the path.
 */
export default function AgentManagementLayout({ children }: { children: ReactNode }) {
  return <AgentPageFrame page="manage" allowOwnerDeepLink><Suspense fallback={null}><AgentManagementRoute /></Suspense>{children}</AgentPageFrame>;
}
