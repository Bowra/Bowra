"use client";

import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Ellipsis as LucideEllipsis, MessageSquarePlus as LucideMessageSquarePlus } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { Chat, Edit, FileDown, Folder, Maximize, MoreH, Pin, RefreshCw } from "@/components/icons";
import { FileShareAction } from "@/components/share/file-share-action";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { IconButton } from "@/components/ui/icon-button";
import { MenuFloating, MenuItemReason, useMenu, useMenuItem } from "@/components/ui/menu";
import { appPath } from "@/lib/base-path";
import type {
  ArtifactResultRole,
  ResultCapability,
} from "@/lib/results-workspace-model";
import type { ResultsViewerMode } from "@/lib/results-workspace-route";
import { useResultPinActions } from "@/lib/use-result-pin-actions";
import type { HtmlPreviewMode } from "./html-preview-mode";

export type ResultReturnAction = {
  label: string;
  ariaLabel?: string;
  onSelect: () => void;
};

export type CompactResultToolbar = {
  title: ReactNode;
  returnActions: readonly ResultReturnAction[];
};

type CompactResultActions = {
  modes: readonly ResultsViewerMode[];
  returns: readonly ResultReturnAction[];
  html?: {
    mode?: HtmlPreviewMode;
    paused?: boolean;
    onPause: () => void;
    onModeChange: (mode: HtmlPreviewMode) => void;
    onReload: () => void;
    fitWidth?: boolean;
    onToggleFitWidth?: () => void;
  } | null;
};

