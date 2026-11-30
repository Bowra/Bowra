"use client";

import { useEffect, useState } from "react";
import { codedErrorMessage, genericUserFacingErrorMessage } from "@/lib/user-facing-error";
import { useTranslations } from "next-intl";

import { PowerBiMark } from "@/components/settings/data-source-icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SecretInput } from "@/components/ui/secret-input";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import {
  createPowerBiTemplate,
  createPowerBiTool,
  deletePowerBiTemplate,
  deletePowerBiTool,
  listPowerBiTemplates,
  setPowerBiEnabled,
  updatePowerBiTool,
  type PowerBiTemplate,
  type PowerBiToolInput,
  type TeamBuiltinTool,
} from "@/lib/team-builtin-tools-api";

const empty: PowerBiToolInput = {
  name: "", tenant_id: "", client_id: "", client_secret: "", workspace_id: "", dataset_id: "",
};

// Coded Power BI failures carry localized catalog copy from the gateway.
const POWERBI_ERROR_CODES = ["powerbi_", "pbi_", "builtin_tool_", "request_validation_"] as const;

export function PowerBiToolSection({ tools, createRequest, onChanged }: {
  tools: TeamBuiltinTool[];
  createRequest: number;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("powerbi_tool");
  const [editing, setEditing] = useState<TeamBuiltinTool | "new" | null>(null);
  const [removing, setRemoving] = useState<TeamBuiltinTool | null>(null);
  const [templatesFor, setTemplatesFor] = useState<TeamBuiltinTool | null>(null);
  const [templates, setTemplates] = useState<PowerBiTemplate[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [templateDax, setTemplateDax] = useState("");
  const [templateRemoving, setTemplateRemoving] = useState<PowerBiTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (createRequest > 0) {
      setError("");
      setEditing("new");
    }
  }, [createRequest]);

  function openEdit(tool: TeamBuiltinTool) {
    setError("");
    setEditing(tool);
  }

  async function save(form: PowerBiToolInput) {
    if (!editing) return;
    setBusy(true);
    setError("");
    try {
      // An omitted secret keeps the saved one; the server tests the connection on every save.
      if (editing === "new") await createPowerBiTool(form);
      else await updatePowerBiTool(editing.id, { ...form, client_secret: form.client_secret || undefined });
      setEditing(null);
      await onChanged();
    } catch (cause) {
      setError(codedErrorMessage(cause, genericUserFacingErrorMessage(), POWERBI_ERROR_CODES));
    } finally { setBusy(false); }
  }

  async function toggle(tool: TeamBuiltinTool) {
    setBusy(true);
    setError("");
    try { await setPowerBiEnabled(tool.id, tool.status !== "enabled"); await onChanged(); }
    catch (cause) { setError(codedErrorMessage(cause, genericUserFacingErrorMessage(), POWERBI_ERROR_CODES)); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try { await deletePowerBiTool(removing.id); setRemoving(null); await onChanged(); }
    catch (cause) { setError(codedErrorMessage(cause, genericUserFacingErrorMessage(), POWERBI_ERROR_CODES)); }
    finally { setBusy(false); }
  }

  async function openTemplates(tool: TeamBuiltinTool) {
    setError("");
    setTemplatesFor(tool);
    try { setTemplates(await listPowerBiTemplates(tool.id)); }
    catch (cause) { setError(codedErrorMessage(cause, genericUserFacingErrorMessage(), POWERBI_ERROR_CODES)); }
  }

  async function addTemplate() {
    if (!templatesFor) return;
    setBusy(true);
    try {
      await createPowerBiTemplate(templatesFor.id, templateName.trim(), templateDax.trim());
      setTemplates(await listPowerBiTemplates(templatesFor.id));
      setTemplateName(""); setTemplateDax(""); setError("");
    } catch (cause) { setError(codedErrorMessage(cause, genericUserFacingErrorMessage(), POWERBI_ERROR_CODES)); }
    finally { setBusy(false); }
  }

  async function removeTemplate() {
    if (!templatesFor || !templateRemoving) return;
    setBusy(true);
    try {
      await deletePowerBiTemplate(templatesFor.id, templateRemoving.id);
      setTemplates(await listPowerBiTemplates(templatesFor.id));
      setTemplateRemoving(null); setError("");
    } catch (cause) { setError(codedErrorMessage(cause, genericUserFacingErrorMessage(), POWERBI_ERROR_CODES)); }
    finally { setBusy(false); }
  }

  return <>
    {tools.map((tool) => <div key={tool.id} className={`legacy-tools-pbi-row${tool.status === "enabled" ? "" : " is-off"}`}>
      <PowerBiMark />
      <div className="legacy-tools-pbi-main">
        <strong>{tool.display_name}</strong>
        <div className="legacy-tools-pbi-meta">
          {tool.workspace_id} · {tool.dataset_id} {tool.key_hint ? `· ••••${tool.key_hint}` : ""}
        </div>
      </div>
      <RowActionsMenu label={t("more_actions", { name: tool.display_name })} actions={[
        { id: "edit", label: t("edit"), onSelect: () => openEdit(tool) },
        { id: "templates", label: t("dax_templates"), onSelect: () => void openTemplates(tool) },
        { id: "delete", label: t("delete"), danger: true, onSelect: () => setRemoving(tool) },
      ]} />
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggle(tool)}>
        {tool.status === "enabled" ? t("disable") : t("enable")}
      </Button>
    </div>)}
    {error && !editing && !templatesFor ? <Notice tone="error">{error}</Notice> : null}
    {editing ? (
      <PowerBiDialog
        tool={editing === "new" ? null : editing}
        busy={busy}
        error={error}
        onClose={() => { setEditing(null); setError(""); }}
        onSave={(form) => void save(form)}
      />
    ) : null}
    {templatesFor ? <Dialog title={t("templates_title", { name: templatesFor.display_name })} onClose={() => setTemplatesFor(null)}>
      <p>{t("templates_intro")}</p>
      {templates.map((item) => <div key={item.id} className="legacy-tools-pbi-template"><strong>{item.name}</strong><pre className="legacy-tools-pbi-template-dax">{item.dax_template}</pre><Button size="sm" variant="danger" onClick={() => setTemplateRemoving(item)}>{t("remove")}</Button></div>)}
      <Field id="powerbi-template-name" label={t("template_name")}><input id="powerbi-template-name" className="ui-input" value={templateName} onChange={(event) => setTemplateName(event.target.value)} /></Field>
      <Field id="powerbi-template-dax" label="DAX"><textarea id="powerbi-template-dax" className="ui-input" rows={4} value={templateDax} onChange={(event) => setTemplateDax(event.target.value)} placeholder="EVALUATE ..." /></Field>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button variant="primary" disabled={busy || !templateName.trim() || !templateDax.trim()} onClick={() => void addTemplate()}>{t("add_template")}</Button>
    </Dialog> : null}
    {removing ? <ConfirmDialog title={t("delete_title", { name: removing.display_name })} description={t("delete_description")} confirmLabel={t("delete")} cancelLabel={t("cancel")} busy={busy} onCancel={() => setRemoving(null)} onConfirm={() => void remove()} /> : null}
    {templateRemoving ? <ConfirmDialog title={t("remove_template_title", { name: templateRemoving.name })} description={t("remove_template_description")} confirmLabel={t("remove")} cancelLabel={t("cancel")} busy={busy} onCancel={() => setTemplateRemoving(null)} onConfirm={() => void removeTemplate()} /> : null}
  </>;
}

