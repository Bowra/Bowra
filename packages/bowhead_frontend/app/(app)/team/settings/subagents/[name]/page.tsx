import { BuiltinSubagentSettingsRoute } from "@/components/settings/builtin-subagent-page";
import { BUILTIN_SUBAGENT_NAMES } from "@/lib/team-settings-paths";

/**
 * One built-in Agent's configuration page (capability picker design §4 S5). Built-in Agents are defined by the
 * product's manifests, so the static export renders one page per known name, the same way personal settings render
 * one page per tab; the page reads the name with `useParams` and loads the team's settings in the browser.
 */
export function generateStaticParams() {
  return BUILTIN_SUBAGENT_NAMES.map((name) => ({ name }));
}

export default function BuiltinSubagentSettingsPage() {
  return <BuiltinSubagentSettingsRoute />;
}
