"use client";

/**
 * One built-in Agent's configuration page, `/agents/manage/builtin/<name>/` in My Agents (IA P3 B1; first shipped in
 * Team settings with the Agent release bar switch, capability picker design §4 S5). It replaces the configuration
 * dialog of the built-in Agent list.
 *
 * The page edits the same team override as the dialog, with the same rules:
 *   - the draft starts from the RAW `override`, never the effective values (the effective description is sanitized);
 *   - empty means "follow the system default" (null), so fields carry no optional markers;
 *   - PUT is the full target state with the row's ETag; fields the manifest does not allow are never sent.
 * Tools are read-only and grouped by the built-in Plugin they belong to; Skills are chosen from the authoring
 * catalog's team-wide Skills, added through the shared capability picker with only its 技能 tab.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus } from "lucide-react";

import { agentKeyFor, useBuiltinAgentLabel } from "@/components/chat/step-list/agent-meta";
import { CapabilityPicker, pickerSkillFromAuthoring } from "@/components/agents/capability-picker";
import {
  MAX_DESCRIPTION,
  MAX_DISPLAY_NAME,
  MAX_PROMPT_APPEND,
  MODEL_OPTIONS,
  PRIMARY_CAPABILITY_OPTIONS,
  allowsOverride,
  builtinName,
  draftFrom,
  overrideBodyFromDraft,
  useBuiltinEnablementWrites,
  useModelTierLabel,
  type DraftState,
} from "@/components/settings/builtin-subagents-section";
import { builtinToolGroups, teamWideSkills, visibleBuiltinTools } from "@/components/settings/builtin-subagent-tools";
import { SettingsPluginsSection } from "@/components/settings/settings-plugins-section";
import { SettingsHeaderHost, useSettingsHeaderSlot } from "@/components/shell/settings-header-slot";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { BackLink } from "@/components/ui/back-link";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input, Select, Textarea } from "@/components/ui/input";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SaveBar } from "@/components/ui/save-bar";
import { EmptyState } from "@/components/ui/state-block";
import { usePageLeaveGuard } from "@/components/ui/use-dirty-close";
import { agentManagementHref } from "@/lib/agent-navigation";
import { getAgentAuthoringCatalog, type AgentAuthoringCatalog, type AgentAuthoringSkill } from "@/lib/agents-api";
import {
  knownTeamSubagentErrorMessage,
  listBuiltinSubagents,
  putBuiltinSubagentOverride,
  TeamSubagentApiError,
  type BuiltinOverrideField,
  type BuiltinSubagent,
} from "@/lib/team-subagents-api";
import { authoringSkillDescription, authoringSkillTitle } from "@/lib/skills-meta";
import { toast } from "@/lib/use-toast";
import { withHttpFailureReason } from "@/lib/user-facing-error";

import styles from "./builtin-subagent-page.module.css";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; error: unknown }
  | { kind: "missing" }
  | { kind: "ready"; item: BuiltinSubagent; manageable: boolean };

/** Fields the page shows that a save failure can point at. */
type PageField = Exclude<BuiltinOverrideField, "enabled">;
const PAGE_FIELDS: readonly PageField[] = ["display_name", "description", "skills", "primary_capability", "model", "prompt_append"];

/** Server codes that name one field even when the response carries no `details.field`. */
const CODE_FIELDS: Readonly<Record<string, PageField>> = {
  display_name_unavailable: "display_name",
  builtin_display_name_too_long: "display_name",
  builtin_description_too_long: "description",
  builtin_description_hijack_rejected: "description",
  builtin_prompt_append_too_long: "prompt_append",
  builtin_model_not_allowed: "model",
  builtin_primary_capability_invalid: "primary_capability",
  builtin_primary_capability_unproven: "primary_capability",
};

/** Rejections the person can fix by rewording, explained in their words instead of the server's. */
const CODE_MESSAGES: Readonly<Record<string, "error_description_hijack" | "error_prompt_security" | "error_listing_safety">> = {
  builtin_description_hijack_rejected: "error_description_hijack",
  builtin_prompt_security_rejected: "error_prompt_security",
  builtin_listing_safety_rejected: "error_listing_safety",
};

