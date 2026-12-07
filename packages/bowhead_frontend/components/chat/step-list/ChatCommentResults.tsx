"use client";

/**
 * 「批注处理结果」 under an answer that applied comments (docs/sprints/office-comments-2026-12-04/tech-design.md §11.4;
 * canvas artboard C6). Read from `lead.final.payload.comment_results`, so live, reloaded and replayed Turns show the
 * same card. Each row pairs the model's own status with what the new version shows at that place; when they
 * disagree, both are shown as they are (design D6).
 *
 * 「查看」 opens the new version in the comment review, on that comment. 「把没改的 N 条放回输入框」 puts the comments
 * the model did not finish back on the file's Composer chip, on the new version where their place is still there.
 */

import { createContext, useContext, useState } from "react";
import { useTranslations } from "next-intl";
import { MessageSquareText } from "lucide-react";

import type { AttachmentRef } from "@/lib/types";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { ChatCard, ChatCardButton } from "@/components/ui/card";
import {
  CommentAnchorsError,
  elementLabelOf,
  fetchCommentAnchors,
  openCommentView,
  putBackBatch,
  putBackDocumentBatch,
  reviewOfResults,
  unfinished,
  type CommentResultFile,
  type CommentResultItem,
  type CommentBatch,
  type CommentStatus,
} from "@/lib/office-comments";
import { toast } from "@/lib/use-toast";

/** What the card needs from the conversation: its session, and a way to put comments on a file's Composer chip. */
export const CommentResultsContext = createContext<{
  sessionId: string;
  putBack: (file: AttachmentRef, batch: CommentBatch) => void;
} | null>(null);

const STATUS_TONE: Record<CommentStatus, BadgeTone> = { done: "positive", partial: "warning", not_done: "neutral", unreported: "outline" };

export function ChatCommentResults({ entry }: { entry: CommentResultFile }) {
  const t = useTranslations("comments");
  const host = useContext(CommentResultsContext);
  const [busy, setBusy] = useState(false);
  const newVersion = entry.newArtifactId && entry.newVersion ? { id: entry.newArtifactId, version: entry.newVersion } : null;
  const left = unfinished(entry);
  const numbers = (list: number[]) => list.join(t("separator"));

  const placeOf = (item: CommentResultItem) => {
    const page = item.page ? t(entry.kind === "deck" ? "page" : "word_page", { page: item.page }) : null;
    return page ? `${page} · ${item.note}` : item.note;
  };
  const factOf = (item: CommentResultItem) => {
    if (item.fact === "not_compared") return t(newVersion ? "fact_not_compared" : "fact_no_new_version");
    return t(`fact_${item.fact}`);
  };
  const viewable = (item: CommentResultItem) => Boolean(newVersion) && item.fact !== "removed"
    && Boolean(item.newPage || item.newKey || (entry.kind === "document" && item.anchor === "page" && item.page));

  const view = (item: CommentResultItem) => {
    if (!newVersion) return;
    openCommentView({
      mode: "review",
      artifactId: newVersion.id,
      comments: reviewOfResults(entry),
      page: item.newPage,
      active: item.n,
      origin: "result",
    });
  };

  const putBack = async () => {
    if (!host || !newVersion) return;
    setBusy(true);
    try {
      const anchors = await fetchCommentAnchors({ sessionId: host.sessionId, artifactId: newVersion.id });
      if (anchors.kind !== entry.kind) throw new Error("another kind of file");
      const kindLabel = (kind: string) => (t.has(`kind_${kind}`) ? t(`kind_${kind}`) : t("kind_other"));
      const excerpt = (text: string) => {
        const flat = text.replace(/\s+/gu, " ").trim();
        return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat;
      };
      const { batch, missing } = anchors.kind === "deck"
        ? putBackBatch(entry, anchors, (element) => elementLabelOf(element, (value, text) => t("element_label", { kind: kindLabel(value), text })))
        : putBackDocumentBatch(entry, anchors, (comment) => {
          if (comment.anchor === "quote" && comment.quote) return t("word_quote", { text: comment.quote });
          const paragraph = comment.anchor === "table"
            ? anchors.paragraphs.find((value) => value.table?.key === comment.tableKey && value.text.trim())
            : anchors.paragraphs.find((value) => value.key === comment.paragraphKey);
          const text = excerpt(paragraph?.text ?? "");
          if (comment.anchor === "table") return t("word_table", { text });
          return paragraph?.heading_level ? t("word_heading", { text }) : t("word_paragraph", { text });
        });
      if (batch) {
        host.putBack(
          { fileId: anchors.artifact_id, filename: anchors.filename, mime: anchors.mime, size: anchors.size, referenceKind: "result" },
          batch,
        );
      }
      if (missing.length) {
        toast({ kind: batch ? "info" : "error", text: t("card_put_back_missing", { numbers: numbers(missing), version: newVersion.version }) });
      }
    } catch (error) {
      // A version the team no longer keeps does not come back: say so instead of "try again later" (116, 1.8.35).
      const gone = error instanceof CommentAnchorsError && error.status === 404;
      toast({ kind: "error", text: t(gone ? "card_put_back_gone" : "card_put_back_failed", { version: newVersion.version }) });
    } finally {
      setBusy(false);
    }
  };

  const canPutBack = Boolean(host) && Boolean(newVersion) && left.length > 0;

  return (
    <ChatCard
      intent="info"
      icon={MessageSquareText}
      live="off"
      className="chat-comment-results"
      data-testid="chat-comment-results"
      eyebrow={t("card_eyebrow")}
      meta={newVersion ? t("card_versions", { from: entry.version, to: newVersion.version }) : t("card_no_new_version", { version: entry.version })}
      title={entry.newFilename || entry.filename}
      primary={canPutBack ? {
        label: t("card_put_back", { count: left.length }),
        onSelect: putBack,
        busy,
        variant: "secondary",
        testId: "comment-results-put-back",
      } : undefined}
      footerStart={canPutBack ? <span className="chat-comment-results__hint">{t("card_put_back_hint")}</span> : undefined}
    >
      <ol className="chat-comment-results__rows">
        {entry.items.map((item) => (
          <li key={item.n} className="chat-comment-results__row">
            <span className="chat-comment-results__pin" aria-hidden="true">{item.n}</span>
            <span className="chat-comment-results__body">
              <span className="chat-comment-results__head">
                <Badge tone={STATUS_TONE[item.status]} size="sm">{t(`status_${item.status}`)}</Badge>
                <span className="chat-comment-results__note" title={item.note}>{placeOf(item)}</span>
              </span>
              {item.explanation ? <span className="chat-comment-results__explanation">{item.explanation}</span> : null}
              <span className="chat-comment-results__fact">{factOf(item)}</span>
            </span>
            {viewable(item) ? (
              <ChatCardButton variant="ghost" onClick={() => view(item)} aria-label={t("card_view_label", { n: item.n, version: newVersion?.version ?? "" })}>
                {t("card_view")}
              </ChatCardButton>
            ) : null}
          </li>
        ))}
      </ol>
    </ChatCard>
  );
}
