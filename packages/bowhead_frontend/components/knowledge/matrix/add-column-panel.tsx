"use client";

/**
 * kb-matrix M2 — Add-column panel (FR-2/FR-3; design r2 AddColumnPanel verbatim).
 * Question textarea → name + type segments + collapsed extraction hint → [创建并运行]/[仅创建].
 * The question alone is enough: until the person names the column, its name follows the question (its first
 * DEFAULT_NAME_LENGTH characters, as the server's draft fallback does) and the type is a question column.
 * [让 AI 建议] (draft endpoint, failure 200+fallback never blocks manual input) fills name, type and options.
 * While the create buttons are unavailable, the reason shows under them.
 */

import { useState } from "react";
import { useTranslations } from "next-intl";

import { type ColumnDraft, type NewColumnIn, draftColumn } from "@/lib/kb-matrix/run-api";

import { IcChevR, IcSpark, IcSpin, IcX } from "./matrix-icons";
import { IconButton } from "@/components/ui/icon-button";
import { OptionsEditor } from "./options-editor";
import { TypePicker8 } from "./type-picker";

/** The default name takes this many characters of the question (the draft endpoint's fallback does the same). */
const DEFAULT_NAME_LENGTH = 20;

/** Options only for select/multi_select (hide options editor for other types). */
function needsOptions(type: string): boolean {
  return type === "select" || type === "multi_select";
}

export interface AddColumnPanelProps {
  matrixId: string;
  onClose: () => void;
  onCreate: (col: NewColumnIn, run: boolean) => void;
  creating: boolean;
}

type Stage = "empty" | "drafting" | "ready" | "failed";

