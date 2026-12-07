"use client";

/**
 * One wording for what a Team Plugin revision changes: the change history (S2) and the editor's 保存前看一眼 (S3)
 * both read "加了「A」、「B」；去掉了「C」" from the same parts.
 */
import { useTranslations } from "next-intl";

import { revisionChangeParts, type RevisionChangePart } from "@/lib/plugin-detail";
import type { TeamPluginRevisionChange } from "@/lib/team-plugins-api";

export interface PluginItemNames {
  tool: (ref: string) => string;
  skill: (id: string) => string;
}

export function useRevisionChangeText(names: PluginItemNames): (change: TeamPluginRevisionChange) => string {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const quoted = (values: string[], name: (value: string) => string) =>
    values.map((value) => pd("item_quoted", { name: name(value) })).join(pd("item_separator"));
  const partText = (part: RevisionChangePart): string => {
    switch (part.kind) {
      case "created":
        return pd("change_created", { tools: part.tools, skills: part.skills });
      case "added":
      case "removed": {
        const items = [quoted(part.tools, names.tool), quoted(part.skills, names.skill)].filter(Boolean).join(pd("item_separator"));
        return pd(part.kind === "added" ? "change_added" : "change_removed", { items });
      }
      case "updated":
        return pd("change_updated", { items: quoted(part.skills, names.skill) });
      case "renamed":
        return pd("change_renamed", { name: part.from });
      case "description":
        return pd("change_description");
      default:
        return pd("change_unchanged");
    }
  };
  return (change) => revisionChangeParts(change).map(partText).join(pd("change_separator"));
}
