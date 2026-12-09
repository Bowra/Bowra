"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { ButtonLink } from "@/components/ui/button-link";
import { Disclosure } from "@/components/ui/disclosure";
import type { LiteActionReceipt } from "@/lib/config-copilot-lite";
import type { ConfigLiteProposeRow } from "@/lib/types";

type ImportIssue = { batch?: number; line?: number; lines?: number[]; email?: string; space?: string; code: string };

interface Batch {
  number: number;
  artifact_id?: string;
  filename?: string;
  members: number;
  added?: number;
  removed?: number;
  retained?: number;
}

export interface MembershipBatchPreview {
  mode?: "add" | "sync" | "replace" | "remove_team" | "remove_spaces";
  archive_spaces?: string[];
  source_proposal_id?: string | null;
  deactivates_accounts?: boolean;
  replace_from?: string;
  source_records?: number;
  source_sheet?: string | null;
  source_columns?: Partial<Record<"email" | "nickname" | "space", number[]>>;
  planned_spaces?: string[];
  missing_spaces?: { name: string; rows: number }[];
  counts?: Partial<{ team_enrollments: number; space_grants: number; space_removals: number; space_retained: number; team_removals: number; space_archives: number }>;
  seats?: { available: number; blocked: number } | null;
  space?: string;
  role?: "admin" | "member" | "viewer";
  added?: number;
  retained?: number;
  batches: Batch[];
  issues: ImportIssue[];
}

export function membershipBatchPreview(note?: string): MembershipBatchPreview | null {
  if (!note) return null;
  try {
    const data = JSON.parse(note) as MembershipBatchPreview | null;
    return data && Array.isArray(data.batches) && Array.isArray(data.issues) ? data : null;
  } catch {
    return null;
  }
}

interface Props {
  review: MembershipBatchPreview;
  rows: ConfigLiteProposeRow[];
  result?: LiteActionReceipt["membership_result"];
}

