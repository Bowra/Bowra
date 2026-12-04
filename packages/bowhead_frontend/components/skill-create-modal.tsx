"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { generateSkill, type SkillDetailDTO } from "@/lib/api";
import type { ErrorPresentation } from "@/lib/error-presentation";
import { ErrorNotice } from "@/components/error-notice";
import { DialogShell } from "@/components/ui/dialog";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { X } from "@/components/icons";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input, Textarea } from "@/components/ui/input";

/** The identifier rule the server applies (lowercase letters, digits and hyphens, starting with a letter or digit). */
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
type CreateField = "name" | "description" | "body";

export function SkillCreateModal({
  onClose,
  onCreated,
  presentError,
}: {
  onClose: () => void;
  onCreated: (skill: SkillDetailDTO) => void;
  presentError: (error: unknown) => ErrorPresentation;
}) {
  const t = useTranslations("skills_page");
  const tCommon = useTranslations("common");
  const idBase = useId();
  // Config-form D1: problems are named under the field when 新建技能 is clicked, not by the browser's required bubbles.
  const [errors, setErrors] = useState<Partial<Record<CreateField, string>>>({});
  const clearError = (field: CreateField) => setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorPresentation | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const close = async () => {
    if (busy) return;
    if (name || description || body) {
      const ok = await confirm({
        title: t("drawer.discard_title"),
        description: t("drawer.discard_confirm"),
        confirmLabel: t("drawer.discard_action"),
        cancelLabel: t("drawer.discard_keep"),
      });
      if (!ok) return;
    }
    onClose();
  };
  useEffect(() => {
    if (!name && !description && !body) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [name, description, body]);
  return (
    <DialogShell
      onClose={() => void close()}
      busy={busy}
      label={t("create.title")}
      mount="inline"
      backdropClassName="scrim"
      panelClassName="modal skill-create-modal"
    >
      {/* The shell div is the panel; the form only handles submission. display:contents keeps form children directly in .modal's flex layout. */}
      <form
        style={{ display: "contents" }}
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          const found: Partial<Record<CreateField, string>> = {};
          if (!name.trim()) found.name = tCommon("field_required", { field: t("create.name") });
          else if (!SKILL_NAME.test(name.trim())) found.name = t("create.name_format");
          if (!description.trim()) found.description = tCommon("field_required", { field: t("create.description") });
          if (!body.trim()) found.body = tCommon("field_required", { field: t("create.body") });
          setErrors(found);
          if (Object.values(found).some(Boolean)) {
            focusFirstInvalid();
            return;
          }
          setBusy(true);
          setError(null);
          try {
            const skill = await generateSkill(`---\nname: ${name.trim()}\ndescription: ${JSON.stringify(description.trim())}\n---\n${body}`);
            onCreated(skill);
            onClose();
          } catch (error) {
            setError(presentError(error));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="modal-head">
          <h2>{t("create.title")}</h2>
          <button type="button" className="drawer-x" disabled={busy} aria-label={t("drawer.close")} onClick={() => void close()}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body skill-create-fields">
          <Field id={`${idBase}-name`} label={t("create.name")} hint={t("create.name_hint")} error={errors.name}>
            <Input mono maxLength={64} disabled={busy} value={name} placeholder="my-skill"
              onValueChange={(value) => { setName(value); clearError("name"); }} />
          </Field>
          <Field id={`${idBase}-description`} label={t("create.description")} error={errors.description}>
            <Textarea maxLength={2048} disabled={busy} value={description}
              onValueChange={(value) => { setDescription(value); clearError("description"); }} />
          </Field>
          <Field id={`${idBase}-body`} label={t("create.body")} error={errors.body}>
            <Textarea rows={10} disabled={busy} value={body}
              onValueChange={(value) => { setBody(value); clearError("body"); }} />
          </Field>
          <p>{t("create.hint")}</p>
          {error ? <ErrorNotice message={error.message} diagnostics={error.diagnostics} surface="settings" diagnosticsEnabled /> : null}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void close()}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn pri" disabled={busy}>
            {busy ? t("drawer.saving") : t("create.title")}
          </button>
        </div>
      </form>
      {/* Put confirmation inside the shell to make it a child dialog: Esc closes only confirmation. */}
      {confirmDialog}
    </DialogShell>
  );
}