const FIELD_IDS: Readonly<Record<PageField, string>> = {
  display_name: "bsa-page-display-name",
  description: "bsa-page-description",
  skills: "bsa-page-skills",
  primary_capability: "bsa-page-primary-capability",
  model: "bsa-page-model",
  prompt_append: "bsa-page-prompt-append",
};

function errorCode(error: unknown): string | undefined {
  return error instanceof TeamSubagentApiError ? error.code : undefined;
}

/** The field a rejected save names: `detail.error.details.field`, or the field its code is about. */
function failedField(error: unknown): PageField | null {
  const cause = typeof error === "object" && error !== null ? (error as { cause?: { details?: Record<string, unknown> } }).cause : undefined;
  const named = cause?.details?.field;
  if (typeof named === "string" && (PAGE_FIELDS as readonly string[]).includes(named)) return named as PageField;
  const code = errorCode(error);
  return code ? CODE_FIELDS[code] ?? null : null;
}

/**
 * Loads the team's built-in Agents and finds one by name. Returns the page title, kept in every state (loading,
 * failed, unknown name), and the body for that state; `listHref` is the list an unknown name returns to.
 */
function useBuiltinSubagentPage(name: string, listHref: string): { title: string; body: ReactNode } {
  const t = useTranslations("settings.subagents");
  const tp = useTranslations("settings.subagents.builtin_page");
  const common = useTranslations("common");
  const agentLabels = useBuiltinAgentLabel();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [loadTick, setLoadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ kind: "loading" });
    listBuiltinSubagents()
      .then((result) => {
        if (!alive) return;
        const item = result.items.find((candidate) => candidate.name === name);
        setState(item ? { kind: "ready", item, manageable: result.manageable } : { kind: "missing" });
      })
      .catch((error: unknown) => {
        if (alive) setState({ kind: "error", error });
      });
    return () => {
      alive = false;
    };
  }, [loadTick, name]);

  const onItemChanged = useCallback((next: BuiltinSubagent) => {
    setState((current) => (current.kind === "ready" ? { ...current, item: next } : current));
  }, []);
  const onItemRemoved = useCallback(() => setState({ kind: "missing" }), []);

  // The head keeps one title from the first frame: the Agent's localized name, or the list's name for an unknown one.
  const key = agentKeyFor(name);
  const title = state.kind === "ready"
    ? builtinName(state.item, agentLabels)
    : key === "generic" ? t("tab_builtin") : agentLabels(key);

  let body: ReactNode;
  if (state.kind === "loading") {
    body = <LoadingSkeleton variant="form" label={t("loading")} />;
  } else if (state.kind === "error") {
    body = (
      <EmptyState
        kind="error"
        title={tp("load_failed_title")}
        body={withHttpFailureReason(tp("load_failed"), state.error, { read: true })}
        primaryAction={{ label: common("retry"), onClick: () => setLoadTick((tick) => tick + 1) }}
        data-testid="builtin-page-load-failed"
      />
    );
  } else if (state.kind === "missing") {
    body = (
      <EmptyState
        kind="empty"
        title={tp("not_found_title")}
        body={tp("not_found_body")}
        primaryAction={{ label: tp("back_to_list"), href: listHref }}
        data-testid="builtin-page-not-found"
      />
    );
  } else {
    body = (
      <BuiltinSubagentEditor
        item={state.item}
        manageable={state.manageable}
        onItemChanged={onItemChanged}
        onItemRemoved={onItemRemoved}
      />
    );
  }
  return { title, body };
}

/**
 * One built-in Agent's page in My Agents › 内置智能体, `/agents/manage/builtin/<name>/` (IA P3 B1). It replaces the
 * tab's list the way `?agent_id=` replaces it with a custom Agent's page; the head's crumb returns to the list, and
 * the save bar sits at the bottom of the page (there is no settings shell slot here).
 */
export function BuiltinAgentPage({ name }: { name: string }) {
  const t = useTranslations("settings.subagents");
  const listHref = agentManagementHref("builtin");
  const { title, body } = useBuiltinSubagentPage(name, listHref);
  return (
    <div className="am-page am-release-page" data-testid="builtin-agent-page">
      <SettingsHeaderHost header={<SettingsPageHeader title={title} />} crumb={<BackLink href={listHref} label={t("tab_builtin")} />}>
        {body}
      </SettingsHeaderHost>
    </div>
  );
}