export function MembershipBatchReview({ review, rows, result }: Props) {
  const t = useTranslations("settings.config_copilot_lite.membership");
  const [opened, setOpened] = useState<number | null>(null);
  const issueText = (code: string, fallback: "skipped" | "unknown" = "skipped") => {
    const key = code === "workspace_archived" ? "space_archived" : code;
    return t(t.has(key) ? key : fallback);
  };
  const sourceIssues = review.issues.filter((issue) => issue.batch == null);
  const sourceColumns = (["email", "nickname", "space"] as const).flatMap((field) => {
    const columns = review.source_columns?.[field];
    return columns?.length ? [t(`source_column_${field}`, { columns: columns.join(", ") })] : [];
  });
  const total = { added: 0, retained: 0, removed: 0 };
  for (const batch of review.batches) {
    total.added += batch.added ?? 0;
    total.retained += batch.retained ?? 0;
    total.removed += batch.removed ?? 0;
  }
  const removal = review.mode === "remove_team" || review.mode === "remove_spaces";
  const failures = review.space ? result?.rows.filter((row) => row.code) : undefined;
  const plannedSpaces = review.planned_spaces ?? [];
  const pendingSpaceNames = new Set(plannedSpaces);
  // The receipt lists Space creation outcomes before member actions, including when they share a batch.
  const creationRows = plannedSpaces.length ? result?.rows.filter((row) => pendingSpaceNames.delete(row.label)) ?? [] : [];
  const spaceResults = new Map(creationRows.map((row) => [row.label, row]));
  const createdSpaces = plannedSpaces.filter((name) => spaceResults.get(name)?.status === "space_created").length;

  return (
    <div className="ui-card-stack">
      {review.source_sheet && <p className="ui-card__text">{review.source_sheet}</p>}
      {sourceColumns.length > 0 && <p className="ui-card__text">{sourceColumns.join(" · ")}</p>}
      {review.mode === "add" || review.mode === "sync" ? <p className="ui-card__text">{t(`mode_${review.mode}`)}</p> : null}
      {review.mode === "replace" && <p className="ui-card__text">{t("mode_replace", { space: review.replace_from ?? "" })}</p>}
      {removal && review.source_proposal_id && <p className="ui-card__text">{t("removal_source_receipt", { id: review.source_proposal_id })}</p>}
      {removal && !result && review.deactivates_accounts && <p className="ui-card__text">{t("removal_local_accounts")}</p>}
      <p className="ui-card__text">
        {removal
          ? t("removal_plan_totals", { space_archives: 0, team_removals: 0, space_removals: 0, ...review.counts, issues: review.issues.length })
          : review.space
          ? t("space_add_totals", { space: review.space, role: t(review.role ?? "member"), added: review.added ?? 0, retained: review.retained ?? 0, batches: review.batches.length })
          : review.counts
            ? t("import_plan_totals", { ...review.counts, records: review.source_records ?? 0, batches: review.batches.length, issues: review.issues.length })
            : t("batch_totals", { ...total, records: review.source_records ?? 0, batches: review.batches.length, issues: review.issues.length })}
      </p>
      {!!review.seats?.blocked && (
        <p className="ui-card__text">{t("import_seat_limit", { ...review.seats, canApply: rows.length ? "yes" : "no" })}</p>
      )}
      {result?.counts && <p className="ui-card__text">{removal
        ? t("removal_completed_totals", {
          space_archives: result.counts.space_archives ?? 0,
          team_removals: result.counts.team_removals ?? 0,
          space_removals: result.counts.space_removals,
          failed: result.counts.failed ?? 0,
          skipped: result.counts.skipped ?? 0,
        })
        : t("import_completed_totals", result.counts)}</p>}
      {!!review.archive_spaces?.length && (
        <Disclosure summary={t("removal_archive_first")} appearance="row">
          <ul className="ui-card-stack">
            {result?.completed_batches?.includes(0)
              ? result.rows.filter((row) => row.batch === 0).map((row, index) => (
                <li key={index}><strong>{row.label}</strong>{" · "}{issueText(row.code ?? row.status)}</li>
              ))
              : review.archive_spaces.map((space) => <li key={space}>{space}</li>)}
          </ul>
        </Disclosure>
      )}
      {!!failures?.length && (
        <Disclosure summary={t("space_add_failures", { count: failures.length })} appearance="row">
          <ul className="ui-card-stack">
            {failures.map((row, index) => <li key={index}><strong>{row.label}</strong> · {issueText(row.code ?? "", "unknown")}</li>)}
          </ul>
        </Disclosure>
      )}
      {plannedSpaces.length > 0 && (
        <Disclosure
          summary={result
            ? t("planned_spaces_result", { created: createdSpaces, count: plannedSpaces.length })
            : t("planned_spaces_summary", { count: plannedSpaces.length })}
          appearance="row"
        >
          <ul className="ui-card-stack">
            {plannedSpaces.map((name) => {
              const row = spaceResults.get(name);
              const status = row?.status === "space_existing" ? "planned_space_reused" : row?.status;
              return (
                <li key={name}>
                  <strong>{name}</strong>{status && <>{" · "}{issueText(row?.code ?? status, "unknown")}</>}
                </li>
              );
            })}
          </ul>
        </Disclosure>
      )}
      {!!review.missing_spaces?.length && (
        <Disclosure summary={t("missing_spaces_summary", { count: review.missing_spaces.length })} appearance="row">
          <p className="ui-card__text">{t("missing_spaces_hint")}</p>
          <ul className="ui-card-stack">
            {review.missing_spaces.map(({ name, rows: count }) => (
              <li key={name}><strong>{name}</strong> · {t("missing_space_rows", { count })}</li>
            ))}
          </ul>
        </Disclosure>
      )}
      {review.batches.map((batch) => (
        <Disclosure
          key={batch.number}
          appearance="row"
          summary={t("batch_title", { batch: batch.number, members: batch.members })}
          meta={result?.completed_batches?.includes(batch.number) ? t("batch_completed") : undefined}
          open={opened === batch.number}
          onOpenChange={(open) => setOpened((current) => open ? batch.number : current === batch.number ? null : current)}
        >
          {opened === batch.number && (
            <div className="ui-card-stack">
              {batch.artifact_id && (
                <ButtonLink href={`/api/v1/files/${encodeURIComponent(batch.artifact_id)}?transport=proxy`} download={batch.filename} size="sm">
                  {t("batch_download")}
                </ButtonLink>
              )}
              {result && (result.completed_batches?.includes(batch.number) ?? true) ? (
                <ul className="ui-card-stack">
                  {result.rows.filter((row) => row.batch === batch.number && spaceResults.get(row.label) !== row).map((row, index) => (
                    <li key={index}><strong>{row.label}</strong>{" "}{issueText(
                      row.code ?? (row.email_sent === false ? "invitation_not_sent" : row.status),
                      row.status === "skipped" ? "skipped" : "unknown",
                    )}</li>
                  ))}
                </ul>
              ) : (
                <ul className="ui-card-stack">
                  {rows.filter((row) => row.batch === batch.number && (plannedSpaces.length === 0 || row.field !== "membership_space_create")).map((row, index) => (
                    <li key={index}>
                      <strong>{row.label}</strong>{" · "}{t(`${row.field}`)}{" "}
                      {typeof row.from === "string" ? `${t(row.from)} → ` : ""}{typeof row.to === "string" ? t(row.to) : ""}
                    </li>
                  ))}
                  {review.issues.filter((issue) => issue.batch === batch.number).map((issue, index) => (
                    <li key={`issue-${index}`}>{formatIssue(issue)} · {issueText(issue.code)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Disclosure>
      ))}
      {sourceIssues.length > 0 && (
        <Disclosure summary={t("batch_source_issues", { count: sourceIssues.length })} appearance="row">
          <ul className="ui-card-stack">
            {sourceIssues.map((issue, index) => <li key={index}>{formatIssue(issue)} · {issueText(issue.code)}</li>)}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}

function formatIssue(issue: ImportIssue) {
  const lines = issue.lines ?? (issue.line != null ? [issue.line] : []);
  return [issue.email, issue.space, lines.map((line) => `#${line}`).join(", ")].filter(Boolean).join(" · ");
}
