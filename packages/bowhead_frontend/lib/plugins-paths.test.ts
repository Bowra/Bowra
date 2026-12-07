import { describe, expect, it } from "vitest";
import { PLUGIN_EDITOR_LIST_PATH, builtinPluginRef, parsePluginRef, pluginDetailHref, pluginEditHref, pluginEditorFrom, pluginNewHref, pluginsHref, teamPluginsListHref } from "./plugins-paths";

describe("Plugin detail addresses", () => {
  it("names built-in Plugins by builtin:<name> and Team Plugins by their id", () => {
    expect(pluginDetailHref(builtinPluginRef("web-research"))).toBe("/capabilities/plugins/detail/?id=builtin%3Aweb-research");
    expect(pluginDetailHref("tcap_a")).toBe("/capabilities/plugins/detail/?id=tcap_a");
    expect(parsePluginRef("builtin:web-research")).toEqual({ kind: "builtin", name: "web-research" });
    expect(parsePluginRef(" tcap_a ")).toEqual({ kind: "team", id: "tcap_a" });
  });

  it("reads an empty or nameless address as naming nothing", () => {
    expect(parsePluginRef(null)).toBeNull();
    expect(parsePluginRef("")).toBeNull();
    expect(parsePluginRef("builtin:")).toBeNull();
  });
});

describe("Plugin editor addresses", () => {
  it("carries the Plugin id and, when opened from the list, from=list", () => {
    expect(pluginNewHref()).toBe("/capabilities/plugins/new/");
    expect(pluginNewHref("list")).toBe("/capabilities/plugins/new/?from=list");
    expect(pluginEditHref("tcap_a")).toBe("/capabilities/plugins/edit/?id=tcap_a");
    expect(pluginEditHref("tcap_a", "list")).toBe("/capabilities/plugins/edit/?id=tcap_a&from=list");
    expect(pluginEditorFrom("list")).toBe("list");
    expect(pluginEditorFrom("detail")).toBeNull();
    expect(pluginEditorFrom(null)).toBeNull();
  });
});

describe("Plugins list addresses", () => {
  it("opens the whole list, or its Team Plugins group where editors opened from the list return", () => {
    expect(pluginsHref()).toBe("/capabilities/plugins/");
    expect(pluginsHref("team")).toBe("/capabilities/plugins/?source=team");
    expect(PLUGIN_EDITOR_LIST_PATH).toBe("/capabilities/plugins/?source=team");
  });

  it("lands a former Team Plugins address on the Team group with its other parameters and hash", () => {
    expect(teamPluginsListHref("", "")).toBe("/capabilities/plugins/?source=team");
    expect(teamPluginsListHref("?capability_return=team", "#list")).toBe("/capabilities/plugins/?source=team&capability_return=team#list");
    expect(teamPluginsListHref("?source=builtin&q=desk", "")).toBe("/capabilities/plugins/?source=team&q=desk");
  });
});
