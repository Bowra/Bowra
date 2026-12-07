"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import clsx from "clsx";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { LucideGlyph } from "@/components/icon-refresh";
import { FoldHorizontal as LucideFoldHorizontal } from "lucide-react";
import { ChevronLeft, Chat, FileDown, Maximize, RefreshCw, X } from "@/components/icons";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { copyTextWithFallback } from "@/lib/clipboard";
import { toast } from "@/lib/use-toast";
import { DialogShell } from "@/components/ui/dialog";
import {
  deriveArtifactViewerProfile,
  viewerModesForProfile,
  type ArtifactViewerProfile,
} from "@/lib/artifact-viewer-profile";
import { appPath } from "@/lib/base-path";
import { codeLanguageForFile } from "@/lib/code-highlight";
import { formatByteSize } from "@/lib/format";
import { fileExtensionLabel } from "@/lib/file-type-icon";
import { itemsOnOneLine, noOverflow, writeFitTokens, type FitStep } from "@/lib/toolbar-fit";
import { DocumentEditor, type DocumentEditorHandle } from "./document-edit/document-editor";
import { useToastClearance } from "@/lib/toast-clearance";
import { useToolbarFit } from "@/lib/use-toolbar-fit";
import type { AttachmentRef } from "@/lib/types";
import type { ResultsWorkspaceErrorClass } from "@/lib/results-workspace-errors";
import type { ResultsViewerMode } from "@/lib/results-workspace-route";
import type {
  ArtifactResultRole,
  ResultCapability,
} from "@/lib/results-workspace-model";

import {
  ArtifactImagePreview,
  ArtifactRowsPreview,
  ArtifactTextPreview,
  readablePreviewText,
  ArtifactWorkbookPreview,
  DEFAULT_IMAGE_VIEW_STATE,
  DEFAULT_TEXT_VIEW_STATE,
  type ImageViewState,
  type PreviewLike,
  type TextViewState,
} from "./artifact-content-previews";
import {
  ArtifactDocumentPreview,
  type DocumentPreviewCache,
} from "./artifact-document-preview";
import {
  isSafeHtmlMime,
  SafeHtmlFrame,
  type SafeHtmlErrorCode,
  useSafeHtmlDocument,
} from "./safe-html-preview";
import {
  isVideoPreviewMime,
  VideoArtifactPreview,
  type VideoPlaybackState,
} from "./video-artifact-preview";
import {
  HtmlFitWidthStage,
  HtmlPreviewModeControl,
  useHtmlFitWidth,
  useHtmlPreviewMode,
  type HtmlPreviewMode,
} from "./html-preview-mode";
import { InPlaceFullView } from "./in-place-full-view";
import type { HtmlPreviewIssue, InteractiveHtmlDocument } from "@/lib/html-preview-contract";
import { ResultObjectActions, type CompactResultToolbar } from "./result-object-actions";
import {
  clearPresentationHandoff,
  markPresentationEditing,
  readPresentationHandoff,
  stashPresentationHandoff,
} from "./presentation-edit/handoff";
import {
  PresentationEditor,
  type PresentationEditorExit,
  type PresentationEditorHandle,
} from "./presentation-edit/presentation-editor";
import { CommentView, type CommentFileRef, type CommentViewExit } from "./comments/comment-view";
import { isDeckBatch, subscribeCommentView, takeCommentViewRequest, type CommentBatch, type CommentViewRequest } from "@/lib/office-comments";

/** What the Results viewer gives a deck preview so it can be edited in place (pptx-inline-edit design §7). */
export interface PresentationEditHost {
  sessionId: string;
  /** A Turn of this conversation is running and may save a newer version. */
  agentRunning?: boolean;
  /** A save or a move to another version: show `artifactId` next (the viewer reloads its list first), then run `then`. */
  onOpenVersion: (artifactId: string, then?: () => void) => void;
  /** A save produced this version (the editor is still open): list it before the person leaves. */
  onSaved?: (artifactId: string) => void;
  /** Add a reference to one deck element to the Composer (design §6.9). */
  /** `quiet` when the control that asked confirms on its own (「已引用」), so no toast covers the header. */
  onReferenceElement?: (reference: import("@/lib/types").AttachmentRef, options?: { quiet?: boolean; stay?: boolean }) => void;
  /**
   * 「引用这一页」: add a page of `file` to its page set in the Composer, or remove it (design §13.6).
   * `stay` when the full view or the editor asked: they stay open instead of showing the Composer.
   */
  onToggleSlide?: (file: import("@/lib/types").AttachmentRef, page: number, options?: { stay?: boolean }) => import("@/lib/presentation-selection").SlideToggleOutcome;
  /** The pages of each deck file the Composer references, by file ID. */
  referencedSlides?: Readonly<Record<string, ReadonlyArray<number>>>;
  /** Comments for the AI (office-comments design §11): each file's batch in the Composer, and how to change it. */
  comments?: {
    referenced: Readonly<Record<string, import("@/lib/office-comments").PresentationComments | import("@/lib/office-comments").DocumentComments>>;
    /** Replace the file's batch in the Composer; null removes it. `replaces` is another version whose chip goes in the same step. */
    onChange: (
      file: import("@/lib/types").AttachmentRef,
      batch: import("@/lib/office-comments").PresentationComments | import("@/lib/office-comments").DocumentComments | null,
      replaces?: import("@/lib/types").AttachmentRef,
    ) => void;
    /** 「交给 AI 修改」: the Composer comes forward, starting with a line when it is empty. */
    onHandOff: () => void;
  };
}

interface FileReaderToolbar {
  actions: RowAction[];
  source: React.ReactNode;
  primary: React.ReactNode;
  backLabel: string;
}