export function ResultObjectActions({
  artifactId,
  capabilities,
  role,
  mode,
  downloadHref,
  downloadLabel,
  shareFilename,
  feedbackRecorded = false,
  compact,
  onReference,
  referenceLabel,
  onDownload,
  onModeChange,
  onOpenHistory,
  onFeedbackUnsupported,
  onEditPresentation,
  onComment,
  onOpenFullView,
  viewModesInMenu = false,
}: {
  artifactId: string;
  capabilities: ReadonlySet<ResultCapability>;
  role: ArtifactResultRole;
  mode: ResultsViewerMode;
  downloadHref: string;
  downloadLabel?: string;
  shareFilename?: string;
  feedbackRecorded?: boolean;
  compact?: CompactResultActions;
  onReference?: () => void;
  /** 「批注」: mark places on the pages for the AI (office-comments design §11.1). */
  onComment?: (trigger?: HTMLElement) => void;
  /** Replaces 「在对话中引用」 where it would be ambiguous, such as a deck's whole file. */
  referenceLabel?: string;
  onDownload?: () => void;
  onModeChange?: (mode: ResultsViewerMode) => void;
  onOpenHistory?: (trigger?: HTMLElement) => void;
  onFeedbackUnsupported?: () => void;
  /** Open the deck editor (pptx-inline-edit design §7.1); on phones an icon button beside More actions. */
  onEditPresentation?: (trigger?: HTMLElement) => void;
  /** 「全屏查看」 on wide toolbars: the first ⋯ item (results toolbar design D1); phones keep their own icon. */
  onOpenFullView?: (trigger: HTMLElement) => void;
  /** Wide toolbars where no Preview / Raw / Details tabs show (desktop full view): ⋯ offers Raw and Details instead. */
  viewModesInMenu?: boolean;
}) {
  const t = useTranslations("artifact_viewer");
  const shareT = useTranslations("share");
  const resultsT = useTranslations("results_workspace");
  const canReference = capabilities.has("reference_in_chat") && Boolean(onReference);
  const canDownload = capabilities.has("download");
  const downloadIsPrimary = !compact && (
    role === "deliverable" || role === "unsupported" || !canReference
  );
  const downloadInMenu = !downloadIsPrimary && canDownload;
  const canManage = capabilities.has("manage_in_files");
  const canViewRaw = capabilities.has("view_raw") && Boolean(onModeChange);
  const canViewDetails = capabilities.has("view_details") && Boolean(onModeChange);
  const canViewHistory = capabilities.has("view_history") && Boolean(onOpenHistory);
  const canSendFeedback = capabilities.has("feedback_unsupported") && Boolean(onFeedbackUnsupported);
  // Decks and Word files (docx inline edit design §8.4).
  const canEditPresentation = (capabilities.has("edit_presentation") || capabilities.has("edit_document")) && Boolean(onEditPresentation);
  const canComment = capabilities.has("comment_in_chat") && Boolean(onComment);
  const canPin = capabilities.has("pin_result");
  const pinActions = useResultPinActions("results", { enabled: canPin });
  // Beside the Preview / Raw / Details tabs, ⋯ does not repeat them (one control per job); phones list them as modes.
  const showRawAction = !compact && viewModesInMenu && canViewRaw && mode !== "raw";
  const showDetailsAction = !compact && viewModesInMenu && canViewDetails && mode !== "details";
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useMenu({
    open: menuOpen,
    onOpenChange: setMenuOpen,
    placement: "bottom-end",
    offset: 5,
    presentation: compact ? "sheet" : undefined,
    sheetTitle: compact ? t("more_actions") : undefined,
  });

  const shareTrigger = useRef<HTMLElement | null>(null);
  const getCompactTrigger = () => {
    const trigger = menu.refs.domReference.current;
    return compact && trigger instanceof HTMLElement ? trigger : undefined;
  };
  const modes = compact?.modes.filter((value) => (
    value === "raw" ? canViewRaw : value === "details" ? canViewDetails : Boolean(onModeChange)
  )) ?? [];
  const html = compact?.html;
  const returns = compact?.returns ?? [];
  const menuLabel = t("more_actions");
  const download = downloadLabel ?? t("download");
  // Edit, reference and a primary download sit side by side on wide toolbars; only the last one shown is emphasized
  // (accent text), so each toolbar has one emphasis and the others are ordinary secondary buttons.
  const showEdit = canEditPresentation && !compact;
  // At most three labelled actions (results toolbar design D2): beside Edit or Comment, the whole-file reference moves
  // into ⋯, since each page keeps its own 「引用这一页」.
  const referenceInMenu = canReference && !compact && (canEditPresentation || canComment);
  const showReference = canReference && !compact && !referenceInMenu;
  const showFullView = !compact && Boolean(onOpenFullView);
  const showDownload = downloadIsPrimary && canDownload;
  const emphasized = showDownload ? "download" : showReference ? "reference" : showEdit ? "edit" : null;
  const variantFor = (key: "edit" | "reference" | "download") => (emphasized === key ? "accent" : "secondary");

  const renderActions = (openShare?: () => void) => {
    const hasFileActions = downloadInMenu || canManage || canPin || canViewHistory || canSendFeedback || Boolean(openShare);
    const hasMenuActions = hasFileActions || modes.length > 0 || returns.length > 0 || html || showRawAction || showDetailsAction
      || showFullView || referenceInMenu;
    return (
      <>
        {canEditPresentation && compact ? (
          <IconButton className="result-object-actions-trigger" label={t("edit_presentation")} icon={<Edit />}
            onClick={(event) => onEditPresentation?.(event.currentTarget)} />
        ) : null}
        {showEdit ? (
          <Button variant={variantFor("edit")} icon={Edit} data-fit-key="edit" title={t("edit_presentation")}
            onClick={(event) => onEditPresentation?.(event.currentTarget)}>
            <span className="result-action-label">{t("edit_presentation")}</span>
          </Button>
        ) : null}
        {canComment && compact ? (
          <IconButton className="result-object-actions-trigger" label={t("comment")} icon={<LucideGlyph icon={LucideMessageSquarePlus} size={16} />}
            onClick={(event) => onComment?.(event.currentTarget)} />
        ) : null}
        {canComment && !compact ? (
          <Button variant="secondary" icon={LucideMessageSquarePlus} data-fit-key="comment" title={t("comment_title")}
            onClick={(event) => onComment?.(event.currentTarget)}>
            <span className="result-action-label">{t("comment")}</span>
          </Button>
        ) : null}
        {showReference ? (
          <Button variant={variantFor("reference")} icon={Chat} data-fit-key="reference"
            title={referenceLabel ?? t("reference_in_chat")} onClick={onReference}>
            <span className="result-action-label">{referenceLabel ?? t("reference_in_chat")}</span>
          </Button>
        ) : null}
        {showDownload ? (
          // A download opens in a new tab, as before (the server answers with an attachment).
          <ButtonLink variant={variantFor("download")} icon={FileDown} href={downloadHref} external onClick={onDownload}>
            {download}
          </ButtonLink>
        ) : null}
        {!compact && shareFilename ? <FileShareAction artifactId={artifactId} filename={shareFilename} /> : null}
        {hasMenuActions || (compact && canReference) ? (
          <div className="result-object-actions-menu">
            {compact ? (
              <IconButton
                ref={menu.refs.setReference}
                className="result-object-actions-trigger"
                label={menuLabel}
                icon={<MoreH />}
                expanded={menuOpen}
                {...menu.getReferenceProps()}
              />
            ) : (
              // Icon only on wide toolbars; the label shows below 640 and leaves first when the header fits its width.
              <Button
                ref={menu.refs.setReference}
                className="result-object-actions-trigger"
                icon={LucideEllipsis}
                aria-label={menuLabel}
                title={menuLabel}
                data-fit-key="more"
                {...menu.getReferenceProps()}
              >
                <span className="result-action-label">{menuLabel}</span>
              </Button>
            )}
            <MenuFloating menu={menu}>
              <div
                ref={menu.refs.setFloating}
                {...menu.getFloatingProps({
                  className: compact ? "result-object-actions-pop result-object-actions-pop--compact" : "result-object-actions-pop",
                  "aria-label": menuLabel,
                })}
              >
                {showFullView ? (
                  <ResultMenuButton onSelect={() => {
                    const trigger = menu.refs.domReference.current;
                    if (trigger instanceof HTMLElement) onOpenFullView?.(trigger);
                  }}>
                    <Maximize size={13} aria-hidden="true" />
                    {t("open_full")}
                  </ResultMenuButton>
                ) : null}
                {showFullView && (hasFileActions || referenceInMenu || showRawAction || showDetailsAction)
                  ? <div role="separator" className="ui-row-menu-sep" /> : null}
                {returns.map((action) => (
                  <ResultMenuButton key={action.label} ariaLabel={action.ariaLabel} onSelect={action.onSelect}>
                    {action.label}
                  </ResultMenuButton>
                ))}
                {returns.length && (hasFileActions || canReference || modes.length || html)
                  ? <div role="separator" className="ui-row-menu-sep" /> : null}
                {(compact || referenceInMenu) && canReference && onReference ? (
                  <ResultMenuButton onSelect={onReference}>
                    <Chat size={13} aria-hidden="true" />
                    {referenceLabel ?? t("reference_in_chat")}
                  </ResultMenuButton>
                ) : null}
                {downloadInMenu ? (
                  <ResultMenuLink href={downloadHref} onSelect={onDownload}>
                    <FileDown size={13} aria-hidden="true" />
                    {download}
                  </ResultMenuLink>
                ) : null}
                {openShare ? (
                  <ResultMenuButton onSelect={() => {
                    shareTrigger.current = getCompactTrigger() ?? null;
                    openShare();
                  }}>{shareT("header_eyebrow")}</ResultMenuButton>
                ) : null}
                {canManage ? (
                  <ResultMenuLink href={appPath(`/files/?focus=${encodeURIComponent(artifactId)}`)}>
                    <Folder size={13} aria-hidden="true" />
                    {t("manage_in_files")}
                  </ResultMenuLink>
                ) : null}
                {canPin ? (
                  <ResultMenuButton
                    disabled={pinActions.isBusy("file", artifactId)}
                    onSelect={() => void pinActions.toggle("file", artifactId)}
                  >
                    <Pin size={13} aria-hidden="true" fill={pinActions.isPinned("file", artifactId) ? "currentColor" : "none"} />
                    {pinActions.label("file", artifactId)}
                  </ResultMenuButton>
                ) : null}
                {showRawAction ? (
                  <ResultMenuButton onSelect={() => onModeChange?.("raw")}>{t("view_raw")}</ResultMenuButton>
                ) : null}
                {showDetailsAction ? (
                  <ResultMenuButton onSelect={() => onModeChange?.("details")}>{t("view_details")}</ResultMenuButton>
                ) : null}
                {canViewHistory && onOpenHistory ? (
                  <ResultMenuButton onSelect={() => onOpenHistory(getCompactTrigger())}>{t("version_history")}</ResultMenuButton>
                ) : null}
                {canSendFeedback && onFeedbackUnsupported ? (
                  <ResultMenuButton
                    disabled={feedbackRecorded}
                    reason={feedbackRecorded ? t("feedback_recorded_reason") : undefined}
                    onSelect={onFeedbackUnsupported}
                  >
                    {t("feedback_unsupported")}
                  </ResultMenuButton>
                ) : null}
                {modes.length > 0 && (hasFileActions || canReference)
                  ? <div role="separator" className="ui-row-menu-sep" /> : null}
                {modes.map((value) => (
                  <ResultMenuButton key={value} checked={mode === value} onSelect={() => {
                    if (value !== mode) onModeChange?.(value);
                  }}>
                    {resultsT(`mode_${value}`)}
                  </ResultMenuButton>
                ))}
                {html ? (
                  <>
                    {hasFileActions || canReference || modes.length > 0
                      ? <div role="separator" className="ui-row-menu-sep" /> : null}
                    {html.mode ? (
                      <>
                        <ResultMenuButton checked={html.mode === "interactive"} onSelect={() => {
                          if (html.mode !== "interactive") html.onModeChange("interactive");
                        }}>{t("html_interactive")}</ResultMenuButton>
                        <ResultMenuButton checked={html.mode === "static"} onSelect={() => {
                          if (html.mode !== "static") html.onModeChange("static");
                        }}>{t("html_reading")}</ResultMenuButton>
                      </>
                    ) : null}
                    {html.mode === "interactive" ? (
                      <ResultMenuButton onSelect={html.onPause}>{t(html.paused ? "html_restart" : "html_stop")}</ResultMenuButton>
                    ) : null}
                    <ResultMenuButton onSelect={html.onReload}>
                      <RefreshCw size={13} aria-hidden="true" />
                      {t("safe_html_reload")}
                    </ResultMenuButton>
                    {html.onToggleFitWidth ? (
                      <ResultMenuButton checkbox checked={Boolean(html.fitWidth)} onSelect={html.onToggleFitWidth}>
                        {t("html_fit_width")}
                      </ResultMenuButton>
                    ) : null}
                  </>
                ) : null}
              </div>
            </MenuFloating>
          </div>
        ) : null}
      </>
    );
  };

  return compact && shareFilename
    ? <FileShareAction artifactId={artifactId} filename={shareFilename} renderTrigger={renderActions} returnFocusRef={shareTrigger} />
    : renderActions();
}

