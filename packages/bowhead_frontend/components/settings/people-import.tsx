"use client";

import { useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { CopyButton } from "@/components/ui/copy-button";
import { Field } from "@/components/ui/field";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Select } from "@/components/ui/input";
import { ListRow, ListRows } from "@/components/ui/list-rows";
import { Notice } from "@/components/ui/notice";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { StatTiles } from "@/components/ui/stat-tiles";
import { AdminMembersError, downloadTeamMemberTemplate, importTeamMembers, type TeamMemberImportResult } from "@/lib/admin-members-api";
import { DEFAULT_SPACE_ROLE, SPACE_ROLES, type SpaceRole, useSpaceRoleLabel } from "@/lib/space-roles";
import { withHttpFailureReason } from "@/lib/user-facing-error";

const MAX_BYTES = 2 * 1024 * 1024;
const TOTAL_STEPS = 3;
/** Member results that import the row; any other member status is a problem that skips it. */
const IMPORTED = new Set(["created", "existing", "joined", "invited"]);
/** Space results that are not a problem: granted, already there, granted on acceptance, or named twice. */
const SPACE_OK = new Set(["space_added", "space_existing", "space_invited", "space_duplicate", "space_planned"]);
/** Space results that grant the chosen role, so the row names it. */
const SPACE_GRANTED = new Set(["space_added", "space_invited", "space_planned"]);

type ImportRow = TeamMemberImportResult["rows"][number];
export type PeopleImportStep = "choose" | "preview" | "result";

function rowSpaces(row: ImportRow) {
  return row.spaces ?? (row.space || row.space_status ? [{ name: row.space, status: row.space_status ?? null }] : []);
}

function isSpaceProblem(status: string | null): boolean {
  return status !== null && !SPACE_OK.has(status);
}

/** A row that is skipped, or that skips one of its Spaces. */
function isProblem(row: ImportRow): boolean {
  return !IMPORTED.has(row.member_status) || rowSpaces(row).some((space) => isSpaceProblem(space.status));
}

/**
 * Adding people from a spreadsheet, in three steps: choose the file and the Space role, preview what would happen
 * (nothing changes yet), then import and read the result per row. The host drawer places `body` and `footer`.
 */
