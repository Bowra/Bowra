import type { ReactNode } from "react";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { EmptyState, type EmptyStateAction } from "@/components/ui/state-block";

type AdminRouteStateTone = "loading" | "forbidden" | "error";

interface AdminRouteStateProps {
  /** The page title: the same H1 as the loaded page. */
  title: string;
  /** The state in one sentence (checking access, no access, failed to load). */
  children: ReactNode;
  tone?: AdminRouteStateTone;
  /** Rendered under the message, outside the live region (e.g. "who can help" on a forbidden state, diagnostics). */
  aside?: ReactNode;
  /** One next step under the message, outside the live region: Retry after a failed check. */
  action?: EmptyStateAction;
}

/**
 * An admin page that cannot show its content: access is being checked, the role has no access, or the check failed.
 * The page head keeps the page title, and the state replaces the content area (controls standard 反馈 · 空状态).
 */
export function AdminRouteState({
  title,
  children,
  tone = "loading",
  aside,
  action,
}: AdminRouteStateProps) {
  return (
    <div className="admin-config-page">
      <SettingsPageHeader title={title} />
      <EmptyState kind={tone} title={children} aside={aside} primaryAction={action} />
    </div>
  );
}