function ResultMenuLink({
  href,
  onSelect,
  children,
}: {
  href: string;
  onSelect?: () => void;
  children: ReactNode;
}) {
  const itemProps = useMenuItem({ onSelect: onSelect ? () => onSelect() : undefined });
  return (
    <a href={href} target="_blank" rel="noreferrer" {...itemProps}>
      {children}
    </a>
  );
}

function ResultMenuButton({
  disabled = false,
  reason,
  ariaLabel,
  checked,
  checkbox = false,
  onSelect,
  children,
}: {
  disabled?: boolean;
  /** Disabled reason: always on line two, read via aria-describedby. */
  reason?: string;
  ariaLabel?: string;
  checked?: boolean;
  /** An on/off item (menuitemcheckbox) rather than one of a set of choices (menuitemradio). */
  checkbox?: boolean;
  onSelect: (event: MouseEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  const itemProps = useMenuItem({
    onSelect, disabled, role: checked === undefined ? undefined : checkbox ? "menuitemcheckbox" : "menuitemradio", checked,
    label: typeof children === "string" ? children : undefined,
  });
  // Disabled items omit native disabled, remaining keyboard-highlightable so their reasons can be read.
  const reasonId = useId();
  return (
    <>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-describedby={reason ? reasonId : undefined}
        {...itemProps}
      >
        {children}
      </button>
      {reason ? <MenuItemReason id={reasonId}>{reason}</MenuItemReason> : null}
    </>
  );
}