export function ArtifactPreview({
  fileId,
  filename,
  resultsLayout = false,
  mime,
  sizeLabel,
  preview,
  profile: profileProp,
  mode = "preview",
  loading = false,
  error = null,
  downloadHref,
  contentHref,
  sizeBytes,
  trust,
  showHeaderTitle = true,
  compactToolbar,
  headerHost,
  fileReader,
  allowFileShare = false,
  onReference,
  onDownload,
  capabilities,
  resultRole,
  downloadLabel,
  feedbackRecorded = false,
  onViewerModeChange,
  onOpenHistory,
  onFeedbackUnsupported,
  onRetry,
  onContentVersionChanged,
  onOpenFailed,
  onClose,
  presentationEdit,
  onEditingChange,
}: {
  fileId: string;
  filename: string;
  resultsLayout?: boolean;
  mime?: string | null;
  sizeLabel?: string | null;
  preview: PreviewLike | null;
  profile?: ArtifactViewerProfile;
  mode?: ResultsViewerMode;
  loading?: boolean;
  error?: string | null;
  downloadHref?: string | null;
  contentHref?: string | null;
  sizeBytes?: number | null;
  trust?: string | null;
  showHeaderTitle?: boolean;
  compactToolbar?: CompactResultToolbar;
  /** Results pane redesign §6: render the title and actions here (the Results header row), except in the full view. */
  headerHost?: HTMLElement | null;
  fileReader?: FileReaderToolbar;
  allowFileShare?: boolean;
  onReference?: () => void;
  onDownload?: () => void;
  capabilities?: ReadonlySet<ResultCapability>;
  resultRole?: ArtifactResultRole;
  downloadLabel?: string;
  feedbackRecorded?: boolean;
  onViewerModeChange?: (mode: ResultsViewerMode) => void;
  onOpenHistory?: (trigger?: HTMLElement) => void;
  onFeedbackUnsupported?: () => void;
  onRetry?: () => void;
  onContentVersionChanged?: () => void;
  onOpenFailed?: (errorClass: ResultsWorkspaceErrorClass) => void;
  onClose?: () => void;
  presentationEdit?: PresentationEditHost;
  /** Whether a deck or Word editor is open, so the host keeps this viewer mounted meanwhile. */
  onEditingChange?: (editing: boolean) => void;
}) {
  const t = useTranslations("artifact_viewer");
  const href = downloadHref ?? appPath(`/api/v1/files/${encodeURIComponent(fileId)}`);
  const rendererHref = contentHref ?? href;
  const profile = profileProp ?? deriveArtifactViewerProfile(mime, filename);
  // A viewer opened right after a deck edit takes the editor's render and full view (handoff.ts).
  const [handoff] = useState(() => readPresentationHandoff(fileId));
  const [expanded, setExpanded] = useState(Boolean(handoff?.expanded));
  const [editing, setEditing] = useState(Boolean(handoff?.edit));
  // Where editing started, so leaving it returns there (design §13.1).
  const editOriginRef = useRef<"panel" | "full">(handoff?.origin ?? (handoff?.expanded ? "full" : "panel"));
  const [editStartPage, setEditStartPage] = useState<number | undefined>(handoff?.edit ? undefined : handoff?.page);
  const editorRef = useRef<PresentationEditorHandle>(null);
  const documentEditorRef = useRef<DocumentEditorHandle>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [imageView, setImageView] = useState<ImageViewState>(DEFAULT_IMAGE_VIEW_STATE);
  const [textView, setTextView] = useState<TextViewState>(DEFAULT_TEXT_VIEW_STATE);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const documentPreviewCacheRef = useRef<DocumentPreviewCache>({
    ...(handoff?.pdfData ? { pdfData: handoff.pdfData } : {}),
    ...(handoff?.page ? { focusPage: handoff.page } : {}),
  });
  const mountedFileRef = useRef(fileId);
  const videoPlaybackRef = useRef<VideoPlaybackState>({
    currentTime: 0,
    volume: 1,
    muted: false,
    playbackRate: 1,
    started: false,
  });
  const safeHtmlActive = mode === "preview" && isSafeHtmlMime(mime) && !loading && !error;
  const pptxPreview = mode === "preview" && profile === "pptx";
  // Word files show their rendered pages (docx inline edit design §5.1).
  const docxPages = mode === "preview" && profile === "docx";
  // Word pages open in the same in-place full view as slides, where the Word editor also shows.
  const inPlaceFullView = safeHtmlActive || pptxPreview || docxPages;
  const videoActive = mode === "preview" && isVideoPreviewMime(mime) && !loading && !error;
  const inlineHref = withInlineDisposition(href);
  const htmlMode = useHtmlPreviewMode(fileId);
  const htmlFit = useHtmlFitWidth();
  const safeHtml = useSafeHtmlDocument({
    presentation: htmlMode.mode,
    enabled: safeHtmlActive && !htmlMode.paused,
    href: rendererHref,
    declaredSize: sizeBytes,
    reloadToken,
    onVersionChanged: onContentVersionChanged,
  });

  useEffect(() => {
    if (!safeHtmlActive || !safeHtml.error) return;
    const errorClass: ResultsWorkspaceErrorClass = safeHtml.error === "too_large"
      ? "too_large"
      : safeHtml.error === "unsupported"
        ? "unsupported"
        : safeHtml.error === "unavailable"
          ? "unavailable"
          : "unknown";
    onOpenFailed?.(errorClass);
  }, [onOpenFailed, safeHtml.error, safeHtmlActive]);

  useEffect(() => {
    clearPresentationHandoff(fileId);
    if (mountedFileRef.current === fileId) return;
    mountedFileRef.current = fileId;
    setEditing(false);
    setImageView(DEFAULT_IMAGE_VIEW_STATE);
    setTextView(DEFAULT_TEXT_VIEW_STATE);
    documentPreviewCacheRef.current = {};
    videoPlaybackRef.current = {
      currentTime: 0,
      volume: 1,
      muted: false,
      playbackRate: 1,
      started: false,
    };
    setExpanded(false);
  }, [fileId]);

  // Every file shows its type label ("PPTX", "XLSX"), not its MIME type, which crowds the header's actions
  // (critique 2026-11-25; narrow desktop layout design §5). Details keeps the MIME type.
  const meta = [
    fileExtensionLabel(filename) || (profile === "pptx" ? "PPTX" : null),
    sizeLabel,
    safeHtmlActive
      ? t(htmlMode.mode === "interactive" ? "html_interactive" : "capability_safe_html")
      : videoActive
        ? t("capability_video")
        : t(`capability_${profile}`),
  ].filter(Boolean).join(" · ");
  const safeHtmlBody = safeHtmlActive
    ? {
        ...safeHtml,
        htmlMode: htmlMode.available ? htmlMode.mode : undefined,
        paused: htmlMode.paused,
        onPause: htmlMode.togglePaused,
        onModeChange: htmlMode.select,
        onEscape: () => setExpanded(false),
        fitWidth: htmlFit.on,
        onToggleFitWidth: htmlFit.toggle,
        trust,
        onReload: onContentVersionChanged ?? (() => setReloadToken((value) => value + 1)),
      }
    : null;
  const [findOpen, setFindOpen] = useState(false);
  const codeLanguage = codeLanguageForFile(filename, mime);
  const plainText = profile === "text" && !codeLanguage && mode !== "raw" && /(?:\.txt$|^[^.]+$)/i.test(filename);
  const bodyProps = {
    reader: fileReader ? { findOpen, plainText } : undefined,
    profile,
    codeLanguage,
    mode,
    preview,
    loading,
    error,
    onRetry,
    recoveryActions: onViewerModeChange ? (
      <ArtifactRecoveryActions mode={mode} profile={profile} capabilities={capabilities}
        downloadHref={href} onDownload={onDownload} onModeChange={onViewerModeChange} />
    ) : null,
    href: pptxPreview ? `${href.split(/[?#]/, 1)[0]}/representations/pptx-pdf` : rendererHref,
    pagesHref: docxPages ? `${href.split(/[?#]/, 1)[0]}/representations/docx-pdf` : undefined,
    inlineHref,
    alt: filename,
    resultsLayout,
    sizeBytes,
    safeHtml: safeHtmlBody,
    compactHtml: Boolean(compactToolbar),
    video: videoActive
      ? {
          src: inlineHref,
          mime: mime ?? "video/mp4",
          onError: onOpenFailed,
          resumeState: videoPlaybackRef.current,
          onPlaybackStateChange: (state: VideoPlaybackState) => {
            videoPlaybackRef.current = state;
          },
        }
      : null,
    imageView,
    onImageViewChange: setImageView,
    textView,
    onTextViewChange: setTextView,
    onOpenFailed,
    documentPreviewCacheRef,
  };

  const leaveFullViewThen = <Args extends unknown[]>(action: (...args: Args) => void) => (...args: Args) => {
    if (expanded) setExpanded(false);
    action(...args);
  };
  const compactActions = compactToolbar && {
    modes: viewerModesForProfile(profile),
    returns: compactToolbar.returnActions.map((action) => ({
      ...action,
      onSelect: leaveFullViewThen(action.onSelect),
    })),
    html: safeHtmlBody && {
      mode: safeHtmlBody.htmlMode,
      paused: safeHtmlBody.paused,
      onPause: safeHtmlBody.onPause,
      onModeChange: safeHtmlBody.onModeChange,
      onReload: safeHtmlBody.onReload,
      fitWidth: safeHtmlBody.fitWidth,
      onToggleFitWidth: safeHtmlBody.onToggleFitWidth,
    },
  };
  // The host stays the one editing started with: a list refresh can drop it (or the capability) for a moment.
  const editHostRef = useRef(presentationEdit);
  if (presentationEdit) editHostRef.current = presentationEdit;
  const editHost = presentationEdit ?? editHostRef.current;
  const canEditPresentation = pptxPreview && !loading && !error
    && Boolean(presentationEdit) && Boolean(capabilities?.has("edit_presentation"));
  // The capability only decides whether Edit is offered; once open, the editor stays until it is left
  // (the server checks every save again).
  const editingPresentation = pptxPreview && Boolean(editHost) && editing && expanded;
  // Word files: the same host, the edit_document capability (docx inline edit design §7.1, §8.4).
  const canEditDocument = docxPages && !loading && !error && Boolean(presentationEdit) && Boolean(capabilities?.has("edit_document"));
  const editingDocument = docxPages && Boolean(editHost) && editing && expanded;
  // 「批注」 (office-comments design §11.1): decks now; Word files come with their anchors (batch 3). `review` shows
  // comments without editing them: a sent batch, or the result card's comments on the version the AI saved.
  const [commenting, setCommenting] = useState(false);
  const [commentReview, setCommentReview] = useState<Extract<CommentViewRequest, { mode: "review" }> | null>(null);
  const commentKind = pptxPreview ? "deck" as const : docxPages ? "document" as const : null;
  const canComment = Boolean(commentKind) && !loading && !error && Boolean(presentationEdit?.comments) && Boolean(capabilities?.has("comment_in_chat"));
  const commentingPresentation = Boolean(commentKind) && Boolean(editHost?.comments) && (commenting || Boolean(commentReview)) && expanded;
  const editorOpen = editingPresentation || editingDocument || commentingPresentation;
  const editingChangeRef = useRef(onEditingChange);
  editingChangeRef.current = onEditingChange;
  useEffect(() => { editingChangeRef.current?.(editorOpen); }, [editorOpen]);
  useEffect(() => () => editingChangeRef.current?.(false), []);
  const startEditing = (trigger?: HTMLElement) => {
    if (!expanded && trigger) returnFocusRef.current = trigger;
    editOriginRef.current = expanded ? "full" : "panel";
    setEditStartPage(documentPreviewCacheRef.current.visiblePage);
    setExpanded(true);
    setEditing(true);
  };
  const startCommenting = (trigger?: HTMLElement) => {
    if (!expanded && trigger) returnFocusRef.current = trigger;
    editOriginRef.current = expanded ? "full" : "panel";
    setEditStartPage(documentPreviewCacheRef.current.visiblePage);
    setExpanded(true);
    setCommenting(true);
  };
  const finishCommenting = (exit: CommentViewExit) => {
    // Leaving returns to where commenting started, on the same page; the hand-off also closes the full view.
    const toPanel = exit.close || editOriginRef.current === "panel";
    setCommenting(false);
    setCommentReview(null);
    if (exit.artifactId === fileId) {
      documentPreviewCacheRef.current.focusPage = exit.page;
      if (toPanel) setExpanded(false);
      return;
    }
    // The comments moved to a newer version: Results shows that one now, on the same page.
    stashPresentationHandoff(exit.artifactId, { expanded: !toPanel, origin: editOriginRef.current, page: exit.page });
    setExpanded(false);
    editHost?.onOpenVersion(exit.artifactId);
  };
  // A sent chip, the result card or the Composer chip asked for the comment view on this version.
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const takeRequestRef = useRef<() => void>(() => undefined);
  takeRequestRef.current = () => {
    if (!commentKind || loading || error || !editHost?.comments) return;
    const request = takeCommentViewRequest(fileId);
    if (!request) return;
    if (request.mode === "write" && !canComment) return;
    editOriginRef.current = expandedRef.current ? "full" : "panel";
    setEditStartPage(request.page ?? documentPreviewCacheRef.current.visiblePage);
    setEditing(false);
    if (request.mode === "write") {
      setCommentReview(null);
      setCommenting(true);
    } else {
      setCommenting(false);
      setCommentReview(request);
    }
    setExpanded(true);
  };
  useEffect(() => {
    takeRequestRef.current();
    return subscribeCommentView(() => takeRequestRef.current());
  }, [fileId, commentKind, loading, error]);
  const finishEditing = (exit: PresentationEditorExit | null) => {
    if (!exit) {
      setEditing(false);
      return;
    }
    // Leaving returns to where editing started: the Results panel or the full view, on the same page.
    const toPanel = exit.close || editOriginRef.current === "panel";
    if (exit.artifactId === fileId) {
      if (exit.page) documentPreviewCacheRef.current.focusPage = exit.page;
      setEditing(false);
      if (toPanel) setExpanded(false);
      exit.then?.();
      return;
    }
    // The next file opens in a fresh viewer (Results keys viewers by file): hand it the render and the view.
    // Staying in edit mode until then keeps this file's full view from showing in between.
    stashPresentationHandoff(exit.artifactId, {
      pdfData: exit.pdfData,
      expanded: exit.edit ? true : !toPanel,
      edit: exit.edit,
      origin: editOriginRef.current,
      ...(exit.page ? { page: exit.page } : {}),
    });
    if (exit.close) {
      setEditing(false);
      setExpanded(false);
    }
    editHost?.onOpenVersion(exit.artifactId, exit.then);
  };
  // 「引用这一页」 under each page of a deck the person can reference in chat: a toggle whose pages
  // gather in one Composer chip (design §13.2, §13.6). The full view stays open, so several pages
  // can be picked there.
  const commentPagesHref = useCallback(
    (artifactId: string) => appPath(`/api/v1/files/${encodeURIComponent(artifactId)}/representations/${commentKind === "document" ? "docx-pdf" : "pptx-pdf"}`),
    [commentKind],
  );
  const deckFile: AttachmentRef = {
    fileId, filename, mime: mime ?? "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    size: sizeBytes ?? 0, referenceKind: "result",
  };
  const toggleSlide = editHost?.onToggleSlide && capabilities?.has("reference_in_chat") ? editHost.onToggleSlide : undefined;
  // Word pages too, while their pages are shown (docx inline edit design §7.4).
  const referencePage = (pptxPreview || docxPages) && toggleSlide && !editingPresentation && !editingDocument
    ? (page: number) => toggleSlide(deckFile, page, { stay: expanded })
    : undefined;
  const referencedPages = editHost?.referencedSlides?.[fileId];
  // An open editor or comment view keeps this viewer mounted while the Results list drops the version for a
  // moment (a newer version arrived): remounting would close it and drop what is being written.
  useEffect(() => {
    if (!editingPresentation && !editingDocument && !commentingPresentation) return;
    markPresentationEditing(fileId, true);
    return () => markPresentationEditing(fileId, false);
  }, [commentingPresentation, editingDocument, editingPresentation, fileId]);
  // The full view says how many pages of this file wait in the Composer (design §13.7).
  const headerMeta = expanded && referencedPages?.length ? `${meta} · ${t("pages_referenced", { count: referencedPages.length })}` : meta;
  const textActions: RowAction[] = [];
  if (fileReader && preview?.text != null && (["text", "json", "markdown"].includes(profile) || mode === "raw")) {
    if (profile !== "markdown" || mode === "raw") {
      textActions.push(
        {
          id: "find",
          label: t("text_find"),
          onSelect: () => {
            setFindOpen(value => !value);
            setTextView(current => ({ ...current, query: "" }));
          },
        },
        {
          id: "wrap",
          label: t(textView.wrap ? "text_unwrap" : "text_wrap"),
          onSelect: () => setTextView(current => ({ ...current, wrap: !current.wrap })),
        },
      );
    }
    const text = preview.text;
    textActions.push({
      id: "copy",
      label: t("text_copy"),
      onSelect: async () => {
        const content = readablePreviewText(text, profile, mode === "raw");
        if (await copyTextWithFallback(content, t("text_copy"))) {
          toast({ kind: "info", text: t("text_copied") });
        }
      },
    });
  }
  const sharedHeaderProps = {
    readerActions: fileReader && [
      ...textActions,
      { id: "download", label: t("download"), href, newTab: true, onSelect: onDownload },
      ...fileReader.actions.map(action => ({ ...action, onSelect: action.onSelect && leaveFullViewThen(action.onSelect) })),
    ],
    artifactId: fileId, filename, meta: headerMeta, href, onDownload, capabilities, resultRole, mode,
    downloadLabel, feedbackRecorded, onFeedbackUnsupported,
    compactActions,
    onEditPresentation: canEditPresentation || canEditDocument ? startEditing : undefined,
    onComment: canComment ? startCommenting : undefined,
    onReference: onReference && leaveFullViewThen(onReference),
    // Pages carry their own 「引用这一页」, so the header names the whole file (Word design §8.4, as on a deck).
    referenceLabel: pptxPreview || docxPages ? t("reference_whole_file") : undefined,
    onViewerModeChange: compactToolbar && onViewerModeChange ? leaveFullViewThen(onViewerModeChange) : onViewerModeChange,
    onOpenHistory: compactToolbar && onOpenHistory ? leaveFullViewThen(onOpenHistory) : onOpenHistory,
  };
  const readingLayoutClass = resultsLayout && !editingPresentation && !editingDocument && !commentingPresentation
    ? "artifact-viewer--results"
    : undefined;
  const closeFullView = () => {
    setExpanded(false);
    // The desktop Results header moves out of its portal in full view and remounts on return; full view opens from
    // its ⋯ menu there (results toolbar design D1), so focus returns to ⋯.
    if (resultsLayout && inPlaceFullView && headerHost && !compactToolbar) {
      requestAnimationFrame(() => headerHost.querySelector<HTMLButtonElement>('button[data-fit-key="more"]')
        ?.focus({ preventScroll: true }));
    }
  };
  return (
    <>
      <InPlaceFullView active={inPlaceFullView && expanded} label={filename} className={readingLayoutClass} closeOnEscape={!editingPresentation && !editingDocument && !commentingPresentation}
        onClose={() => {
          if (editingPresentation) editorRef.current?.requestExit(true);
          else if (editingDocument) documentEditorRef.current?.requestExit(true);
          else if (commentingPresentation) finishCommenting({ page: documentPreviewCacheRef.current.visiblePage ?? 1, artifactId: fileId, close: true });
          else closeFullView();
        }} returnFocusRef={returnFocusRef}>
        {commentingPresentation && commentKind && editHost?.comments ? (
          <CommentView
            key={commentReview ? `review:${commentReview.origin}` : "write"}
            sessionId={editHost.sessionId}
            kind={commentKind}
            file={{ artifactId: fileId, filename, mime: deckFile.mime, size: deckFile.size }}
            pdfHrefFor={commentPagesHref}
            initialPdfData={documentPreviewCacheRef.current.pdfData}
            initialPage={editStartPage}
            onExit={finishCommenting}
            fromFullView={editOriginRef.current === "full"}
            agentRunning={editHost.agentRunning}
            {...(commentReview
              ? { mode: "review" as const, review: commentReview }
              : {
                mode: "write" as const,
                batchFor: (artifactId: string) => {
                  const held = editHost.comments?.referenced[artifactId];
                  return held && isDeckBatch(held) === (commentKind === "deck") ? held : null;
                },
                onChange: (file: CommentFileRef, batch: CommentBatch | null, replaces?: CommentFileRef) => {
                  const ref = (item: CommentFileRef) => ({ fileId: item.artifactId, filename: item.filename, mime: item.mime, size: item.size, referenceKind: "result" as const });
                  editHost.comments?.onChange(ref(file), batch, replaces ? ref(replaces) : undefined);
                },
                onHandOff: () => editHost.comments?.onHandOff(),
              })}
          />
        ) : editingDocument && editHost ? (
          <DocumentEditor
            ref={documentEditorRef}
            sessionId={editHost.sessionId}
            artifactId={fileId}
            filename={filename}
            downloadHref={href}
            initialPdfData={documentPreviewCacheRef.current.pdfData}
            initialPage={editStartPage}
            agentRunning={editHost.agentRunning}
            onReference={onReference && capabilities?.has("reference_in_chat") ? onReference : undefined}
            onReferenceElement={editHost.onReferenceElement && capabilities?.has("reference_in_chat") ? editHost.onReferenceElement : undefined}
            onTogglePage={toggleSlide ? (file, page) => toggleSlide(file, page, { stay: true }) : undefined}
            referencedPages={referencedPages}
            fromFullView={editOriginRef.current === "full"}
            onSaved={editHost.onSaved}
            onExit={finishEditing}
          />
        ) : editingPresentation && editHost ? (
          <PresentationEditor
            ref={editorRef}
            sessionId={editHost.sessionId}
            artifactId={fileId}
            filename={filename}
            downloadHref={href}
            initialPdfData={documentPreviewCacheRef.current.pdfData}
            initialPage={editStartPage}
            agentRunning={editHost.agentRunning}
            onReference={onReference && capabilities?.has("reference_in_chat") ? onReference : undefined}
            onReferenceElement={editHost.onReferenceElement && capabilities?.has("reference_in_chat")
              ? editHost.onReferenceElement
              : undefined}
            onToggleSlide={toggleSlide ? (file, page) => toggleSlide(file, page, { stay: true }) : undefined}
            referencedSlides={editHost.referencedSlides}
            // The editor always shows in the full view; only editing started there has two ways out.
            fromFullView={editOriginRef.current === "full"}
            onSaved={editHost.onSaved}
            onExit={finishEditing}
          />
        ) : <>
        {portalHeader(
          <ArtifactPreviewHeader
            {...sharedHeaderProps}
            fileReader={expanded ? undefined : fileReader}
            compactText={profile === "text" || profile === "markdown" || profile === "json"}
            compactTitle={inPlaceFullView && expanded ? undefined : compactToolbar?.title}
            onExpand={(trigger) => {
              if (expanded) {
                closeFullView();
                return;
              }
              returnFocusRef.current = trigger;
              setExpanded(true);
            }}
            fullViewActive={inPlaceFullView && expanded}
            allowFileShare={allowFileShare && isSafeHtmlMime(mime)}
            onClose={inPlaceFullView && expanded ? undefined : onClose}
            showTitle={showHeaderTitle}
          />,
          // The full view keeps its own header.
          headerHost && !compactToolbar && !(inPlaceFullView && expanded) ? headerHost : null,
        )}
        {!expanded || inPlaceFullView ? <ArtifactPreviewBody {...bodyProps} onReferencePage={referencePage} referencedPages={referencedPages} expanded={inPlaceFullView && expanded} /> : null}
        </>}
      </InPlaceFullView>
      {expanded && !inPlaceFullView ? (
        <DialogShell
          presentation="center"
          onClose={() => setExpanded(false)}
          label={filename}
          closeOnBackdrop={false}
          returnFocusRef={returnFocusRef}
          backdropStyle={{ zIndex: 240 }}
          panelClassName="artifact-viewer-modal"
        >
          <div className={clsx("artifact-viewer-modal-panel", readingLayoutClass)} tabIndex={-1}>
            <ArtifactPreviewHeader
              {...sharedHeaderProps}
              onClose={() => setExpanded(false)}
              modalClose
            />
            <div className="artifact-viewer-modal-body">
              <ArtifactPreviewBody {...bodyProps} onReferencePage={referencePage} referencedPages={referencedPages} expanded />
            </div>
          </div>
          <button
            type="button"
            tabIndex={-1}
            className="artifact-viewer-modal-scrim"
            aria-label={t("close")}
            onClick={() => setExpanded(false)}
          />
        </DialogShell>
      ) : null}
    </>
  );
}