export function AddColumnPanel({ matrixId, onClose, onCreate, creating }: AddColumnPanelProps) {
  const t = useTranslations("kbMatrix");
  const [q, setQ] = useState("");
  const [stage, setStage] = useState<Stage>("empty");
  // null = not named yet: the name follows the question.
  const [name, setName] = useState<string | null>(null);
  const [type, setType] = useState<string>("question");
  const [hint, setHint] = useState("");
  const [adv, setAdv] = useState(false);
  const [cv, setCv] = useState(false);
  // M3 wave-2: select/multi_select options + subset prefilled by AI suggestion (trailing marker).
  const [options, setOptions] = useState<string[]>([]);
  const [aiOptions, setAiOptions] = useState<string[]>([]);

  const draft = async () => {
    setStage("drafting");
    try {
      const d: ColumnDraft = await draftColumn(matrixId, q.trim());
      // A fallback draft only repeats the question's start, so the name keeps following the question.
      if (!d.fallback) setName(d.name);
      // wave-2: 8-type picker is live; accept AI-suggested select/multi_select/boolean directly
      // (no longer clamp back to question); returned options prefill editor with “AI 建议” trailing marker.
      setType(d.type);
      if (d.options && d.options.length) {
        setOptions(d.options);
        setAiOptions(d.options);
      }
      if (d.extraction_hint) setHint(d.extraction_hint);
      setStage(d.fallback ? "failed" : "ready");
    } catch {
      // FR-3: draft failure never blocks manual input (the name keeps following the question).
      setStage("failed");
    }
  };

  const question = q.trim();
  const shownName = name ?? Array.from(question).slice(0, DEFAULT_NAME_LENGTH).join("");
  const showFields = question.length > 0 || stage !== "empty";
  const showOpts = needsOptions(type);
  // Mirror server options_required: select/multi_select without options cannot submit.
  const optionsMissing = showOpts && options.length === 0;
  // Why the create buttons are unavailable (null: they are available).
  const blockedReason = !question
    ? t("addcol_need_question")
    : stage === "drafting"
      ? null
      : !shownName.trim()
        ? t("addcol_need_name")
        : optionsMissing
          ? t("err_options_required")
          : null;
  const canCreate = !!question && stage !== "drafting" && !!shownName.trim() && !optionsMissing && !creating;
  const submit = (run: boolean) =>
    onCreate(
      {
        name: shownName.trim(),
        type,
        question,
        extraction_hint: hint.trim() || undefined,
        // Send options only for select/multi_select (server ignores/rejects other types with 422).
        ...(showOpts ? { options } : {}),
        // question columns forbid cross-verification (FR-39 server 422); silently omit when switching back to question.
        ...(cv && type !== "question" ? { cross_verify: true } : {}),
      },
      run,
    );

  return (
    <div className="mx-panel addcol" data-testid="kb-matrix-addcol" onClick={(e) => e.stopPropagation()}>
      <div className="mx-panel-head">
        <div style={{ flex: 1 }}>
          <div className="col">{t("addcol_title")}</div>
        </div>
        <IconButton label={t("close")} icon={<IcX s={16} />} onClick={onClose} />
      </div>
      <div className="mx-panel-body">
        <textarea
          className="mx-ta"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("addcol_placeholder")}
        />
        {stage === "empty" && (
          <button
            type="button"
            className="kb-btn kb-btn-secondary"
            style={{ marginTop: 10 }}
            disabled={!question}
            onClick={draft}
          >
            <IcSpark s={14} />
            {t("addcol_ai_suggest")}
          </button>
        )}
        {stage === "drafting" && (
          <div className="mx-spinline">
            <IcSpin s={14} />
            {t("addcol_drafting")}
          </div>
        )}
        {stage === "failed" && <div className="mx-inlineerr">{t("addcol_draft_failed")}</div>}
        {showFields && stage !== "drafting" && (
          <div className="mx-suggest" data-testid="kb-matrix-addcol-fields">
            <div className="lab">
              {stage === "ready" ? (
                <>
                  <IcSpark s={12} style={{ color: "var(--c-accent)" }} />
                  {t("addcol_ai_label")}
                </>
              ) : (
                t("addcol_fields_label")
              )}
            </div>
            <input
              className="mx-inp"
              value={shownName}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("addcol_name_placeholder")}
              aria-label={t("addcol_name_placeholder")}
            />
            <div className="mx-seclabel" style={{ marginTop: 12 }}>{t("type_section")}</div>
            <TypePicker8 value={type} onChange={setType} />
            <div className="hint" style={{ marginTop: 10 }}>
              {stage === "ready" ? t("addcol_hint_ready") : stage === "empty" && name === null ? t("addcol_hint_default") : ""}
              {type === "question" && (
                <>
                  <br />
                  {t("addcol_hint_question")}
                </>
              )}
            </div>
          </div>
        )}
        {showFields && stage !== "drafting" && showOpts && (
          <OptionsEditor value={options} onChange={setOptions} aiValues={aiOptions} />
        )}
        {showFields && (
          <div className={"mx-adv" + (adv ? " open" : "")}>
            <div
              className="mx-adv-head"
              role="button"
              tabIndex={0}
              onClick={() => setAdv((v) => !v)}
              onKeyDown={(e) => e.key === "Enter" && setAdv((v) => !v)}
            >
              <span className="chev"><IcChevR s={13} /></span>
              {t("addcol_hint_label")}
            </div>
            <div className="mx-adv-body">
              <textarea
                className="mx-ta"
                style={{ minHeight: 64 }}
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder={t("addcol_hint_placeholder")}
              />
              {/* M3 §4.7: cross-verification checkbox (disabled for question columns: FR-39 server 422). */}
              {type !== "question" && (
                <label
                  style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: "0.75rem", cursor: "pointer" }}
                  data-testid="kb-matrix-cv-toggle"
                >
                  <input type="checkbox" checked={cv} onChange={(e) => setCv(e.target.checked)} />
                  {t("cv_toggle")}
                </label>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="mx-panel-foot">
        <button
          type="button"
          className="kb-btn kb-btn-primary"
          disabled={!canCreate}
          aria-describedby={blockedReason ? "kb-matrix-addcol-reason" : undefined}
          onClick={() => submit(true)}
        >
          {t("addcol_create_run")}
        </button>
        <button
          type="button"
          className="kb-btn kb-btn-secondary"
          disabled={!canCreate}
          aria-describedby={blockedReason ? "kb-matrix-addcol-reason" : undefined}
          onClick={() => submit(false)}
        >
          {t("addcol_create_only")}
        </button>
        <button type="button" className="kb-btn kb-btn-ghost" onClick={onClose}>
          {t("cancel")}
        </button>
        {blockedReason && (
          <p className="mx-addcol-reason" id="kb-matrix-addcol-reason" data-testid="kb-matrix-addcol-reason">
            {blockedReason}
          </p>
        )}
      </div>
    </div>
  );
}
