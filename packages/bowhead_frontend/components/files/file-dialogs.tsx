"use client";

/**
 * file-management-v2 P1/P2 — deletion confirmation and KB guidance overlays (notices use the global toast).
 *
 * Replace old page's direct `confirm()` / `alert()` calls (M1 PRD promised Toast+undo, never delivered).
 * Three deletion paths (PRD §4.3.1):
 *   ordinary → lite confirmation; KB file → **guide navigation, no deletion escape hatch** (D2); bulk → explain skipped count.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Notice } from "@/components/ui/notice";
import { X } from "@/components/icons";
import { KbIngestionNotice } from "@/components/knowledge/kb-ingestion-notice";
import {
  KnowledgeBaseTargetPicker,
  canAddToKnowledgeBase,
  defaultKnowledgeBaseTarget,
} from "@/components/knowledge/bases/kb-target-picker";
import { useKnowledgeBaseDirectory } from "@/components/knowledge/bases/use-knowledge-bases";
import { useKbIngestionReadiness } from "@/lib/kb-ingestion-readiness";
import { directoryKnowledgeBases } from "@/lib/knowledge-bases-api";

export type KbScope = "personal" | "space" | "team";

export type FilesDialog =
  | { kind: "del"; name: string; onConfirm: () => void }
  | { kind: "del-ref"; name: string; onConfirm: () => void }
  | { kind: "del-kb"; name: string; onGoto: () => void }
  | { kind: "del-bulk"; count: number; blocked: number; onConfirm: () => void }
  | { kind: "restore-bulk"; count: number; onConfirm: () => void }
  | { kind: "purge"; count: number; blocked: number; onConfirm: () => void }
  /** `knowledgeBaseId` names the chosen knowledge base and `scope` is its home. */
  | { kind: "kb-add"; name: string; onConfirm: (scope: KbScope, knowledgeBaseId: string) => void }
  | { kind: "kb-remove"; name: string; onConfirm: () => void };

/** A one-line note under a confirmation's body, there when the dialog opens, so it is read in order (not announced). */
function DialogNote({ tone, children }: { tone: "warning" | "info"; children: React.ReactNode }) {
  return (
    <Notice tone={tone} announce="off" className="files-dialog-note">
      {children}
    </Notice>
  );
}

/** `.files-main .scrim` is absolute, covering only Files main area; restore it over FloatingOverlay's inline fixed style. */
const SCRIM_STYLE = { position: "absolute" } as const;

export function FilesDialogs({
  dlg,
  onClose,
  canPromoteToTeam,
  knowledgeBaseTarget = null,
}: {
  dlg: FilesDialog | null;
  onClose: () => void;
  /** A Team owner or admin, who may configure the embedding model; null = identity not yet returned. */
  canPromoteToTeam: boolean | null;
  /** The preselected "Add to" target (`?add_to_kb=`), used when you can add to it. */
  knowledgeBaseTarget?: string | null;
}) {
  const t = useTranslations("files_page");
  const readiness = useKbIngestionReadiness(dlg?.kind === "kb-add");
  if (!dlg) return null;

  if (dlg.kind === "kb-add") {
    return (
      <KnowledgeBaseAddDialog
        name={dlg.name}
        onClose={onClose}
        onConfirm={dlg.onConfirm}
        readiness={readiness}
        canConfigure={canPromoteToTeam === true}
        preferredId={knowledgeBaseTarget}
      />
    );
  }

  let body: React.ReactNode = null;

  if (dlg.kind === "del") {
    body = (
      <>
        <h3>{t("dialog.del_title")}</h3>
        <p>{t("dialog.del_body", { name: dlg.name })}</p>
        <div className="mrow">
          <Button variant="ghost" data-dialog-initial-focus onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="danger" onClick={dlg.onConfirm}>{t("dialog.confirm_delete")}</Button>
        </div>
      </>
    );
  } else if (dlg.kind === "del-ref") {
    // Report references permit deletion, but disclose those references will break: informed consent, not blocking.
    body = (
      <>
        <h3>{t("dialog.ref_title")}</h3>
        <p>{t("dialog.ref_body", { name: dlg.name })}</p>
        <DialogNote tone="warning">{t("dialog.ref_warn")}</DialogNote>
        <div className="mrow">
          <Button variant="ghost" data-dialog-initial-focus onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="danger" onClick={dlg.onConfirm}>{t("dialog.ref_confirm")}</Button>
        </div>
      </>
    );
  } else if (dlg.kind === "del-kb") {
    body = (
      <>
        <h3>{t("dialog.kb_title")}</h3>
        <p>{t("dialog.kb_body", { name: dlg.name })}</p>
        <DialogNote tone="info">{t("dialog.kb_hint")}</DialogNote>
        <div className="mrow">
          <Button variant="ghost" onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="primary" onClick={dlg.onGoto}>{t("dialog.kb_cta")}</Button>
        </div>
      </>
    );
  } else if (dlg.kind === "del-bulk") {
    body = (
      <>
        <h3>{t("dialog.del_bulk_title", { count: dlg.count })}</h3>
        <p>
          {t("dialog.del_bulk_body")}
          {dlg.blocked > 0 ? ` ${t("dialog.del_bulk_kb_note", { count: dlg.blocked })}` : ""}
        </p>
        <div className="mrow">
          <Button variant="ghost" data-dialog-initial-focus onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="danger" onClick={dlg.onConfirm}>{t("dialog.confirm_delete")}</Button>
        </div>
      </>
    );
  } else if (dlg.kind === "purge") {
    // P4 permanent deletion: **no recovery window**. Other deletions enter recoverable trash;
    // this actually deletes blob. Explicitly say “不可恢复” and require second confirmation.
    body = (
      <>
        <h3>{t("dialog.purge_title", { count: dlg.count })}</h3>
        <p>{t("dialog.purge_body")}</p>
        <DialogNote tone="warning">{t("dialog.purge_warn")}</DialogNote>
        {dlg.blocked > 0 ? (
          // Server blocks KB-referenced files; never silently skip, first explain how many will remain.
          <DialogNote tone="info">{t("dialog.purge_kb_note", { count: dlg.blocked })}</DialogNote>
        ) : null}
        <div className="mrow">
          <Button variant="ghost" data-dialog-initial-focus onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="danger" data-testid="purge-confirm" onClick={dlg.onConfirm}>
            {t("dialog.purge_confirm")}
          </Button>
        </div>
      </>
    );
  } else if (dlg.kind === "kb-remove") {
    body = (
      <>
        <h3>{t("kb.kb_remove_title")}</h3>
        <p>{t("kb.kb_remove_body")}</p>
        <div className="mrow">
          <Button variant="ghost" onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="secondary" onClick={dlg.onConfirm}>{t("kb.remove")}</Button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <h3>{t("dialog.restore_bulk_title", { count: dlg.count })}</h3>
        <p>{t("dialog.restore_bulk_body")}</p>
        <div className="mrow">
          <Button variant="ghost" onClick={onClose}>{t("dialog.cancel")}</Button>
          <Button variant="primary" onClick={dlg.onConfirm}>{t("bulk.restore")}</Button>
        </div>
      </>
    );
  }

  return (
    <DialogShell
      onClose={onClose}
      mount="inline"
      backdropClassName="scrim"
      backdropStyle={SCRIM_STYLE}
      panelClassName="modal"
    >
      {body}
    </DialogShell>
  );
}

