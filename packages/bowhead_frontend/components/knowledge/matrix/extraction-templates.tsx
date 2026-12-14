"use client";

/**
 * Knowledge-base UX cleanup P1 (interaction design 05 · C)—the extraction tables group of the Extraction tables tab.
 *
 * Extraction table = kind=manual doc_type (bound during upload, automatically extracts fields).
 * Edit/delete reuse the server's admin-or-creator gate
 * (canManageTemplate); cards without permission show neither action.
 */

import { useTranslations } from "next-intl";

import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { EmptyState } from "@/components/ui/state-block";
import type { KbDocTypeDTO } from "@/lib/kb-knowledge-tables-api";
import { canManageTemplate } from "@/lib/kb-matrix/template-view";
import { useSeedText } from "@/lib/kb-seed-copy";

export interface ExtractionTemplateGroupProps {
  items: KbDocTypeDTO[];
  recordCounts: Record<string, number>;
  uid: string | null;
  isAdmin: boolean;
  busy: boolean;
  /** trigger: the control that opened the wizard (its focus-return target; WebKit does not focus clicked buttons). */
  onEdit: (dt: KbDocTypeDTO, trigger: HTMLElement | null) => void;
  onDelete: (dt: KbDocTypeDTO) => void;
  onViewRecords: (dt: KbDocTypeDTO) => void;
  /** Empty-group line; defaults to today's "click New template, choose Extraction table". */
  emptyText?: string;
}

export function ExtractionTemplateGroup({
  items,
  recordCounts,
  uid,
  isAdmin,
  busy,
  onEdit,
  onDelete,
  onViewRecords,
  emptyText,
}: ExtractionTemplateGroupProps) {
  const t = useTranslations("knowledge_base.nav_v2");
  const seedText = useSeedText();
  return (
    <section className="tgrp" data-testid="kb-tpl-group-extraction">
      <div className="tgh">
        <span className="t">{t("group_extraction")}</span>
        <span className="n">{items.length}</span>
        <span className="d">{t("group_extraction_desc")}</span>
      </div>
      {items.length === 0 ? (
        <EmptyState layout="inline" announce="off" title={emptyText ?? t("group_extraction_empty")} />
      ) : (
        <div className="tcards">
          {items.map((dt) => {
            const canManage = canManageTemplate(dt.created_by, uid, isAdmin);
            const records = recordCounts[dt.doc_type_id] ?? dt.record_count ?? 0;
            const name = seedText.name(dt);
            return (
              <div className="tcard" key={dt.doc_type_id} data-testid={`kb-tpl-extraction-${dt.doc_type_id}`}>
                <div className="nm">
                  {name}
                  <span className="tag x">{t("tag_extraction")}</span>
                </div>
                {dt.fields.length > 0 && (
                  <div className="cols">
                    {dt.fields.map((f) => `${seedText.fieldLabel(dt, f)}${f.required ? "*" : ""}`).join(" · ")}
                  </div>
                )}
                <div className="ft">
                  {t("extraction_meta", { fields: dt.fields.length, records })}
                  <span className="a">
                    <RowActionsMenu
                      label={t("more_actions_for", { name })}
                      pending={busy}
                      actions={[
                        { id: "records", label: t("view_records"), onSelect: () => onViewRecords(dt) },
                        ...(canManage
                          ? [
                              { id: "edit", label: t("edit"), disabled: busy, onSelect: () => onEdit(dt, document.activeElement instanceof HTMLElement ? document.activeElement : null) },
                              { id: "delete", label: t("delete"), danger: true, disabled: busy, onSelect: () => onDelete(dt) },
                            ]
                          : []),
                      ]}
                    />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