function portalHeader(header: React.ReactElement, host: HTMLElement | null): React.ReactNode {
  return host ? createPortal(header, host) : header;
}

/** Narrow desktop layout (design §5): action labels become icons in this order before the title gets too narrow. */
const FILE_HEADER_FIT_STEPS: readonly FitStep[] = ["more-icon", "full-icon", "reference-icon", "edit-icon"];
const FILE_HEADER_MIN_TITLE_PX = 120;

function fileHeaderInColumn(head: HTMLElement): boolean {
  return head.ownerDocument.defaultView?.getComputedStyle(head).flexDirection === "column";
}

function fileHeaderFits(head: HTMLElement): boolean {
  // In a column (the `stacked` token, or the ≤640 px layout) the title has its own row; the actions still keep one.
  const column = head.matches('[data-fit~="stacked"]') || fileHeaderInColumn(head);
  const title = head.querySelector(".artifact-viewer-title");
  const titleWide = column || !title || title.getBoundingClientRect().width >= FILE_HEADER_MIN_TITLE_PX;
  return titleWide
    && itemsOnOneLine(head.querySelector(".artifact-viewer-actions"))
    && itemsOnOneLine(head.querySelector(".artifact-object-actions"))
    && noOverflow(head);
}

/**
 * Stack title over actions only when even icon-only actions leave the title too narrow; then labels return where they
 * fit. The ≤640 px layout is already a column: there the labels give way in the same order until the actions fit.
 */
