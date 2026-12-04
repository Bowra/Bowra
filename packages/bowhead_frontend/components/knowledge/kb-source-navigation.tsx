"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiError } from "@/lib/api-client";
import { randomUuid } from "@/lib/random-id";
import type { KbFileDTO } from "@/lib/kb-api";
import { fetchSourceNavigation, findSourceCategories, generateSourceDescription, saveSourceCategory, saveSourceNavigation, type SourceCategory, type SourceNavigation } from "@/lib/kb-source-navigation-api";

const MAX_LABELS = 8;

/**
 * Source navigation in the file reader's Details tab. File management owns editing; displayed Matrix text is never
 * copied into a manual draft. Categories are one tag field: typing lists matching categories (with the parent) and
 * "Create category …" when no name in the file's scope matches; adding or removing one saves at once. Rename, aliases
 * and parent live in Manage categories…. The manual description saves when the field is left.
 */
export function KbSourceNavigation({ file, onDirtyChange, onBusyChange, readOnly = false }: { file: KbFileDTO; readOnly?: boolean; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void }) {
  const t = useTranslations("sourceNavigation");
  const [data, setData] = useState<SourceNavigation | null>(null);
  const [text, setText] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<SourceCategory | "new" | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<SourceCategory[]>([]);
  const [managing, setManaging] = useState(false);
  const [saved, setSaved] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const uid = useId();
  const [categoryName, setCategoryName] = useState("");
  const [aliases, setAliases] = useState("");
  const [parent, setParent] = useState("");
  const baseline = useRef<SourceNavigation | null>(null);
  const epoch = useRef(0);
  const actionId = useRef<string | null>(null);
  const manual = baseline.current?.description_kind === "manual" ? baseline.current.description : "";
  const dirty = text !== manual;
  useEffect(() => { onDirtyChange?.(dirty || category !== null); return () => onDirtyChange?.(false); }, [dirty, category, onDirtyChange]);
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  useEffect(() => {
    if (!dirty && category === null) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, category]);
  const canEdit = Boolean(data?.can_edit && !readOnly);
  const generating = Boolean(data?.description_job && ["pending", "claimed", "dispatching"].includes(data.description_job.state));

  const adopt = (value: SourceNavigation) => {
    if (actionId.current && value.description_job?.action_id === actionId.current && ["ready", "failed", "superseded"].includes(value.description_job.state)) actionId.current = null;
    if (baseline.current && (baseline.current.source_version !== value.source_version || baseline.current.generation_id !== value.generation_id || baseline.current.navigation_revision !== value.navigation_revision || baseline.current.generation_model !== value.generation_model)) actionId.current = null;
    baseline.current = value;
    setData(value);
    setText(value.description_kind === "manual" ? value.description : "");
    setLabels(value.categories.map((item) => item.id));
  };
  const advice = (code: string) => code === "knowledge_description_credit_unavailable" ? "job_credit" : code === "output_invalid" ? "job_output_invalid" : ["outcome_unknown", "prior_outcome_unknown"].includes(code) ? "outcome_unknown" : code === "knowledge_generation_unverified" || code === "knowledge_description_source_unavailable" || code === "source_unavailable" ? "job_source" : code === "knowledge_description_runtime_unavailable" || code === "knowledge_description_assignment_changed" ? "job_model" : "job_action";
  const failure = (reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 409) actionId.current = null;
    setError(reason instanceof ApiError && reason.code === "knowledge_generation_unverified" ? t("source_unverified") : reason instanceof ApiError && reason.status === 422 ? t("check_fields") : reason instanceof ApiError && reason.status === 409 ? t("conflict") : t("operation_failed"));
  };

  useEffect(() => {
    const current = ++epoch.current;
    const controller = new AbortController();
    setData(null);
    setError(null);
    setCategory(null);
    actionId.current = null;
    void fetchSourceNavigation(file.file_id, controller.signal).then((value) => {
      if (epoch.current === current) adopt(value);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && epoch.current === current) failure(reason);
    });
    return () => { epoch.current++; controller.abort(); };
  }, [file.file_id, file.version]);

  useEffect(() => {
    if (!generating || busy) return;
    let inFlight = false;
    const current = epoch.current;
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void fetchSourceNavigation(file.file_id, controller.signal).then((value) => {
        if (!controller.signal.aborted && epoch.current === current) setData(value);
      }).catch(() => { /* Keep the current form and allow explicit refresh after a transient poll failure. */ }).finally(() => { inFlight = false; });
    }, 2000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [file.file_id, generating, busy]);

  const refresh = async (discardCategory = false) => {
    const current = epoch.current;
    const value = await fetchSourceNavigation(file.file_id);
    if (current === epoch.current) { adopt(value); if (discardCategory) setCategory(null); }
  };
  const generate = async () => {
    if (!data || !canEdit) return;
    const current = epoch.current;
    setBusy(true); setError(null);
    try {
      actionId.current ??= randomUuid();
      await generateSourceDescription(data, actionId.current);
      if (current === epoch.current) { actionId.current = null; await refresh(); }
    } catch (reason) { if (current === epoch.current) failure(reason); }
    finally { if (current === epoch.current) setBusy(false); }
  };
  const editCategory = (value: SourceCategory | "new") => {
    setCategory(value);
    setCategoryName(value === "new" ? "" : value.name);
    setAliases(value === "new" ? "" : value.aliases.join(", "));
    setParent(value === "new" ? "" : value.parent_id || "");
  };
  const saveCategory = async () => {
    if (!category || !data) return;
    const current = epoch.current;
    setBusy(true); setError(null);
    try {
      await saveSourceCategory({ scope: category === "new" ? file.scope : category.scope, name: categoryName.trim(),
        aliases: aliases.split(",").map((item) => item.trim()).filter(Boolean), parent_id: parent || null,
        ...(category !== "new" ? { expected_revision: category.revision } : {}),
      }, category === "new" ? undefined : category.id);
      if (current === epoch.current) {
        const value = await fetchSourceNavigation(file.file_id);
        if (current === epoch.current) { setData(value); setCategory(null); }
      }
    } catch (reason) { if (current === epoch.current) failure(reason); }
    finally { if (current === epoch.current) setBusy(false); }
  };

  // Categories save as soon as one is added or removed; each save waits for the previous one (the revision check).
  const saveLabels = async (next: string[]) => {
    if (!data || !canEdit) return;
    const current = epoch.current;
    setBusy(true); setError(null); setSaved(false);
    try {
      await saveSourceNavigation(baseline.current || data, { category_ids: next });
      if (current === epoch.current) { await refresh(); setSaved(true); }
    } catch (reason) { if (current === epoch.current) failure(reason); }
    finally { if (current === epoch.current) setBusy(false); }
  };
  const addLabel = (id: string) => {
    if (labels.includes(id) || labels.length >= MAX_LABELS) return;
    setQuery(""); setActive(0);
    void saveLabels([...labels, id]);
  };
  const createLabel = async (name: string) => {
    if (!data || !canEdit || labels.length >= MAX_LABELS) return;
    const current = epoch.current;
    setBusy(true); setError(null); setSaved(false);
    try {
      const created = await saveSourceCategory({ scope: file.scope, name, aliases: [], parent_id: null }) as { id?: string } | null;
      if (current !== epoch.current) return;
      setQuery(""); setActive(0);
      if (created?.id) await saveSourceNavigation(baseline.current || data, { category_ids: [...labels, created.id] });
      if (current === epoch.current) { await refresh(); setSaved(Boolean(created?.id)); }
    } catch (reason) { if (current === epoch.current) failure(reason); }
    finally { if (current === epoch.current) setBusy(false); }
  };
  // The description saves when the field is left (or cleared), not with a separate button.
  const saveDescription = async (value = text) => {
    if (!data || !canEdit || value === manual) return;
    const current = epoch.current;
    setBusy(true); setError(null); setSaved(false);
    try {
      await saveSourceNavigation(baseline.current || data, { manual_description: value.trim() || null });
      if (current === epoch.current) { await refresh(); setSaved(true); }
    } catch (reason) { if (current === epoch.current) failure(reason); }
    finally { if (current === epoch.current) setBusy(false); }
  };

  // Matches for the typed text: the file's options plus the server search, minus what the file already has.
  const needle = query.trim().toLocaleLowerCase();
  const pool = data ? [...new Map([...data.category_options, ...remote].map((item) => [item.id, item])).values()] : [];
  const nameOf = (id: string | null) => (id ? pool.find((item) => item.id === id)?.name ?? null : null);
  const matches = pool
    .filter((item) => !labels.includes(item.id))
    .filter((item) => !needle || item.name.toLocaleLowerCase().includes(needle) || item.aliases.some((alias) => alias.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => Number(!a.name.toLocaleLowerCase().startsWith(needle)) - Number(!b.name.toLocaleLowerCase().startsWith(needle)))
    .slice(0, 8);
  const exact = pool.some((item) => item.scope === file.scope && item.name.toLocaleLowerCase() === needle);
  const offerCreate = Boolean(needle) && !exact && Array.from(query.trim()).length <= 80;
  const rows = [...matches.map((item) => ({ kind: "pick" as const, item })), ...(offerCreate ? [{ kind: "create" as const, item: null }] : [])];
  const full = labels.length >= MAX_LABELS;
  const choose = (index: number) => {
    const row = rows[index];
    if (!row || busy) return;
    if (row.kind === "pick") addLabel(row.item.id);
    else void createLabel(query.trim());
  };
  useEffect(() => {
    if (!needle) return;
    const current = epoch.current;
    const timer = setTimeout(() => {
      void findSourceCategories(query.trim()).then((result) => {
        if (current === epoch.current) setRemote(result.categories);
      }).catch(() => { /* The local options still answer; the server search only adds more. */ });
    }, 250);
    return () => clearTimeout(timer);
  }, [needle, query]);
  // Categories are edited from a file of their own scope (as before); the others can be picked here but not edited.
  const editable = data ? pool.filter((item) => item.scope === file.scope) : [];
  const elsewhere = data ? pool.filter((item) => item.scope !== file.scope) : [];
  const elsewhereScopes = (["personal", "space", "team"] as const).filter((scope) => elsewhere.some((item) => item.scope === scope));

  return <section className="source-navigation" aria-label={t("title")}>
    <div className="source-heading"><h3>{t("title")}</h3>{data && <span>{t(`origin_${data.description_kind}`)}</span>}</div>
    <p className="source-note">{t("purpose")}</p>
    {/* A failed load or save leaves the panel out of date until it is refreshed: an inline error Banner with Refresh. */}
    {error && (
      <Banner
        tone="error"
        layout="inline"
        actions={
          <Button size="sm" disabled={busy} onClick={() => { void refresh(true).catch(failure); }}>
            {t(dirty || category !== null ? "discard_refresh" : "refresh")}
          </Button>
        }
      >
        {error}
        {dirty || category !== null ? ` ${t("keep_draft")}` : null}
      </Banner>
    )}
    {!data && !error && <p role="status">{t("loading")}</p>}
    {data && <>
      {data.description && data.description_kind !== "manual" && <p className="source-preview">{data.description}</p>}
      {canEdit ? <>
        <div className="source-heading"><h4 id={`${uid}-cat`}>{t("categories")}</h4></div>
        <div className="source-combo" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
          <div className={`source-tagbox${open ? " is-open" : ""}`} onClick={() => inputRef.current?.focus()}>
            {data.categories.map((item) => (
              <span key={item.id} className="source-chip" data-testid="kb-category-chip">
                {nameOf(item.parent_id) ? <span className="source-chip-path">{nameOf(item.parent_id)} › </span> : null}
                {item.name}
                <button type="button" aria-label={t("category_remove", { name: item.name })} disabled={busy} onClick={(event) => { event.stopPropagation(); void saveLabels(labels.filter((id) => id !== item.id)); }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                </button>
              </span>
            ))}
            <input
              ref={inputRef}
              className="source-taginput"
              role="combobox"
              aria-labelledby={`${uid}-cat`}
              aria-label={t("category_input")}
              aria-expanded={open && rows.length > 0}
              aria-controls={`${uid}-list`}
              aria-activedescendant={open && rows[active] ? `${uid}-opt-${active}` : undefined}
              aria-autocomplete="list"
              placeholder={full ? t("category_limit") : data.categories.length ? "" : t("category_input")}
              value={query}
              maxLength={80}
              disabled={busy || full}
              data-testid="kb-category-input"
              onFocus={() => setOpen(true)}
              onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, Math.max(rows.length - 1, 0))); }
                else if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
                else if (event.key === "Enter") { event.preventDefault(); if (open) choose(active); }
                else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
              }}
            />
          </div>
          {open && !full && (
            <div className="source-pop" id={`${uid}-list`} role="listbox" aria-label={t("categories")} data-testid="kb-category-list">
              {matches.length > 0 && <div className="source-pop-label" role="presentation">{t("category_matches")}</div>}
              {rows.map((row, index) => (
                <div
                  key={row.kind === "pick" ? row.item.id : "create"}
                  id={`${uid}-opt-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className={`source-opt${index === active ? " is-active" : ""}${row.kind === "create" ? " is-create" : ""}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(index)}
                >
                  {row.kind === "pick" ? <>
                    <span className="grow">{row.item.name}</span>
                    {nameOf(row.item.parent_id) ? <span className="path">{nameOf(row.item.parent_id)}</span> : null}
                  </> : <span className="grow">{t("category_create", { name: query.trim() })}</span>}
                </div>
              ))}
              {rows.length === 0 && <div className="source-pop-empty" role="presentation">{needle ? t("category_none") : pool.length ? t("category_all_added") : t("category_manage_empty")}</div>}
              <div className="source-pop-sep" role="presentation" />
              <button type="button" className="source-opt source-manage" onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen(false); setManaging(true); }}>{t("category_manage")}</button>
            </div>
          )}
        </div>
        {full && <p className="source-note">{t("category_limit")}</p>}
        {!data.categories.length && !open && <p className="source-note">{t("unclassified")}</p>}

        {data.manual_needs_review && <p className="source-note">{t("needs_review")}</p>}
        <label htmlFor={`${uid}-description`}>{t("manual")}</label>
        <textarea id={`${uid}-description`} value={text} maxLength={1000} onChange={(event) => { setText(Array.from(event.target.value).slice(0, 500).join("")); setSaved(false); }} onBlur={() => void saveDescription()} placeholder={t("placeholder")} disabled={busy && !dirty} rows={3} />
        <div className="source-status">
          <span className="source-note" role="status">{busy ? t("saving") : saved ? t("saved") : t("description_autosave")}</span>
          <span className="source-note">{Array.from(text).length}/500</span>
        </div>
        {manual && <button className="kb-btn kb-btn-ghost kb-btn-sm" type="button" disabled={busy} onClick={() => { setText(""); void saveDescription(""); }}>{t("clear_manual")}</button>}
        <div className="source-generation">
          <p className="source-note">{data.generation_enabled ? t("cost", { model: data.generation_model || "" }) : t(data.generation_status === "unavailable" ? "model_unavailable" : "disabled")}</p>
          <button className="kb-btn kb-btn-secondary kb-btn-sm" type="button" disabled={busy || dirty || generating || !data.generation_enabled || !data.generation_id || ["manual", "standalone"].includes(data.description_kind)} onClick={() => void generate()}>{generating ? t("generating") : t("generate")}</button>
          {data.description_job && <p role="status" className="source-note">{t(`job_${data.description_job.state}`)}{data.description_job.error_code && <> {t(advice(data.description_job.error_code))} <code>{data.description_job.id}</code></>}</p>}
        </div>
        {managing && <Dialog
          title={t("category_manage_title")}
          onClose={() => { if (!busy) { setManaging(false); setCategory(null); } }}
          busy={busy}
          layer="top"
          footer={<Button variant="secondary" onClick={() => { setManaging(false); setCategory(null); }} disabled={busy}>{t("close")}</Button>}
        >
          <div className="source-manager" data-testid="kb-category-manager">
            {editable.length === 0 && <p className="source-note">{elsewhere.length ? t("category_manage_none_here", { scope: file.scope }) : t("category_manage_empty")}</p>}
            {editable.map((item) => <div key={item.id} className="source-label">
              <span>{item.parent_id ? "↳ " : ""}{item.name}{item.aliases.length ? <span className="source-note"> · {item.aliases.join(", ")}</span> : null}</span>
              <button className="kb-btn kb-btn-ghost kb-btn-sm" type="button" disabled={busy} onClick={() => editCategory(item)} aria-label={t("edit_category", { name: item.name })}>{t("edit")}</button>
            </div>)}
            {category === null && <button className="kb-btn kb-btn-secondary kb-btn-sm" type="button" disabled={busy} onClick={() => editCategory("new")}>{t("category_new")}</button>}
            {category === null && elsewhere.length > 0 && <div className="source-elsewhere" data-testid="kb-category-elsewhere">
              <h5>{t("category_manage_others")}</h5>
              {elsewhere.map((item) => <div key={item.id} className="source-label">
                <span>{item.parent_id && nameOf(item.parent_id) ? `${nameOf(item.parent_id)} › ` : ""}{item.name}</span>
                <span className="source-note">{t("category_scope", { scope: item.scope })}</span>
              </div>)}
              {elsewhereScopes.map((scope) => <p key={scope} className="source-note">{t("category_manage_elsewhere", { scope })}</p>)}
            </div>}
            {category && <div className="source-category-editor">
              <label>{t("category_name")}<input value={categoryName} maxLength={80} onChange={(event) => setCategoryName(event.target.value)} disabled={busy} /></label>
              <label>{t("aliases")}<input value={aliases} maxLength={640} onChange={(event) => setAliases(event.target.value)} disabled={busy} /></label>
              <label>{t("parent")}<select value={parent} onChange={(event) => setParent(event.target.value)} disabled={busy}><option value="">{t("root")}</option>{editable.filter((item) => !item.parent_id && (category === "new" || item.id !== category.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <div className="source-actions"><button className="kb-btn kb-btn-secondary kb-btn-sm" type="button" disabled={busy || !categoryName.trim() || aliases.split(",").filter((item) => item.trim()).length > 8 || aliases.split(",").some((item) => Array.from(item.trim()).length > 80)} onClick={() => void saveCategory()}>{t("save_category")}</button><button className="kb-btn kb-btn-ghost kb-btn-sm" type="button" disabled={busy} onClick={() => setCategory(null)}>{t("cancel")}</button></div>
            </div>}
          </div>
        </Dialog>}
      </> : <>{data.description_kind === "manual" && <p className="source-preview">{data.description}</p>}<p className="source-note">{data.categories.map((item) => item.name).join(" · ") || t("unclassified")}</p></>}
    </>}
    <style jsx>{`
      .source-navigation{padding:16px 0 0;border-top:var(--hairline) solid var(--c-separator);margin-top:16px;font-size:.8125rem}
      .source-heading,.source-actions,.source-label,.source-status{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .source-heading h3,.source-heading h4{font-size:inherit;font-weight:600;margin:0}
      .source-heading h4{margin-top:12px}
      .source-heading span,.source-note{color:var(--c-ink-3);font-size:.75rem;line-height:1.5}
      .source-note{margin:6px 0 10px}.source-preview{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6}
      label{display:block;font-weight:500;margin:12px 0 5px}
      textarea,input:not([type=checkbox]),select{width:100%;box-sizing:border-box;border:0;box-shadow:inset 0 0 0 var(--hairline) var(--c-control-line);border-radius:var(--r-2);padding:8px;background:var(--c-surface);color:var(--c-ink);font:inherit}
      textarea{resize:vertical;min-height:72px}textarea:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--c-focus);outline-offset:2px}
      .source-status{margin-top:2px}.source-status .source-note{margin:0}
      .source-combo{position:relative;margin-top:8px}
      .source-tagbox{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:36px;box-sizing:border-box;padding:5px 8px;border-radius:var(--r-2);box-shadow:inset 0 0 0 var(--hairline) var(--c-control-line);background:var(--c-surface);cursor:text}
      .source-tagbox.is-open,.source-tagbox:focus-within{box-shadow:inset 0 0 0 1px var(--c-focus)}
      .source-chip{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 4px 0 10px;border-radius:var(--r-pill);background:var(--c-fill-2);font-size:.75rem;color:var(--c-ink);max-width:100%}
      .source-chip-path{color:var(--c-ink-3)}
      .source-chip button{display:inline-grid;place-items:center;width:18px;height:18px;border:0;border-radius:50%;background:transparent;color:var(--c-ink-3);padding:0;cursor:pointer}
      .source-chip button:hover{background:var(--c-fill-3);color:var(--c-ink)}
      .source-tagbox input.source-taginput{flex:1;min-width:96px;width:auto;border:0;box-shadow:none;padding:2px 0;background:transparent;outline:0}
      .source-pop{position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:20;background:var(--c-surface);border-radius:12px;box-shadow:var(--shadow-overlay);padding:6px;display:grid;gap:1px;max-height:280px;overflow:auto}
      .source-pop-label{padding:4px 8px;font-size:.6875rem;font-weight:600;color:var(--c-ink-3)}
      .source-pop-empty{padding:6px 8px;color:var(--c-ink-3);font-size:.75rem}
      .source-pop-sep{height:var(--hairline);background:var(--c-separator);margin:4px 0}
      .source-opt{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 8px;border:0;border-radius:7px;background:transparent;font:inherit;color:var(--c-ink);text-align:start;cursor:pointer}
      .source-opt .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .source-opt .path{color:var(--c-ink-4);font-size:.75rem}
      .source-opt.is-active{background:var(--c-accent-soft)}
      .source-opt.is-create .grow{color:var(--c-accent-text)}
      .source-manage{color:var(--c-ink-3)}.source-manage:hover{background:var(--c-fill-1)}
      .source-manager{display:grid;gap:8px}.source-manager>button{justify-self:start}
      .source-elsewhere{display:grid;gap:4px;margin-top:8px}.source-elsewhere h5{margin:0;font-size:.75rem;font-weight:600;color:var(--c-ink-3)}.source-elsewhere .source-note{margin:0}
      .source-label{padding:6px 0;border-bottom:var(--hairline) solid var(--c-separator)}
      .source-category-editor{padding:12px;background:var(--c-fill-1);border-radius:var(--r-3);margin:4px 0}
      .source-actions{justify-content:flex-start;margin-top:10px;flex-wrap:wrap}.source-generation{border-top:var(--hairline) solid var(--c-separator);margin-top:14px;padding-top:10px}
      code{overflow-wrap:anywhere;font-size:.6875rem}
    `}</style>
  </section>;
}