function BuiltinSubagentEditor({
  item,
  manageable,
  onItemChanged,
  onItemRemoved,
}: {
  item: BuiltinSubagent;
  manageable: boolean;
  onItemChanged: (next: BuiltinSubagent) => void;
  onItemRemoved: () => void;
}) {
  const t = useTranslations("settings.subagents.builtin");
  const tp = useTranslations("settings.subagents.builtin_page");
  const common = useTranslations("common");
  const locale = useLocale();
  const agentLabels = useBuiltinAgentLabel();
  const tierLabel = useModelTierLabel();
  const [draft, setDraft] = useState<DraftState>(() => draftFrom(item));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PageField, string>>>({});
  const savingRef = useRef(false); // State disables the button next render; a same-tick double click would pass.
  const [catalog, setCatalog] = useState<AgentAuthoringCatalog | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogTick, setCatalogTick] = useState(0);
  const [chooserOpen, setChooserOpen] = useState(false);
  const chooserTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);

  const allows = (field: BuiltinOverrideField) => allowsOverride(item, field);
  const editable = manageable;
  const dirty = editable && JSON.stringify(draft) !== JSON.stringify(draftFrom(item));
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const leaveGuard = usePageLeaveGuard(dirty && !saving);

  useEffect(() => {
    let alive = true;
    setCatalogFailed(false);
    getAgentAuthoringCatalog()
      .then((next) => {
        if (alive) setCatalog(next);
      })
      .catch(() => {
        if (alive) setCatalogFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [catalogTick]);

  // Enablement and Restore defaults write straight away; an unsaved draft stays as it is.
  const onStateWritten = useCallback((next: BuiltinSubagent) => {
    onItemChanged(next);
    if (!dirtyRef.current) setDraft(draftFrom(next));
  }, [onItemChanged]);
  const writes = useBuiltinEnablementWrites({ onItemChanged: onStateWritten, onItemRemoved, returnFocusRef: menuTriggerRef });

  const changed = item.overridden_fields.length > 0;
  const name = builtinName(item, agentLabels);
  const menuActions = editable
    ? [
        ...(allows("enabled")
          ? [
              item.enabled
                ? { id: "disable", label: t("action_disable"), onSelect: () => writes.toggle(item), disabled: saving }
                : { id: "enable", label: t("action_enable"), onSelect: () => writes.toggle(item), disabled: saving },
            ]
          : []),
        ...(changed
          ? [{
              id: "reset",
              label: t("action_reset"),
              onSelect: () => writes.reset(item),
              // Restore defaults replaces the form with the defaults; an unsaved draft would be lost.
              disabled: dirty || saving,
              disabledReason: dirty ? tp("reset_needs_clean") : undefined,
            }]
          : []),
      ]
    : [];
  useSettingsHeaderSlot({
    description: tp("intro"),
    meta: !item.enabled || changed ? (
      <>
        {item.enabled ? null : <Badge tone="neutral" size="sm">{t("badge_disabled")}</Badge>}
        {changed ? <Badge tone="neutral" size="sm">{t("badge_changed")}</Badge> : null}
      </>
    ) : null,
    actions: menuActions.length > 0 ? (
      <RowActionsMenu
        label={t("more_actions_for", { name })}
        busy={writes.busy}
        actions={menuActions}
        triggerRef={menuTriggerRef}
      />
    ) : null,
  });

  const clearFieldError = (field: PageField) =>
    setFieldErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  const update = <K extends keyof DraftState>(field: K, value: DraftState[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
    clearFieldError(field as PageField);
  };

  const fieldLabel = (field: PageField): string => ({
    display_name: t("field_display_name"),
    description: tp("field_description"),
    skills: tp("skills_title"),
    primary_capability: t("field_primary_capability"),
    model: t("field_model"),
    prompt_append: t("field_prompt_append"),
  })[field];

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    setFieldErrors({});
    try {
      const next = await putBuiltinSubagentOverride(item.name, overrideBodyFromDraft(item, draft), item.etag);
      onItemChanged(next);
      setDraft(draftFrom(next));
      toast({ kind: "success", text: common("saved") });
    } catch (error) {
      const code = errorCode(error);
      if (code === "builtin_subagent_removed") {
        onItemRemoved();
        return;
      }
      if (code === "builtin_override_version_conflict") {
        // Load the latest version so the next save carries its ETag; the draft stays for the person to retry.
        try {
          const latest = (await listBuiltinSubagents()).items.find((candidate) => candidate.name === item.name);
          if (latest) onItemChanged(latest);
        } catch {
          // The message below still says what happened; the next save reports a fresh failure if any.
        }
      }
      const messageKey = code ? CODE_MESSAGES[code] : undefined;
      const message = messageKey
        ? tp(messageKey)
        : knownTeamSubagentErrorMessage(error) ?? withHttpFailureReason(t("save_failed"), error);
      const field = failedField(error);
      if (field) {
        setFieldErrors({ [field]: message });
        setSaveError(common("fields_need_fix", { count: 1, fields: fieldLabel(field) }));
        focusFirstInvalid();
      } else {
        setSaveError(message);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const discard = () => {
    setDraft(draftFrom(item));
    setSaveError(null);
    setFieldErrors({});
  };

  const writeError = writes.error
    ? knownTeamSubagentErrorMessage(writes.error) ?? withHttpFailureReason(tp("state_change_failed"), writes.error)
    : null;

  return (
    <div className={styles.page}>
      {writeError ? <Notice tone="error">{writeError}</Notice> : null}
      {!editable ? <Notice tone="info" announce="off">{tp("read_only")}</Notice> : null}

      {allows("display_name") || allows("description") ? (
        <section className="ui-group" aria-labelledby="bsa-page-identity">
          <div className="ui-group-head">
            <h2 id="bsa-page-identity" className="ui-group-title">{t("section_identity")}</h2>
          </div>
          <div className="ui-group-card">
            {allows("display_name") ? (
              editable ? (
                <Field id={FIELD_IDS.display_name} label={t("field_display_name")} hint={tp("hint_display_name")} error={fieldErrors.display_name}>
                  <Input
                    value={draft.display_name}
                    maxLength={MAX_DISPLAY_NAME}
                    placeholder={builtinName({ ...item, override: null, overridden_fields: [] }, agentLabels)}
                    onValueChange={(value) => update("display_name", value)}
                  />
                </Field>
              ) : (
                <Field id={FIELD_IDS.display_name} label={t("field_display_name")} readOnly={{}}>{name}</Field>
              )
            ) : null}
            {allows("description") ? (
              editable ? (
                <Field
                  id={FIELD_IDS.description}
                  label={tp("field_description")}
                  hint={tp("hint_description", { max: MAX_DESCRIPTION })}
                  error={fieldErrors.description}
                >
                  <Textarea
                    value={draft.description}
                    maxLength={MAX_DESCRIPTION}
                    rows={3}
                    // The system text is model-facing; the placeholder only says what an empty field means.
                    placeholder={t("placeholder_description")}
                    onValueChange={(value) => update("description", value)}
                  />
                </Field>
              ) : (
                <Field id={FIELD_IDS.description} label={tp("field_description")} readOnly={{}}>
                  {item.override?.description || tp("follows_default")}
                </Field>
              )
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="ui-group" aria-labelledby="bsa-page-uses">
        <div className="ui-group-head">
          <h2 id="bsa-page-uses" className="ui-group-title">{tp("section_uses")}</h2>
        </div>
        <ToolsBlock item={item} catalog={catalog} catalogFailed={catalogFailed} locale={locale} onRetry={() => setCatalogTick((tick) => tick + 1)} />
        {allows("skills") ? (
          <SkillsBlock
            skills={draft.skills}
            catalog={catalog}
            catalogFailed={catalogFailed}
            locale={locale}
            editable={editable}
            error={fieldErrors.skills}
            addRef={chooserTriggerRef}
            onAdd={() => setChooserOpen(true)}
            onRemove={(skill) => update("skills", draft.skills.filter((selected) => selected !== skill))}
            onRetry={() => setCatalogTick((tick) => tick + 1)}
          />
        ) : null}
      </section>

      {/* The settings assistant's Plugins decide which settings forms this Agent may open (plugins page S5). */}
      {item.name === "configuration-agent" ? <SettingsPluginsSection /> : null}

      {allows("primary_capability") || allows("model") ? (
        <ExecutionSection
          item={item}
          draft={draft}
          editable={editable}
          errors={fieldErrors}
          tierLabel={tierLabel}
          onChange={update}
        />
      ) : null}

      {allows("prompt_append") ? (
        <section className="ui-group" aria-labelledby="bsa-page-guidance">
          <div className="ui-group-head">
            <h2 id="bsa-page-guidance" className="ui-group-title">{tp("section_guidance")}</h2>
          </div>
          <div className="ui-group-card">
            {editable ? (
              <Field id={FIELD_IDS.prompt_append} label={t("field_prompt_append")} hint={tp("hint_prompt_append")} error={fieldErrors.prompt_append}>
                <Textarea
                  value={draft.prompt_append}
                  maxLength={MAX_PROMPT_APPEND}
                  rows={5}
                  onValueChange={(value) => update("prompt_append", value)}
                />
              </Field>
            ) : (
              <Field id={FIELD_IDS.prompt_append} label={t("field_prompt_append")} readOnly={{}}>
                {item.override?.prompt_append || tp("follows_default")}
              </Field>
            )}
          </div>
        </section>
      ) : null}

      <section className="ui-group" aria-labelledby="bsa-page-details">
        <div className="ui-group-head">
          <h2 id="bsa-page-details" className="ui-group-title">{t("detail_section")}</h2>
        </div>
        <div className="ui-group-card">
          <Field id="bsa-page-detail-model" label={t("detail_model")} readOnly={{}}>
            {/* The model the tier resolves to for this team, with the tier as secondary text; the tier alone when unknown. */}
            {item.model_display_name?.trim() ? (
              <>
                {item.model_display_name}
                <span className={styles.secondary}>{tierLabel(item.model)}</span>
              </>
            ) : tierLabel(item.model)}
          </Field>
          <Field
            id="bsa-page-detail-identifier"
            label={t("detail_identifier")}
            readOnly={{
              mono: true,
              actions: (
                <CopyButton
                  text={item.name}
                  label={t("copy_identifier")}
                  copiedLabel={t("identifier_copied")}
                  fallbackPrompt={tp("copy_identifier_prompt")}
                  size="sm"
                  variant="ghost"
                />
              ),
            }}
          >
            {item.name}
          </Field>
        </div>
      </section>

      {editable ? (
        <SaveBar
          dirty={dirty}
          saving={saving}
          failed={Boolean(saveError)}
          message={saveError ?? undefined}
          onSave={() => void save()}
          onDiscard={discard}
        />
      ) : null}
      {chooserOpen && catalog ? (
        // Capability design Q1: the same picker as the Agent workbench, Skills only and team-wide only. It only adds;
        // removing stays on the page's rows. While the catalog loads it opens once it arrives; a failed catalog is
        // explained (with Retry) in the Skills block.
        <CapabilityPicker
          tabs={["skills"]}
          plugins={[]}
          builtinTools={[]}
          connections={[]}
          skills={teamWideSkills(catalog.skills).map((skill) => pickerSkillFromAuthoring(skill, locale))}
          selected={{ pluginIds: new Set(), toolRefs: new Set(), connectionIds: new Set(), skillNames: new Set(draft.skills) }}
          manageLinks={{ skills: "/skills/" }}
          onConfirm={(staged) => update("skills", [...new Set([...draft.skills, ...staged.skillNames])])}
          onClose={() => {
            setChooserOpen(false);
            chooserTriggerRef.current?.focus();
          }}
        />
      ) : null}
      {writes.confirmDialog}
      {leaveGuard}
    </div>
  );
}

/** Read-only Tools, one line per built-in Plugin: 「插件 数据分析 里的：…」, then the Tools in no Plugin. */
function ToolsBlock({
  item,
  catalog,
  catalogFailed,
  locale,
  onRetry,
}: {
  item: BuiltinSubagent;
  catalog: AgentAuthoringCatalog | null;
  catalogFailed: boolean;
  locale: string;
  onRetry: () => void;
}) {
  const tp = useTranslations("settings.subagents.builtin_page");
  const common = useTranslations("common");
  const tools = visibleBuiltinTools(item.tools);
  // An older server sends no Tool list: say nothing rather than claim the Agent has none.
  if (tools === null) return null;
  const groups = builtinToolGroups(tools, catalogFailed ? null : catalog, locale);
  const separator = common("list_separator");
  return (
    <div className={styles.block}>
      <h3 className={styles.blockTitle}>
        {tp("tools_title")} <span className={styles.count}>{tools.length}</span>
      </h3>
      {catalogFailed ? (
        <Banner
          tone="warning"
          layout="inline"
          className={styles.blockNotice}
          actions={<Button size="sm" variant="secondary" onClick={onRetry}>{common("retry")}</Button>}
        >
          {tp("tools_catalog_failed")}
        </Banner>
      ) : null}
      <div className="ui-group-card">
        {tools.length === 0 ? (
          <p className={styles.empty}>{tp("tools_empty")}</p>
        ) : catalog === null ? (
          // Until the Plugin groups load (or when they cannot), the Tools are one plain line of names.
          <p className={styles.line} aria-busy={!catalogFailed || undefined}>{groups.flatMap((group) => group.tools.map((tool) => tool.name)).join(separator)}</p>
        ) : (
          <ul className={styles.lines} aria-label={tp("tools_title")}>
            {groups.map((group) => {
              const names = group.tools.map((tool) => tool.name).join(separator);
              return (
                <li key={group.key} className={styles.line}>
                  {group.plugin ? tp("tools_group_plugin", { plugin: group.plugin, tools: names }) : tp("tools_group_none", { tools: names })}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="ui-group-footnote">{tp("tools_hint")}</p>
    </div>
  );
}

/** Selected Skills as rows with 移除; 添加技能 opens the chooser. Names unknown to the catalog stay removable. */
function SkillsBlock({
  skills,
  catalog,
  catalogFailed,
  locale,
  editable,
  error,
  addRef,
  onAdd,
  onRemove,
  onRetry,
}: {
  skills: string[];
  catalog: AgentAuthoringCatalog | null;
  catalogFailed: boolean;
  locale: string;
  editable: boolean;
  error?: string;
  addRef: RefObject<HTMLButtonElement | null>;
  onAdd: () => void;
  onRemove: (name: string) => void;
  onRetry: () => void;
}) {
  const tp = useTranslations("settings.subagents.builtin_page");
  const common = useTranslations("common");
  const byName = useMemo(() => new Map((catalog?.skills ?? []).map((skill) => [skill.name, skill])), [catalog]);
  return (
    <div className={styles.block} id={FIELD_IDS.skills}>
      <div className={styles.blockHead}>
        <h3 className={styles.blockTitle}>
          {tp("skills_title")} <span className={styles.count}>{skills.length}</span>
        </h3>
        {editable ? (
          <Button ref={addRef} size="sm" variant="secondary" icon={Plus} onClick={onAdd}>
            {tp("skills_add")}
          </Button>
        ) : null}
      </div>
      {catalogFailed ? (
        <Banner
          tone="warning"
          layout="inline"
          className={styles.blockNotice}
          actions={<Button size="sm" variant="secondary" onClick={onRetry}>{common("retry")}</Button>}
        >
          {tp("skills_catalog_failed")}
        </Banner>
      ) : null}
      <div className="ui-group-card">
        {skills.length === 0 ? (
          <p className={styles.empty}>{tp("skills_empty")}</p>
        ) : (
          <ul className={styles.rows} aria-label={tp("skills_title")} aria-busy={(catalog === null && !catalogFailed) || undefined}>
            {skills.map((skillName) => (
              <SkillRow
                key={skillName}
                name={skillName}
                skill={byName.get(skillName) ?? null}
                // While the catalog loads every name is still unresolved; only a loaded catalog can say a Skill is gone.
                missing={catalog !== null && !byName.has(skillName)}
                locale={locale}
                editable={editable}
                onRemove={() => onRemove(skillName)}
              />
            ))}
          </ul>
        )}
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <p className="ui-group-footnote">{tp("skills_hint")}</p>
    </div>
  );
}

function SkillRow({
  name,
  skill,
  missing,
  locale,
  editable,
  onRemove,
}: {
  name: string;
  skill: AgentAuthoringSkill | null;
  missing: boolean;
  locale: string;
  editable: boolean;
  onRemove: () => void;
}) {
  const tp = useTranslations("settings.subagents.builtin_page");
  const title = skill ? authoringSkillTitle(skill, locale) : name;
  const description = skill ? authoringSkillDescription(skill, locale) : missing ? tp("skill_missing") : "";
  return (
    <li className={styles.row}>
      <div className={styles.rowText}>
        <span className={styles.rowTitle}>
          <span className={skill ? undefined : styles.mono}>{title}</span>
          {skill ? (
            <Badge tone="neutral" size="sm">{skill.source_kind === "builtin" ? tp("source_builtin") : tp("source_team")}</Badge>
          ) : null}
        </span>
        {description ? <span className={styles.rowDescription}>{description}</span> : null}
      </div>
      {editable ? (
        <Button size="sm" variant="ghost" aria-label={tp("skill_remove_named", { name: title })} onClick={onRemove}>
          {tp("skill_remove")}
        </Button>
      ) : null}
    </li>
  );
}

function ExecutionSection({
  item,
  draft,
  editable,
  errors,
  tierLabel,
  onChange,
}: {
  item: BuiltinSubagent;
  draft: DraftState;
  editable: boolean;
  errors: Partial<Record<PageField, string>>;
  tierLabel: (tier: string | null | undefined) => string;
  onChange: <K extends keyof DraftState>(field: K, value: DraftState[K]) => void;
}) {
  const t = useTranslations("settings.subagents.builtin");
  const tp = useTranslations("settings.subagents.builtin_page");
  const allows = (field: BuiltinOverrideField) => allowsOverride(item, field);
  const supported = PRIMARY_CAPABILITY_OPTIONS.filter(
    (capability) => item.primary_capability_options?.includes(capability) ?? capability === item.defaults.primary_capability,
  );
  const unsupported = draft.primary_capability && !supported.some((value) => value === draft.primary_capability);
  const defaultCapability = PRIMARY_CAPABILITY_OPTIONS.find((capability) => capability === item.defaults.primary_capability);
  const defaultCapabilityLabel = defaultCapability
    ? t(`primary_capability_${defaultCapability}` as never)
    : item.defaults.primary_capability
      ? t("primary_capability_other")
      : "—";
  const capabilityLabel = (value: string) =>
    (PRIMARY_CAPABILITY_OPTIONS as readonly string[]).includes(value) ? t(`primary_capability_${value}` as never) : t("primary_capability_other");
  return (
    <section className="ui-group" aria-labelledby="bsa-page-execution">
      <div className="ui-group-head">
        <h2 id="bsa-page-execution" className="ui-group-title">{t("section_execution")}</h2>
      </div>
      <div className="ui-group-card">
        {allows("primary_capability") ? (
          editable ? (
            <Field id={FIELD_IDS.primary_capability} label={t("field_primary_capability")} hint={tp("hint_primary_capability")} error={errors.primary_capability}>
              <Select
                value={draft.primary_capability}
                onValueChange={(value) => onChange("primary_capability", value)}
                options={[
                  { value: "", label: t("primary_capability_default", { capability: defaultCapabilityLabel }) },
                  ...(unsupported ? [{ value: draft.primary_capability, label: t("primary_capability_unsupported"), disabled: true }] : []),
                  ...supported.map((capability) => ({ value: capability, label: t(`primary_capability_${capability}` as never) })),
                ]}
              />
            </Field>
          ) : (
            <Field id={FIELD_IDS.primary_capability} label={t("field_primary_capability")} readOnly={{}}>
              {draft.primary_capability ? capabilityLabel(draft.primary_capability) : t("primary_capability_default", { capability: defaultCapabilityLabel })}
            </Field>
          )
        ) : null}
        {allows("model") ? (
          editable ? (
            <Field id={FIELD_IDS.model} label={t("field_model")} hint={t("hint_model")} error={errors.model}>
              <Select
                value={draft.model}
                onValueChange={(value) => onChange("model", value)}
                options={[
                  { value: "", label: t("model_default", { model: tierLabel(item.defaults.model) }) },
                  ...MODEL_OPTIONS.map((model) => ({ value: model, label: tierLabel(model) })),
                ]}
              />
            </Field>
          ) : (
            <Field id={FIELD_IDS.model} label={t("field_model")} readOnly={{}}>
              {draft.model ? tierLabel(draft.model) : t("model_default", { model: tierLabel(item.defaults.model) })}
            </Field>
          )
        ) : null}
      </div>
    </section>
  );
}