/**
 * Knowledge bases (PRD §4.7): "Add to knowledge base" picks a knowledge base instead of a scope:
 * the preferred target (`?add_to_kb=`) when you can add to it, else My knowledge (the default before knowledge bases, so
 * a file is shared with the Space only when the person picks that), else the current Space's default; ones you cannot
 * add to stay visible with the reason. Same embedding-model check.
 */
function KnowledgeBaseAddDialog({
  name,
  onClose,
  onConfirm,
  readiness,
  canConfigure,
  preferredId,
}: {
  name: string;
  onClose: () => void;
  onConfirm: (scope: KbScope, knowledgeBaseId: string) => void;
  readiness: ReturnType<typeof useKbIngestionReadiness>;
  canConfigure: boolean;
  preferredId: string | null;
}) {
  const t = useTranslations("files_page");
  const tBases = useTranslations("knowledge_bases.files_page");
  const tCommon = useTranslations("knowledge_bases.common");
  const { directory, loading, error, refresh } = useKnowledgeBaseDirectory();
  const [targetId, setTargetId] = useState<string | null>(null);
  useEffect(() => {
    if (!directory) return;
    const chosen = directoryKnowledgeBases(directory).find((kb) => kb.id === targetId);
    if (chosen && canAddToKnowledgeBase(chosen)) return;
    setTargetId(defaultKnowledgeBaseTarget(directory, preferredId, "personal"));
  }, [directory, targetId, preferredId]);
  const target = directoryKnowledgeBases(directory).find((kb) => kb.id === targetId) ?? null;
  const confirmable = readiness.state === "ready" && canAddToKnowledgeBase(target);
  return (
    <DialogShell
      onClose={onClose}
      mount="inline"
      labelledBy="kb-add-title"
      backdropClassName="scrim"
      backdropStyle={SCRIM_STYLE}
      panelClassName="md"
    >
      <div className="md-hd">
        <div className="legacy-files-dialog-headtext">
          <h3 id="kb-add-title">{t("kb.kb_add")}</h3>
          <div className="sub">{t("kb.kb_add_sub", { name })}</div>
        </div>
        <IconButton label={t("drawer.close")} icon={<X />} onClick={onClose} />
      </div>
      <div className="md-bd">
        <KbIngestionNotice state={readiness.state} canConfigure={canConfigure} onRetry={readiness.retry} />
        <div className="md-label" id="kb-add-target-label">{tBases("target_title")}</div>
        {error && !directory ? (
          <div role="alert" className="kb-add-target-error" data-testid="kb-add-target-error">
            <span>{tBases("directory_failed")}</span>
            <Button variant="ghost" onClick={refresh}>{tCommon("retry")}</Button>
          </div>
        ) : (
          <div className="kb-add-target">
            <KnowledgeBaseTargetPicker
              directory={directory}
              loading={loading}
              value={targetId}
              onChange={setTargetId}
              purpose="add"
              labelledBy="kb-add-target-label"
            />
          </div>
        )}
      </div>
      <div className="md-ft">
        <Button variant="ghost" onClick={onClose}>{t("dialog.cancel")}</Button>
        <Button
          variant="primary"
          data-testid="kb-add-confirm"
          disabled={!confirmable}
          onClick={() => { if (confirmable && target) onConfirm(target.home, target.id); }}
        >{t("kb.kb_add_confirm")}</Button>
      </div>
    </DialogShell>
  );
}