export function usePeopleImport({ teamId, local, onApplied, onClose }: {
  teamId: string;
  /** Local deployments add existing accounts to the Team; SaaS invites them. */
  local: boolean;
  onApplied: () => void;
  onClose: () => void;
}): { step: PeopleImportStep; busy: boolean; body: ReactNode; footer: ReactNode; reset: () => void } {
  const t = useTranslations("settings.people.member_import");
  const common = useTranslations("common");
  const diagnostics = useTranslations("auth.diagnostics");
  const locale = useLocale();
  const roleLabel = useSpaceRoleLabel();
  const idBase = useId();
  const [file, setFile] = useState<File | null>(null);
  const [spaceRole, setSpaceRole] = useState<SpaceRole>(DEFAULT_SPACE_ROLE);
  const [report, setReport] = useState<TeamMemberImportResult | null>(null);
  const [step, setStep] = useState<PeopleImportStep>("choose");
  const [busyPhase, setBusyPhase] = useState<"preview" | "apply" | null>(null);
  const busy = busyPhase !== null;
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<"xlsx" | "csv" | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(false);

  function status(code: string) {
    const key = `status.${code === "insufficient_role" ? "not_team_admin" : code}`;
    return t.has(key) ? t(key) : null;
  }

  function reset() {
    setFile(null);
    setSpaceRole(DEFAULT_SPACE_ROLE);
    setReport(null);
    setStep("choose");
    setError(null);
    setTemplateError(null);
    setProblemsOnly(false);
  }

  async function download(format: "xlsx" | "csv") {
    if (downloading) return;
    setDownloading(format);
    setTemplateError(null);
    try {
      await downloadTeamMemberTemplate(teamId, locale, format);
    } catch (reason) {
      const failure = reason instanceof AdminMembersError ? reason : null;
      const specific = failure ? status(failure.code) : null;
      const message = specific ? t("template_error", { reason: specific }) : withHttpFailureReason(t("template_failed"), reason, { read: true });
      setTemplateError(!specific && failure?.requestId ? `${message} ${diagnostics("request_id")} ${failure.requestId}` : message);
    } finally {
      setDownloading(null);
    }
  }

  async function submit(phase: "preview" | "apply") {
    if (busy) return;
    if (!file) {
      setError(status("file_count"));
      return;
    }
    setError(null);
    setBusyPhase(phase);
    try {
      // Apply sends the preview's checks and the same role: a Space or role that changed since is refused per row.
      const result = await importTeamMembers(
        teamId, phase, file, phase === "apply" ? report?.space_checks : undefined, spaceRole,
        phase === "apply" ? report?.creation_nonce : undefined,
      );
      setReport(result);
      setProblemsOnly(false);
      setStep(phase === "preview" ? "preview" : "result");
      if (phase === "apply") onApplied();
    } catch (reason) {
      const specific = reason instanceof AdminMembersError ? status(reason.code) : null;
      setError(specific ?? withHttpFailureReason(t("status.failed"), reason));
    } finally {
      setBusyPhase(null);
    }
  }

  const rows = report?.rows ?? [];
  const problems = rows.filter(isProblem);
  const importable = rows.filter((row) => IMPORTED.has(row.member_status)).length;
  // A row the Team has no seat for: the import waits until there are seats, instead of taking whoever comes first.
  const seatShort = rows.filter((row) => row.member_status === "seat_full").length;
  const seatReasonId = `${idBase}-seats`;
  const stepLine = (current: number, note?: string) => (
    <p className="people-import-step">{[t("step", { step: current, total: TOTAL_STEPS }), note].filter(Boolean).join(" · ")}</p>
  );

  const rowList = (applied: boolean) => {
    // The result lists problem rows first; the preview keeps the file's order.
    const ordered = applied ? [...problems, ...rows.filter((row) => !isProblem(row))] : rows;
    const shown = problemsOnly ? ordered.filter(isProblem) : ordered;
    return (
      <>
        {problems.length ? (
          <SegmentedControl className="people-import-filter" aria-label={t("filter_label")}
            value={problemsOnly ? "problems" : "all"} onValueChange={(value) => setProblemsOnly(value === "problems")}>
            <Segment value="all">{t("filter_all", { count: rows.length })}</Segment>
            <Segment value="problems">{t("filter_problems", { count: problems.length })}</Segment>
          </SegmentedControl>
        ) : null}
        <ListRows label={t(applied ? "result_rows" : "preview_rows")}>
          {shown.map((row) => {
            const spaces = rowSpaces(row);
            // The mark sits on what failed: the person's line when the row is skipped, a Space's line when only it is.
            return <ListRow key={row.line} className={`people-import-row${IMPORTED.has(row.member_status) ? "" : " is-problem"}`}
              title={row.email || t("missing_email")}
              subtitle={t(applied ? "result_row" : "preview_row", { line: row.line, status: status(row.member_status) ?? t("status.failed") })}
              meta={row.nickname}
              detail={spaces.length || row.invite_url ? <>
                {spaces.length > 0 ? <ul className="people-import-spaces">
                  {spaces.map((space, index) => {
                    const text = space.status ? status(space.status) ?? t("status.failed") : t("space_not_processed");
                    return <li key={index} className={isSpaceProblem(space.status) ? "is-problem" : undefined}>{space.status && SPACE_GRANTED.has(space.status)
                      ? t("space_row_role", { name: space.name || "—", status: text, role: roleLabel(spaceRole) })
                      : t("space_row", { name: space.name || "—", status: text })}</li>;
                  })}
                </ul> : null}
                {row.invite_url ? <CopyButton text={row.invite_url} size="sm" label={t("copy_invite")} fallbackPrompt={t("copy_invite")} /> : null}
              </> : undefined} />;
          })}
        </ListRows>
      </>
    );
  };

  const errorNotice = error ? <Notice tone="error">{error}</Notice> : null;

  let body: ReactNode;
  let footer: ReactNode;
  if (step === "choose") {
    body = <>
      {stepLine(1)}
      <p className="people-dialog-copy">{t("fields")}</p>
      <div className="people-import-templates">
        <Button size="sm" variant="accent" loading={downloading === "xlsx"} aria-disabled={downloading !== null}
          onClick={() => void download("xlsx")}>{t("template_excel")}</Button>
        <Button size="sm" variant="plain" loading={downloading === "csv"} aria-disabled={downloading !== null}
          onClick={() => void download("csv")}>{t("template")}</Button>
      </div>
      {templateError ? <Notice tone="error">{templateError}</Notice> : null}
      <FileDropzone accept=".csv,.xlsx" maxBytes={MAX_BYTES} busy={busy}
        title={t("pick")} hint={t("limits")} selected={file?.name} replaceLabel={t("replace")}
        inputTestId="team-member-import-file"
        onFiles={([source]) => { setFile(source); setError(null); }}
        onReject={(reason) => setError(status(reason.kind === "size" ? "file_size" : reason.kind === "type" ? "file_type" : "file_count"))} />
      <Field id={`${idBase}-role`} label={t("space_role_label")} hint={t("space_role_hint")} className="people-import-role">
        <Select id={`${idBase}-role`} width="auto" value={spaceRole}
          options={SPACE_ROLES.map((value) => ({ value, label: roleLabel(value) }))}
          onValueChange={(value) => setSpaceRole(value as SpaceRole)} />
      </Field>
      {busyPhase ? <Notice tone="muted">{t("reading")}</Notice> : null}
      {errorNotice}
    </>;
    footer = <div className="people-invite-footer__actions">
      <Button onClick={onClose} disabled={busy}>{common("cancel")}</Button>
      <Button variant="primary" loading={busyPhase === "preview"} onClick={() => void submit("preview")}>{t("preview_action")}</Button>
    </div>;
  } else if (step === "preview" && report) {
    const counts = report.counts;
    body = <>
      {stepLine(2, t("step_preview_note"))}
      <StatTiles className="people-import-tiles" aria-label={t("tiles_label")} tiles={[
        { id: "created", label: t("tile_created"), value: counts.created },
        local
          ? { id: "joined", label: t("tile_joined"), value: counts.joined }
          : { id: "invited", label: t("tile_invited"), value: counts.invited },
        { id: "existing", label: t("tile_existing"), value: counts.existing },
        { id: "problems", label: t("tile_problems"), value: problems.length },
      ]} />
      <p className="people-import-footnote">
        {t("preview_footnote", { seats: counts.created + counts.joined, spaces: counts.spaces, skipped_spaces: counts.skipped_spaces })}
      </p>
      {!!report.planned_spaces?.length && (
        <Disclosure summary={t("planned_spaces_summary", { count: report.planned_spaces.length })} appearance="row">
          <ul className="ui-card-stack">
            {report.planned_spaces.map((name) => <li key={name}>{name}</li>)}
          </ul>
        </Disclosure>
      )}
      {seatShort ? <Notice tone="error"><span id={seatReasonId}>{t("seat_short", { count: seatShort })}</span></Notice>
        : importable === 0 ? <Notice tone="error"><span id={seatReasonId}>{t("nothing_to_import")}</span></Notice> : null}
      {busyPhase ? <Notice tone="muted">{t("importing")}</Notice> : null}
      {errorNotice}
      {rowList(false)}
    </>;
    const blocked = seatShort > 0 || importable === 0;
    footer = <div className="people-invite-footer__actions">
      <Button onClick={() => { setStep("choose"); setError(null); }} disabled={busy}>{t("back")}</Button>
      <Button variant="primary" loading={busyPhase === "apply"} disabled={blocked}
        aria-describedby={blocked ? seatReasonId : undefined} onClick={() => void submit("apply")}>
        {t("apply_rows", { count: importable })}
      </Button>
    </div>;
  } else if (report) {
    body = <>
      {stepLine(3)}
      <Notice tone="success">
        <strong>{t("result_title", { count: rows.filter((row) => IMPORTED.has(row.member_status)).length })}</strong>
        {" "}{t("result", report.counts)}
      </Notice>
      {report.counts.created > 0 ? <p className="people-dialog-copy">{t("login")}</p> : null}
      {rowList(true)}
    </>;
    footer = <div className="people-invite-footer__actions">
      <Button onClick={reset}>{t("again")}</Button>
      <Button variant="primary" onClick={onClose}>{t("done")}</Button>
    </div>;
  }

  return { step, busy, body, footer, reset };
}