function fileHeaderStacked(head: HTMLElement): FitStep[] {
  writeFitTokens(head, []);
  if (fileHeaderInColumn(head)) return [];
  writeFitTokens(head, FILE_HEADER_FIT_STEPS);
  return fileHeaderFits(head) ? [] : ["stacked"];
}

function ArtifactPreviewHeader({
  artifactId,
  filename,
  meta,
  href,
  onExpand,
  onReference,
  onDownload,
  capabilities,
  resultRole,
  mode = "preview",
  downloadLabel,
  allowFileShare,
  feedbackRecorded,
  onViewerModeChange,
  onOpenHistory,
  onFeedbackUnsupported,
  onClose,
  showTitle = true,
  modalClose = false,
  fullViewActive = false,
  compactTitle,
  compactActions,
  readerActions,
  fileReader,
  compactText,
  onEditPresentation,
  onComment,
  referenceLabel,
}: {
  artifactId: string;
  filename: string;
  meta: string;
  href: string;
  onExpand?: (trigger: HTMLElement) => void;
  onReference?: () => void;
  /** The reference action's label where 「在对话中引用」 would be ambiguous (a deck's whole file). */
  referenceLabel?: string;
  onDownload?: () => void;
  capabilities?: ReadonlySet<ResultCapability>;
  resultRole?: ArtifactResultRole;
  mode?: ResultsViewerMode;
  downloadLabel?: string;
  allowFileShare?: boolean;
  feedbackRecorded?: boolean;
  onViewerModeChange?: (mode: ResultsViewerMode) => void;
  onOpenHistory?: (trigger?: HTMLElement) => void;
  onFeedbackUnsupported?: () => void;
  onClose?: () => void;
  showTitle?: boolean;
  modalClose?: boolean;
  fullViewActive?: boolean;
  compactTitle?: React.ReactNode;
  readerActions?: RowAction[];
  fileReader?: FileReaderToolbar;
  compactText?: boolean;
  compactActions?: React.ComponentProps<typeof ResultObjectActions>["compact"];
  onEditPresentation?: (trigger?: HTMLElement) => void;
  onComment?: (trigger?: HTMLElement) => void;
}) {
  const t = useTranslations("artifact_viewer");
  const compact = Boolean(compactActions || readerActions);
  const expandLabel = t(fullViewActive ? "close" : "open_full");
  const headRef = useRef<HTMLDivElement | null>(null);
  const [headElement, setHeadElement] = useState<HTMLDivElement | null>(null);
  const setHead = useCallback((node: HTMLDivElement | null) => {
    headRef.current = node;
    setHeadElement(node);
  }, []);
  useToolbarFit(headRef, {
    steps: FILE_HEADER_FIT_STEPS,
    first: fileHeaderStacked,
    fits: fileHeaderFits,
    enabled: !compact,
  });
  // The phone Results file toolbar replaces the pane header under the top bar, where toasts appear.
  useToastClearance(compactActions ? headElement : null);
  if (fileReader && readerActions) {
    return (
      <header className="artifact-viewer-head library-reader-head">
        {onClose && (
          <Button variant="plain" className="library-reader-back" onClick={onClose}>
            <ChevronLeft size={16} aria-hidden />{fileReader.backLabel}
          </Button>
        )}
        <div className="artifact-viewer-title">
          <strong title={filename}>{filename}</strong>
          {fileReader.source}
        </div>
        <div className="library-reader-actions">
          {fileReader.primary}
          {onExpand && (
            <Button variant="plain" className={compactText ? "library-expand-text" : undefined}
              aria-label={expandLabel} title={expandLabel} onClick={event => onExpand(event.currentTarget)}>
              <Maximize size={16} aria-hidden />
            </Button>
          )}
          <RowActionsMenu actions={readerActions} />
          {onClose && (
            <Button variant="plain" className="library-reader-close" aria-label={t("close")} title={t("close")} onClick={onClose}>
              <X size={16} aria-hidden />
            </Button>
          )}
        </div>
      </header>
    );
  }
  // Wide headers with result actions open full view from ⋯ (results toolbar design D1); the phone toolbar keeps its
  // icon, and full view keeps its own way out.
  const fullViewInMenu = Boolean(onExpand && capabilities && resultRole && !readerActions && !compact && !fullViewActive);
  const showExpand = Boolean(onExpand) && !fullViewInMenu;
  const ExpandIcon = fullViewActive ? X : Maximize;
  const tools = showExpand || onClose ? (
    <div className="artifact-viewer-tools">
      {showExpand && onExpand ? (
        compact ? (
          <IconButton className="result-object-actions-trigger" label={expandLabel} icon={<ExpandIcon size={16} />}
            data-fit-key="full" onClick={(event) => onExpand(event.currentTarget)} />
        ) : (
          <Button variant="secondary" icon={ExpandIcon} aria-label={expandLabel} title={expandLabel} data-fit-key="full"
            onClick={(event) => onExpand(event.currentTarget)}>
            <span className="result-action-label">{expandLabel}</span>
          </Button>
        )
      ) : null}
      {onClose ? (
        compact ? (
          <IconButton className="result-object-actions-trigger" label={t("close")} icon={<X size={16} />}
            onClick={onClose} data-dialog-initial-focus={modalClose || undefined} />
        ) : (
          <Button variant="secondary" icon={X} onClick={onClose} data-dialog-initial-focus={modalClose || undefined}>
            {t("close")}
          </Button>
        )
      ) : null}
    </div>
  ) : null;
  return (
    <div ref={setHead} className={compact ? "artifact-viewer-head result-file-toolbar" : "artifact-viewer-head"}>
      {compactTitle ?? (
        <div className="artifact-viewer-title">
          {showTitle ? <strong title={filename}>{filename}</strong> : null}
          {!compact && meta ? <span>{meta}</span> : null}
        </div>
      )}
      <div className="artifact-viewer-actions">
        {compact ? tools : null}
        <div className="artifact-object-actions">
          {readerActions ? <RowActionsMenu actions={readerActions} /> : capabilities && resultRole ? (
            <ResultObjectActions
              artifactId={artifactId}
              capabilities={capabilities}
              role={resultRole}
              mode={mode}
              downloadHref={href}
              downloadLabel={downloadLabel}
              shareFilename={allowFileShare ? filename : undefined}
              feedbackRecorded={feedbackRecorded}
              compact={compactActions}
              onReference={onReference}
              referenceLabel={referenceLabel}
              onDownload={onDownload}
              onModeChange={onViewerModeChange}
              onOpenHistory={onOpenHistory}
              onFeedbackUnsupported={onFeedbackUnsupported}
              onEditPresentation={onEditPresentation}
              onComment={onComment}
              onOpenFullView={fullViewInMenu ? onExpand : undefined}
              // Full view (in place or the dialog) has no Preview / Raw / Details tabs.
              viewModesInMenu={Boolean(fullViewActive || modalClose)}
            />
          ) : (
            <>
              {onReference ? (
                <button type="button" onClick={onReference}>
                  <Chat size={13} aria-hidden="true" />
                  {referenceLabel ?? t("reference_in_chat")}
                </button>
              ) : null}
              <a href={href} target="_blank" rel="noreferrer" onClick={onDownload}>
                <FileDown size={13} aria-hidden="true" />
                {t("download")}
              </a>
            </>
          )}
        </div>
        {compact ? null : tools}
      </div>
    </div>
  );
}

