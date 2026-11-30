"use client";

import { useEffect, useState } from "react";
import { codedErrorMessage } from "@/lib/user-facing-error";
import { useTranslations } from "next-intl";
import { ShoppingBag } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SecretInput } from "@/components/ui/secret-input";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import {
  createShopifyTool,
  deleteShopifyTool,
  setShopifyEnabled,
  updateShopifyTool,
  type ShopifyToolInput,
  type TeamBuiltinTool,
} from "@/lib/team-builtin-tools-api";

const empty: ShopifyToolInput = { name: "", shop_domain: "", client_id: "", client_secret: "" };

// Coded Shopify failures carry localized catalog copy from the gateway; provider text never does.
const SHOPIFY_ERROR_CODES = ["shopify_", "capability_", "builtin_tool_"] as const;

export function ShopifyToolSection({
  tools,
  createRequest,
  onChanged,
}: {
  tools: TeamBuiltinTool[];
  createRequest: number;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("shopify_tool");
  const [editing, setEditing] = useState<TeamBuiltinTool | "new" | null>(null);
  const [removing, setRemoving] = useState<TeamBuiltinTool | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    setEditing(null);
    setError("");
  }

  useEffect(() => {
    if (createRequest > 0) {
      setError("");
      setEditing("new");
    }
  }, [createRequest]);

  function showError(cause: unknown) {
    const code = cause && typeof cause === "object" && "code" in cause ? String(cause.code) : "";
    setError(
      code === "shopify_connection_changed"
        ? t("changed")
        : code === "shopify_name_conflict" || code === "capability_name_conflict"
          ? t("name_conflict")
          : code === "shopify_scope_unavailable" || code === "shopify_access_denied"
            ? t("access_denied")
            : codedErrorMessage(cause, t("failed"), SHOPIFY_ERROR_CODES),
    );
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      showError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function save(form: ShopifyToolInput) {
    const target = editing;
    if (!target) return;
    await run(async () => {
      if (target === "new") await createShopifyTool(form);
      else
        await updateShopifyTool(target.id, {
          name: form.name,
          client_id: form.client_id,
          client_secret: form.client_secret || undefined,
          connection_revision: target.connection_revision!,
        });
      close();
      await onChanged();
    });
  }

  return (
    <>
      {tools.map((tool) => (
        <div key={tool.id} className={`legacy-tools-pbi-row${tool.status === "enabled" ? "" : " is-off"}`}>
          <ShoppingBag size={22} aria-hidden="true" />
          <div className="legacy-tools-pbi-main">
            <strong>{tool.display_name}</strong>
            <div className="legacy-tools-pbi-meta">
              {tool.shop_domain} · {t("operation_count", { count: tool.supported_tools.length })}
            </div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setEditing(tool);
              setError("");
            }}
          >
            {t("edit")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await setShopifyEnabled(tool.id, tool.status !== "enabled", tool.connection_revision!);
                await onChanged();
              })
            }
          >
            {tool.status === "enabled" ? t("disable") : t("enable")}
          </Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => setRemoving(tool)}>
            {t("delete")}
          </Button>
        </div>
      ))}
      {error && !editing ? <Notice tone="error">{error}</Notice> : null}
      {editing ? (
        <ShopifyDialog
          tool={editing === "new" ? null : editing}
          busy={busy}
          error={error}
          onClose={close}
          onSave={(form) => void save(form)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={t("delete_title", { name: removing.display_name })}
          description={t("delete_note")}
          confirmLabel={t("delete")}
          cancelLabel={t("cancel")}
          busy={busy}
          onCancel={() => setRemoving(null)}
          onConfirm={() =>
            void run(async () => {
              await deleteShopifyTool(removing.id);
              setRemoving(null);
              await onChanged();
            })
          }
        />
      ) : null}
    </>
  );
}

type ShopifyErrors = Partial<Record<"name" | "shop_domain" | "client_id" | "client_secret", string>>;

/** Add or edit one Shopify connection. Save always tests the shop first, so the primary is 测试并保存. */
function ShopifyDialog({ tool, busy, error, onClose, onSave }: {
  tool: TeamBuiltinTool | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (form: ShopifyToolInput) => void;
}) {
  const t = useTranslations("shopify_tool");
  const initial: ShopifyToolInput = tool
    ? { name: tool.name, shop_domain: tool.shop_domain ?? "", client_id: tool.client_id ?? "", client_secret: "" }
    : empty;
  const [form, setForm] = useState<ShopifyToolInput>(initial);
  const [replacing, setReplacing] = useState(false);
  const [errors, setErrors] = useState<ShopifyErrors>({});
  const needsSecret = !tool || replacing;
  const dirty = (["name", "shop_domain", "client_id", "client_secret"] as const).some((key) => form[key].trim() !== initial[key].trim());
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onClose);

  function setField(key: keyof ShopifyErrors, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
  }

  function submit() {
    const next: ShopifyErrors = {};
    if (!form.name.trim()) next.name = t("name_required");
    if (!tool && !form.shop_domain.trim()) next.shop_domain = t("domain_required");
    if (!form.client_id.trim()) next.client_id = t("client_required");
    if (needsSecret && !form.client_secret.trim()) next.client_secret = t("secret_required");
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      focusFirstInvalid();
      return;
    }
    onSave({ name: form.name.trim(), shop_domain: form.shop_domain.trim(), client_id: form.client_id.trim(), client_secret: needsSecret ? form.client_secret.trim() : "" });
  }

  return (
    <>
      <Dialog
        title={tool ? t("edit_title") : t("add_title")}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <Button disabled={busy} onClick={requestClose}>
              {t("cancel")}
            </Button>
            <Button variant="primary" loading={busy} onClick={submit}>
              {t("verify_save")}
            </Button>
          </>
        }
      >
        <p className="legacy-tools-dialog-lead">{t("intro")}</p>
        <Field id="shopify-name" label={t("name")} error={errors.name}>
          <Input name="shopify_name" value={form.name} maxLength={60} onValueChange={(value) => setField("name", value)} />
        </Field>
        {tool ? (
          <Field id="shopify-shop_domain" label={t("shop_domain")} readOnly={{ reason: t("shop_domain_locked") }}>
            <span className="bh-mono">{tool.shop_domain}</span>
          </Field>
        ) : (
          <Field id="shopify-shop_domain" label={t("shop_domain")} error={errors.shop_domain}>
            <Input name="shopify_shop_domain" mono value={form.shop_domain} maxLength={128} placeholder="store.myshopify.com" onValueChange={(value) => setField("shop_domain", value)} />
          </Field>
        )}
        <Field id="shopify-client_id" label={t("client_id")} error={errors.client_id}>
          <Input name="shopify_client_id" mono value={form.client_id} maxLength={128} onValueChange={(value) => setField("client_id", value)} />
        </Field>
        <Field id="shopify-client_secret" label={t("client_secret")} hint={t("secret_note")} error={errors.client_secret}>
          <SecretInput
            name="shopify_client_secret"
            value={form.client_secret}
            onValueChange={(value) => setField("client_secret", value)}
            saved={tool ? {} : null}
            replacing={replacing}
            onReplacingChange={(next) => { setReplacing(next); setErrors((current) => ({ ...current, client_secret: undefined })); }}
            disabled={busy}
          />
        </Field>
        <p className="legacy-tools-pbi-note">{t("app_note")}</p>
        {error ? <Notice tone="error" className="legacy-tools-dialog-error">{error}</Notice> : null}
      </Dialog>
      {guardDialog}
    </>
  );
}