type PowerBiErrors = Partial<Record<"name" | "tenant_id" | "client_id" | "client_secret", string>>;

/** Add or edit one Power BI connection. Save always tests first, so the primary is 测试并保存. */
function PowerBiDialog({ tool, busy, error, onClose, onSave }: {
  tool: TeamBuiltinTool | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (form: PowerBiToolInput) => void;
}) {
  const t = useTranslations("powerbi_tool");
  const initial: PowerBiToolInput = tool
    ? { name: tool.name, tenant_id: tool.tenant_id ?? "", client_id: tool.client_id ?? "", client_secret: "", workspace_id: tool.workspace_id ?? "", dataset_id: tool.dataset_id ?? "" }
    : empty;
  const [form, setForm] = useState<PowerBiToolInput>(initial);
  const [replacing, setReplacing] = useState(false);
  const [errors, setErrors] = useState<PowerBiErrors>({});
  const needsSecret = !tool || replacing;
  const TEXT_FIELDS = ["name", "tenant_id", "client_id", "client_secret", "workspace_id", "dataset_id"] as const;
  const dirty = TEXT_FIELDS.some((key) => String(form[key] ?? "").trim() !== String(initial[key] ?? "").trim());
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onClose);

  function setField(key: keyof PowerBiToolInput, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => (current[key as keyof PowerBiErrors] ? { ...current, [key]: undefined } : current));
  }

  function submit() {
    const next: PowerBiErrors = {};
    if (!form.name.trim()) next.name = t("name_required");
    if (!form.tenant_id.trim()) next.tenant_id = t("tenant_required");
    if (!form.client_id.trim()) next.client_id = t("client_required");
    if (needsSecret && !(form.client_secret ?? "").trim()) next.client_secret = t("secret_required");
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      focusFirstInvalid();
      return;
    }
    onSave({
      name: form.name.trim(),
      tenant_id: form.tenant_id.trim(),
      client_id: form.client_id.trim(),
      client_secret: needsSecret ? (form.client_secret ?? "").trim() : "",
      workspace_id: (form.workspace_id ?? "").trim(),
      dataset_id: (form.dataset_id ?? "").trim(),
    });
  }

  return <>
    <Dialog
      title={tool ? t("edit_title") : t("add_title")}
      onClose={requestClose}
      busy={busy}
      footer={<>
        <Button onClick={requestClose} disabled={busy}>{t("cancel")}</Button>
        <Button variant="primary" onClick={submit} loading={busy}>{t("verify_save")}</Button>
      </>}
    >
      <p className="legacy-tools-dialog-lead">{t("intro")}</p>
      <Field id="powerbi-tool-name" label={t("connection_name")} error={errors.name}>
        <Input name="powerbi_name" value={form.name} maxLength={60} onValueChange={(value) => setField("name", value)} />
      </Field>
      <Field id="powerbi-tool-tenant" label="Tenant ID" error={errors.tenant_id}>
        <Input name="powerbi_tenant_id" mono value={form.tenant_id} onValueChange={(value) => setField("tenant_id", value)} />
      </Field>
      <Field id="powerbi-tool-client" label="Client ID" error={errors.client_id}>
        <Input name="powerbi_client_id" mono value={form.client_id} onValueChange={(value) => setField("client_id", value)} />
      </Field>
      <Field id="powerbi-tool-secret" label="Client secret" hint={t("secret_note")} error={errors.client_secret}>
        <SecretInput
          name="powerbi_client_secret"
          value={form.client_secret ?? ""}
          onValueChange={(value) => setField("client_secret", value)}
          saved={tool ? { hint: tool.key_hint ? t("secret_hint_last4", { hint: tool.key_hint }) : undefined } : null}
          replacing={replacing}
          onReplacingChange={(next) => { setReplacing(next); setErrors((current) => ({ ...current, client_secret: undefined })); }}
          disabled={busy}
        />
      </Field>
      <Field id="powerbi-tool-workspace" label={t("workspace_id_optional")} marker="optional">
        <Input name="powerbi_workspace_id" mono value={form.workspace_id ?? ""} onValueChange={(value) => setField("workspace_id", value)} />
      </Field>
      <Field id="powerbi-tool-dataset" label={t("dataset_id_optional")} marker="optional" hint={t("ids_note")}>
        <Input name="powerbi_dataset_id" mono value={form.dataset_id ?? ""} onValueChange={(value) => setField("dataset_id", value)} />
      </Field>
      {error ? <Notice tone="error" className="legacy-tools-dialog-error">{error}</Notice> : null}
    </Dialog>
    {guardDialog}
  </>;
}