function ArtifactPreviewBody({
  reader,
  profile,
  codeLanguage,
  mode,
  preview,
  loading,
  error,
  onRetry,
  recoveryActions,
  href,
  pagesHref,
  inlineHref,
  alt,
  sizeBytes,
  resultsLayout,
  expanded = false,
  safeHtml,
  compactHtml,
  video,
  imageView,
  onImageViewChange,
  textView,
  onTextViewChange,
  onOpenFailed,
  documentPreviewCacheRef,
  onReferencePage,
  referencedPages,
}: {
  profile: ArtifactViewerProfile;
  reader?: { findOpen: boolean; plainText: boolean };
  /** Syntax grammar derived from the file name/MIME for text previews. */
  codeLanguage: string | null;
  mode: ResultsViewerMode;
  preview: PreviewLike | null;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  recoveryActions?: React.ReactNode;
  href: string;
  pagesHref?: string;
  inlineHref: string;
  alt: string;
  sizeBytes?: number | null;
  resultsLayout: boolean;
  expanded?: boolean;
  safeHtml: {
    document: string | null;
    error: SafeHtmlErrorCode | null;
    loading: boolean;
    maxBytes: number | null;
    trust?: string | null;
    onReload: () => void;
    interactive?: InteractiveHtmlDocument;
    htmlMode?: HtmlPreviewMode;
    paused?: boolean;
    onPause: () => void;
    onModeChange: (mode: HtmlPreviewMode) => void;
    onEscape: () => void;
    fitWidth?: boolean;
    onToggleFitWidth?: () => void;
  } | null;
  compactHtml: boolean;
  video: {
    src: string;
    mime: string;
    onError?: (errorClass: ResultsWorkspaceErrorClass) => void;
    resumeState: VideoPlaybackState;
    onPlaybackStateChange: (state: VideoPlaybackState) => void;
  } | null;
  imageView: ImageViewState;
  onImageViewChange: React.Dispatch<React.SetStateAction<ImageViewState>>;
  textView: TextViewState;
  onTextViewChange: React.Dispatch<React.SetStateAction<TextViewState>>;
  onOpenFailed?: (errorClass: ResultsWorkspaceErrorClass) => void;
  documentPreviewCacheRef: React.MutableRefObject<DocumentPreviewCache>;
  onReferencePage?: (page: number) => import("@/lib/presentation-selection").SlideToggleOutcome;
  referencedPages?: ReadonlyArray<number>;
}) {
  const t = useTranslations("artifact_viewer");
  if (loading && !error) return <div className="artifact-viewer-note loading">{t("loading")}</div>;
  if (safeHtml) return <><SafeHtmlPreviewBody state={safeHtml} alt={alt} expanded={expanded} compact={compactHtml} />{safeHtml.error ? recoveryActions : null}</>;
  if (video) {
    return (
      <VideoArtifactPreview
        src={video.src}
        title={alt}
        mime={video.mime}
        expanded={expanded}
        onError={() => video.onError?.("corrupt")}
        resumeState={video.resumeState}
        onPlaybackStateChange={video.onPlaybackStateChange}
      />
    );
  }
  if (error) {
    return (
      <div className="artifact-viewer-note error" role="alert">
        <span>{error}</span>
        {onRetry ? (
          <button type="button" onClick={onRetry}>
            <RefreshCw size={13} aria-hidden="true" />
            {t("retry")}
          </button>
        ) : null}
        {recoveryActions}
      </div>
    );
  }

  const bodyClass = expanded ? "artifact-viewer-body expanded" : "artifact-viewer-body";
  const readingRegion = resultsLayout ? { tabIndex: 0, role: "region", "aria-label": alt } : {};
  if (mode === "preview" && profile === "image") {
    return (
      <div className={bodyClass}>
        <ArtifactImagePreview src={inlineHref} alt={alt} view={imageView} onViewChange={onImageViewChange} />
      </div>
    );
  }
  if (mode === "preview" && (profile === "pdf" || profile === "docx" || profile === "pptx")) {
    if (!preview && loading) {
      return <div className="artifact-viewer-note loading">{t("loading")}</div>;
    }
    return (
      <div className={bodyClass} {...readingRegion}>
        <ArtifactDocumentPreview
          profile={profile}
          href={href}
          pagesHref={pagesHref}
          title={alt}
          sizeBytes={profile === "pptx" ? undefined : sizeBytes}
          onError={onOpenFailed}
          cacheRef={documentPreviewCacheRef}
          thumbnails={profile === "pptx" && !expanded}
          onReferencePage={onReferencePage}
          referencedPages={referencedPages}
        />
      </div>
    );
  }
  if (!preview && loading) return <div className="artifact-viewer-note loading">{t("loading")}</div>;
  if (!preview) return <div className="artifact-viewer-note">{t("no_preview")}</div>;

  const showsRows = mode === "preview" && profile === "table" && preview.columns && preview.rows;
  const workbookText = mode === "preview" && profile === "xlsx" ? preview.text : undefined;
  return (
    <div className={bodyClass} {...(showsRows || workbookText ? {} : readingRegion)}>
      {showsRows ? (
        <ArtifactRowsPreview preview={preview} />
      ) : workbookText ? (
        <ArtifactWorkbookPreview text={workbookText} />
      ) : preview.text != null ? (
        <ArtifactTextPreview
          reader={reader}
          text={preview.text}
          profile={profile}
          language={codeLanguage}
          raw={mode === "raw"}
          truncated={preview.truncated}
          view={textView}
          onViewChange={onTextViewChange}
        />
      ) : (
        <div className="artifact-viewer-note">{t("no_preview")}</div>
      )}
      {profile === "xlsx" ? <div className="artifact-viewer-footnote">{t("workbook_fidelity_hint")}</div> : null}
    </div>
  );
}

