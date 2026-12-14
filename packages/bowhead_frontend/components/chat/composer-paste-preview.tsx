"use client";

import { useId, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { pastedTextSize } from "@/lib/composer-reference-editor";

/** "Pasted text", or "Pasted text 2" for a message's second block. */
export function pasteBlockLabel(t: ReturnType<typeof useTranslations>, number: number): string {
  return number > 1 ? t("paste_block.label_numbered", { number }) : t("paste_block.label");
}

/**
 * Read-only preview of a "Pasted text" block in the composer (long-user-input design S3): the whole text, its size,
 * and where it goes when sent. "Convert to plain text" puts the text back in the input to edit; "Remove from
 * message" deletes the block (undo restores it, so it asks nothing). A read-only composer offers Done only.
 */
export function ComposerPastePreview({
  text,
  number,
  readOnly = false,
  returnFocusRef,
  onConvert,
  onRemove,
  onClose,
}: {
  text: string;
  number: number;
  readOnly?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onConvert: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("composer_references");
  const metaId = useId();
  const { lines, characters } = pastedTextSize(text);
  return (
    <Dialog
      title={pasteBlockLabel(t, number)}
      describedBy={metaId}
      width={600}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      footer={(
        <>
          {readOnly ? null : (
            <Button variant="plain" className="composer-paste-preview__remove" onClick={onRemove}>
              {t("paste_block.remove")}
            </Button>
          )}
          {readOnly ? null : <Button onClick={onConvert}>{t("paste_block.convert")}</Button>}
          <Button variant="primary" onClick={onClose}>{t("paste_block.done")}</Button>
        </>
      )}
    >
      <p id={metaId} className="composer-paste-preview__meta">{t("paste_block.preview_meta", { lines, characters })}</p>
      <div className="composer-paste-preview__text" role="region" tabIndex={0} aria-label={t("paste_block.preview_text")}>
        {text}
      </div>
    </Dialog>
  );
}
