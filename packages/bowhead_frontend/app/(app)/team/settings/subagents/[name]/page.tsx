import { BUILTIN_SUBAGENT_NAMES } from "@/lib/team-settings-paths";
import { LegacyBuiltinAgentRedirect } from "./builtin-agent-redirect";

/**
 * A built-in Agent's former Team settings page. Its page is now `/agents/manage/builtin/<name>/` (IA P3 B2); the static
 * export still renders one redirect per known name so bookmarks and earlier links keep working.
 */
export function generateStaticParams() {
  return BUILTIN_SUBAGENT_NAMES.map((name) => ({ name }));
}

export default function LegacyBuiltinAgentPage() {
  return <LegacyBuiltinAgentRedirect />;
}
