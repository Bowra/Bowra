"use client";

import { useState } from "react";

import { Building, Users } from "@/components/icons";

export type AvatarSize = 20 | 24 | 28 | 32;

/** The first character of a name (a whole character, so an emoji is not split), upper-cased for Latin letters. */
export function avatarInitial(name: string): string {
  const first = Array.from(name.trim())[0] ?? "";
  return first.toLocaleUpperCase();
}

/**
 * A round initial before a person's name (controls standard 筛选与身份 · 头像; decision 22): a neutral fill for
 * everyone, the accent only for the current user, roles shown by Badge and never by colour. A group shows the people
 * icon and a Space the building icon of the Space switcher, both on the lighter fill. The name always sits next to it,
 * so it is hidden from assistive technology by default. Agents use AgentBadge, not Avatar.
 */
export function Avatar({
  name,
  self = false,
  size = 28,
  src,
  kind = "person",
  decorative = true,
  className,
}: {
  name: string;
  /** The current user: accent fill. */
  self?: boolean;
  size?: AvatarSize;
  /** A profile picture; when it fails to load the initial comes back. */
  src?: string;
  /** `group` shows the people icon (shared with a group); `space` the Space icon (shared with a Space's members). */
  kind?: "person" | "group" | "space";
  /** False only where no name is written beside it: then it is an image named by `name`. */
  decorative?: boolean;
  /** Placement only. */
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = Boolean(src) && failed !== src && kind === "person";
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": name };
  return (
    <span
      className={["ui-avatar", `ui-avatar--${size}`, className].filter(Boolean).join(" ")}
      data-self={self || undefined}
      data-kind={kind}
      {...a11y}
    >
      {kind === "group" ? (
        <Users size={size >= 28 ? 16 : 14} aria-hidden="true" />
      ) : kind === "space" ? (
        <Building size={size >= 28 ? 16 : 14} aria-hidden="true" />
      ) : showImage ? (
        <img src={src} alt="" onError={() => setFailed(src ?? null)} />
      ) : (
        avatarInitial(name)
      )}
    </span>
  );
}
