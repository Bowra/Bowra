"use client";

import type { MouseEvent } from "react";

import { ChevronLeft } from "@/components/icons";
import { AppLink, type LinkNavigation } from "@/components/ui/button-link";

/**
 * "‹ Parent" above a drill-down page's title (controls standard 页面结构 · 返回链接; polish spec D1): 12px ink-4, a 14px
 * left chevron, no outer margin. Put it in `PageHeader crumb` so the header owns the rhythm. It is a real link: the
 * href keeps the deployment prefix, a plain click navigates in the app, and modified or middle clicks open a new tab.
 * Going back inside one view (a drawer, the results pane) is a Button, not a BackLink.
 */
export function BackLink({
  href,
  label,
  navigation,
  onClick,
  className,
}: {
  /** Internal, unprefixed route of the parent page. */
  href: string;
  /** The parent page's name ("团队设置", "额度"). */
  label: string;
  navigation?: LinkNavigation;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Placement only. */
  className?: string;
}) {
  return (
    <AppLink className={["ui-back-link", className].filter(Boolean).join(" ")} href={href} navigation={navigation} onClick={onClick}>
      <ChevronLeft size={14} aria-hidden="true" />
      <span>{label}</span>
    </AppLink>
  );
}
