"use client";

/**
 * One tool-source row, shared by 团队连接 and 我的连接 on the Connections page: name and badges, a meta line,
 * an optional primary action and the ⋯ menu, the availability switch, and an expand button that shows the
 * selected Tools below. Callers own every label, menu item and handler; this file only lays them out, so both
 * pages look and behave the same.
 */
import { Fragment, type ReactNode, type Ref } from "react";
import { useTranslations } from "next-intl";
import { ChevronRight } from "lucide-react";

import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { Switch } from "@/components/ui/switch";

/** MCP or OpenAPI, as on the team page. */
export function SourceKindBadge({ kind }: { kind: string }) {
  const t = useTranslations("settings.tools");
  const isMcp = kind === "mcp";
  return <span className={`legacy-badge-tool-kind ${isMcp ? "is-mcp" : "is-openapi"}`}>{isMcp ? t("kind_mcp") : t("kind_openapi")}</span>;
}

/** The availability switch of a source row. */
export function SourceStatusToggle({
  on,
  busy,
  disabled,
  label,
  buttonRef,
  onToggle,
}: {
  on: boolean;
  busy?: boolean;
  disabled?: boolean;
  label: string;
  buttonRef?: (node: HTMLButtonElement | null) => void;
  onToggle: () => void;
}) {
  return (
    <Switch
      ref={buttonRef}
      checked={on}
      aria-label={label}
      busy={busy}
      disabled={disabled}
      onCheckedChange={() => onToggle()}
      className={`legacy-switch-tools${on ? " is-on" : ""}${busy || disabled ? " is-inert" : ""}${disabled ? " is-disabled" : ""}`}
    >
      <span className={`legacy-switch-tools-knob${on ? " is-on" : ""}`} />
    </Switch>
  );
}

export function SourceRow({
  name,
  badges,
  note,
  meta,
  extra,
  primaryAction,
  menu,
  availability,
  expand,
  detail,
  off = false,
  id,
  landed = false,
}: {
  name: string;
  /** Kind, sign-in and state badges after the name. */
  badges?: ReactNode;
  /** A line under the name (for example the signed-in workspace). */
  note?: ReactNode;
  /** Meta items (address, Tool counts, dates), separated by "·". */
  meta: ReactNode[];
  /** Lines under the meta line (usage, connection test result). */
  extra?: ReactNode;
  /** The one action the row needs now (authorize, continue sign-in, choose Tools). */
  primaryAction?: ReactNode;
  menu: { label: string; actions: RowAction[]; pending?: boolean; containerRef?: Ref<HTMLDivElement> };
  availability: { label: string; control: ReactNode };
  expand: { expanded: boolean; controlsId: string; expandLabel: string; collapseLabel: string; onToggle: () => void };
  /** Shown under the row; the caller decides when (expanded, or while a search matches inside). */
  detail?: ReactNode;
  off?: boolean;
  /** Element id, for a link that scrolls to this row. */
  id?: string;
  /** The row a link opened, outlined in the accent colour until the page is left. */
  landed?: boolean;
}) {
  return (
    <div id={id} data-landed={landed || undefined} className={`legacy-ai-tools-card ai-tools-card${off ? " is-off" : ""}`}>
      <div className="tool-source-card-top legacy-ai-tools-card-top">
        <div className="tool-source-card-main legacy-ai-tools-card-main">
          <div className="legacy-ai-tools-card-head">
            <span className="legacy-ai-tools-card-name ai-tools-card-name">{name}</span>
            {badges}
          </div>
          {note}
          <div className="tool-source-card-metadata legacy-ai-tools-card-meta ai-tools-card-meta">
            {meta.map((item, index) => (
              <Fragment key={index}>
                {index ? <span>·</span> : null}
                {item}
              </Fragment>
            ))}
          </div>
          {extra}
        </div>
        <div className="tool-source-card-actions legacy-ai-tools-card-actions">
          <div ref={menu.containerRef} className="tool-source-card-management-actions">
            {primaryAction}
            <RowActionsMenu label={menu.label} pending={menu.pending} actions={menu.actions} />
          </div>
          {/* Availability is its own column, never crowded with edit/delete/expand actions. */}
          <div className="tool-source-card-availability legacy-ai-tools-avail ai-tools-avail">
            <span className="legacy-ai-tools-avail-label ai-tools-avail-label">{availability.label}</span>
            {availability.control}
          </div>
          <button
            className={`tool-source-card-expand legacy-ai-icon-btn legacy-ai-tools-expand ai-tools-expand${expand.expanded ? " is-expanded" : ""}`}
            type="button"
            aria-label={expand.expanded ? expand.collapseLabel : expand.expandLabel}
            aria-expanded={expand.expanded}
            aria-controls={expand.controlsId}
            onClick={expand.onToggle}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      {detail ? (
        <div id={expand.controlsId} className="legacy-ai-tools-ops ai-tools-ops">
          {detail}
        </div>
      ) : null}
    </div>
  );
}