function ArtifactRecoveryActions({ mode, profile, capabilities, downloadHref, onDownload, onModeChange }: {
  mode: ResultsViewerMode; profile: ArtifactViewerProfile; capabilities?: ReadonlySet<ResultCapability>;
  downloadHref: string; onDownload?: () => void; onModeChange: (mode: ResultsViewerMode) => void;
}) {
  const t = useTranslations("results_workspace");
  const viewerT = useTranslations("artifact_viewer");
  const modes = viewerModesForProfile(profile);
  return <div className="artifact-recovery-actions">
    {mode === "preview" && modes.includes("raw") && (!capabilities || capabilities.has("view_raw"))
      ? <button type="button" onClick={() => onModeChange("raw")}>{t("mode_raw")}</button> : null}
    {(!capabilities || capabilities.has("download"))
      ? <a href={downloadHref} target="_blank" rel="noreferrer" onClick={onDownload}>{viewerT("download")}</a> : null}
    {mode !== "details" ? <button type="button" onClick={() => onModeChange("details")}>{t("mode_details")}</button> : null}
  </div>;
}

function SafeHtmlPreviewBody({
  state,
  alt,
  expanded,
  compact,
}: {
  state: {
    document: string | null;
    error: SafeHtmlErrorCode | null;
    loading: boolean;
    maxBytes: number | null;
    trust?: string | null;
    onReload: () => void;
    interactive?: InteractiveHtmlDocument;
    htmlMode?: HtmlPreviewMode;
    paused?: boolean;
    onPause: () => void;
    onModeChange: (mode: HtmlPreviewMode) => void;
    onEscape: () => void;
    fitWidth?: boolean;
    onToggleFitWidth?: () => void;
  };
  alt: string;
  expanded: boolean;
  compact: boolean;
}) {
  const t = useTranslations("artifact_viewer");
  const [issue, setIssue] = useState<HtmlPreviewIssue | null>(null);
  useEffect(() => setIssue(null), [state.document]);
  const message = state.error ? t(`safe_html_${state.error}`, { limit: formatByteSize(state.maxBytes ?? 0) }) : null;
  return (
    <div className={expanded ? "safe-html-preview expanded" : "safe-html-preview"}>
      {compact ? null : <div className="safe-html-preview-status">
        {state.htmlMode ? <HtmlPreviewModeControl value={state.htmlMode} onChange={state.onModeChange} />
          : <span className="safe-html-preview-badge">{t("safe_html_badge")}</span>}
        <span>{t(state.htmlMode === "interactive" ? "html_offline" : "safe_html_network_off")}</span>
        {state.htmlMode === "interactive" ? <button type="button" onClick={state.onPause}>{t(state.paused ? "html_restart" : "html_stop")}</button> : null}
        {state.trust === "unverified" ? (
          <span className="safe-html-preview-unverified">{t("safe_html_unverified")}</span>
        ) : null}
        <button type="button" onClick={state.onReload}>
          <RefreshCw size={13} aria-hidden="true" />
          {t("safe_html_reload")}
        </button>
        {state.onToggleFitWidth ? (
          <IconButton size="sm" label={t("html_fit_width")} pressed={Boolean(state.fitWidth)}
            icon={<LucideGlyph icon={LucideFoldHorizontal} size={14} />} onClick={state.onToggleFitWidth} />
        ) : null}
      </div>}
      {state.paused ? <div role="status" className="artifact-viewer-note">{t("html_paused")}</div> : message ? (
        <div className="artifact-viewer-note error" role="alert">{message}</div>
      ) : state.loading || state.document === null ? (
        <div className="artifact-viewer-note loading">{t("safe_html_loading")}</div>
      ) : (
        <HtmlFitWidthStage enabled={Boolean(state.fitWidth)}>
          <SafeHtmlFrame document={state.document} interactive={state.interactive} onEscape={state.onEscape} onIssue={setIssue} title={alt} className="safe-html-preview-frame" />
        </HtmlFitWidthStage>
      )}
      <div className="safe-html-preview-hint">
        {compact ? (
          <>
            {!state.htmlMode ? <span className="safe-html-preview-badge">{t("safe_html_badge")}</span> : null}{" "}
            {t(state.htmlMode === "interactive" ? "html_offline" : "safe_html_network_off")}{" "}
            {state.trust === "unverified" ? (
              <span className="safe-html-preview-unverified">{t("safe_html_unverified")}</span>
            ) : null}{" "}
          </>
        ) : null}
        {t(state.htmlMode === "interactive" ? "html_interactive_hint" : "safe_html_hint")}
        {state.interactive?.externalResources ? ` ${t("html_external_blocked")}` : null}</div>
      {issue ? <div role="status" className="safe-html-preview-hint">{t(`html_issue_${issue}`)}</div> : null}
    </div>
  );
}

function withInlineDisposition(href: string): string {
  return `${href}${href.includes("?") ? "&" : "?"}disposition=inline`;
}
