/**
 * The Plugins page's routes: one list for every role (`/capabilities/plugins/`, plugins page S4), where `?source=team`
 * shows the Team Plugins group alone, and one detail page for every Plugin (`/capabilities/plugins/detail/?id=`, S2).
 * Team Plugins are created at `/capabilities/plugins/new/` and edited at `/capabilities/plugins/edit/?id=` (S3). The
 * former 团队插件 tab (`/capabilities/plugins/team/`) and the older `/team/settings/plugins/` and
 * `/team/settings/capabilities/` redirect to the Team group (FR30).
 */
export const PLUGINS_PATH = "/capabilities/plugins/";
export const PLUGIN_DETAIL_PATH = "/capabilities/plugins/detail/";
export const PLUGIN_NEW_PATH = "/capabilities/plugins/new/";
export const PLUGIN_EDIT_PATH = "/capabilities/plugins/edit/";

/** The list, or with `team` its Team Plugins group alone (where owners and team administrators manage them). */
export function pluginsHref(view: "all" | "team" = "all"): string {
  return view === "team" ? `${PLUGINS_PATH}?source=team` : PLUGINS_PATH;
}

/** Where an old Team Plugins address lands: the Team group, keeping its other query parameters and its hash. */
export function teamPluginsListHref(search: string, hash: string): string {
  const params = new URLSearchParams(search);
  params.delete("source");
  const rest = params.toString();
  return `${PLUGINS_PATH}?source=team${rest ? `&${rest}` : ""}${hash}`;
}

/** A built-in Plugin's id on the detail page: `builtin:<name>`; Team Plugins use their `tcap_*` id. */
export function builtinPluginRef(name: string): string {
  return `builtin:${name}`;
}

export function pluginDetailHref(id: string): string {
  return `${PLUGIN_DETAIL_PATH}?${new URLSearchParams({ id }).toString()}`;
}

/** Where an editor page was opened from: `list` returns there; without it an edit returns to the detail page. */
export type PluginEditorFrom = "list";

export function pluginNewHref(from?: PluginEditorFrom): string {
  return from ? `${PLUGIN_NEW_PATH}?${new URLSearchParams({ from }).toString()}` : PLUGIN_NEW_PATH;
}

export function pluginEditHref(id: string, from?: PluginEditorFrom): string {
  return `${PLUGIN_EDIT_PATH}?${new URLSearchParams(from ? { id, from } : { id }).toString()}`;
}

/** The `from` an editor address carries; anything else reads as absent. */
export function pluginEditorFrom(raw: string | null | undefined): PluginEditorFrom | null {
  return raw === "list" ? "list" : null;
}

/** The list an editor opened from it returns to: its Team Plugins group. */
export const PLUGIN_EDITOR_LIST_PATH = pluginsHref("team");

export type PluginRef = { kind: "builtin"; name: string } | { kind: "team"; id: string };

/** What a detail address names; null when it names nothing (the page shows 找不到这个插件). */
export function parsePluginRef(raw: string | null | undefined): PluginRef | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (value.startsWith("builtin:")) {
    const name = value.slice("builtin:".length);
    return name ? { kind: "builtin", name } : null;
  }
  return { kind: "team", id: value };
}
