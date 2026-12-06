import { BUILTIN_SUBAGENT_NAMES } from "@/lib/team-settings-paths";

/**
 * One built-in Agent's page in My Agents › 内置智能体 (IA P3 B1). Built-in Agents are defined by the product's
 * manifests, so the static export renders one page per known name; the management layout's view follows the path
 * (`AgentManagementRoute` reads the name) and loads the Team's settings in the browser.
 */
export function generateStaticParams() {
  return BUILTIN_SUBAGENT_NAMES.map((name) => ({ name }));
}

export default function BuiltinAgentRoutePage() {
  return null;
}
