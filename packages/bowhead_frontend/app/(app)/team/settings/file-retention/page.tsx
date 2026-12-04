"use client";

/**
 * Team file retention (`/team/settings/file-retention/`): choose how long run data is kept, preview the exact impact,
 * then apply the reviewed policy. Including the eligible existing files moves them to Trash, so that apply asks first.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { ApiError, apiJson } from "@/lib/api-client";
import { fmtSize } from "@/lib/files-taxonomy";
import styles from "./file-retention.module.css";

const endpoint = "/api/v1/team-settings/file-retention";
const CHOICES = ["inherit", "30", "90", "0"] as const;
type Policy = { days: number | null; effective_days: number; version: number };
type Review = { review_id: string; impact: Record<string, { count: number; bytes: number }> };
function Editor() {
  const t = useTranslations("file_library");
  const [saved, setSaved] = useState<Policy | null>(null);
  const [choice, setChoice] = useState("inherit");
  const [review, setReview] = useState<Review | null>(null);
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState<"review" | "apply" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setSaved(null);
    setReview(null);
    setError("");
    apiJson<Policy>(endpoint, { cache: "no-store", signal: ctrl.signal })
      .then((p) => {
        if (ctrl.signal.aborted) return;
        setSaved(p);
        setChoice(p.days === null ? "inherit" : String(p.days));
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(t("policy_error"));
      });
    return () => ctrl.abort();
  }, [reload, t]);
  async function submit(apply: boolean) {
    if (!saved || busy || (apply && !review)) return;
    setBusy(apply ? "apply" : "review");
    setError("");
    setMessage("");
    try {
      const init = {
        method: apply ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          apply
            ? { review_id: review!.review_id, include_existing: existing }
            : { expected_version: saved.version, days: choice === "inherit" ? null : Number(choice) },
        ),
      };
      if (apply) {
        setSaved(await apiJson<Policy>(endpoint, init));
        setReview(null);
        setExisting(false);
        setMessage(t("saved"));
      } else {
        setReview(await apiJson<Review>(endpoint + "/review", init));
        setExisting(false);
      }
    } catch (err) {
      setReview(null);
      const status = err instanceof ApiError ? err.status : 0;
      setError(t(status === 409 || status === 404 ? "review_stale" : status === 403 ? "admin_only" : "review_error"));
    } finally {
      setBusy(null);
      setConfirming(false);
    }
  }
  // The eligible existing files this review captured: what "including existing files" would move to Trash.
  const eligible = review?.impact.eligible ?? { count: 0, bytes: 0 };
  const asksFirst = existing && eligible.count > 0;
  const choiceLabel = (value: string) => (value === "inherit" ? t("inherit") : value === "0" ? t("off") : t("days", { n: value }));
  return (
    <section data-testid="file-retention">
      {/* The page head is drawn by the route through SettingsShell `header`. */}
      {error && (
        <Banner
          tone="error"
          actions={
            <Button size="sm" onClick={() => setReload((n) => n + 1)}>
              {t("reload")}
            </Button>
          }
        >
          {error}
        </Banner>
      )}
      {saved && (
        <>
          <form
            className="ui-group"
            onSubmit={(event) => {
              event.preventDefault();
              void submit(false);
            }}
          >
            <p className="ui-group-desc">
              {t("effective", {
                period: saved.effective_days ? t("days", { n: saved.effective_days }) : t("off"),
                source: t(saved.days === null ? "inherit" : "team"),
              })}
            </p>
            <div className="ui-group-card">
              <Field id="file-retention-period" label={t("period")}>
                <Select
                  value={choice}
                  disabled={busy !== null}
                  options={CHOICES.map((value) => ({ value, label: choiceLabel(value) }))}
                  onValueChange={(value) => {
                    setChoice(value);
                    setReview(null);
                    setMessage("");
                  }}
                />
              </Field>
            </div>
            <div className={styles.actions}>
              <Button type="submit" loading={busy === "review"}>
                {t("review")}
              </Button>
            </div>
          </form>
          {review && (
            <section className="ui-group" aria-labelledby="file-retention-impact">
              <div className="ui-group-head">
                <h2 className="ui-group-title" id="file-retention-impact">
                  {t("impact")}
                </h2>
                <p className="ui-group-desc">{t("scope_explanation")}</p>
              </div>
              <div className="ui-group-card">
                <dl className={styles.impact}>
                  {Object.entries({ eligible: { count: 0, bytes: 0 }, ...review.impact }).map(([reason, stat]) => (
                    <div key={reason} className={styles.impactRow}>
                      <dt>{t("reason." + reason)}</dt>
                      <dd>
                        {t("file_count", { n: stat.count })} · {fmtSize(stat.bytes)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className={styles.apply}>
                <Checkbox checked={existing} busy={busy !== null} onCheckedChange={setExisting} label={t("historical")} />
                <Button
                  variant="primary"
                  loading={busy === "apply"}
                  onClick={() => {
                    if (busy) return;
                    if (asksFirst) setConfirming(true);
                    else void submit(true);
                  }}
                >
                  {asksFirst ? t("apply_with_existing") : t("apply")}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
      {message && <Notice tone="success">{message}</Notice>}
      {confirming && review ? (
        <ConfirmDialog
          title={t("confirm_existing_title")}
          description={t("confirm_existing_description", { count: eligible.count, size: fmtSize(eligible.bytes) })}
          confirmLabel={t("confirm_existing")}
          tone="danger"
          role="alertdialog"
          busy={busy === "apply"}
          closeOnBackdrop={false}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void submit(true)}
        />
      ) : null}
    </section>
  );
}
export default function FileRetentionPage() {
  const t = useTranslations("file_library");
  return (
    <TeamSettingsRoute
      active="file-retention"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("policy")}
      header={<SettingsPageHeader title={t("policy")} description={t("policy_description")} />}
    >
      <Editor />
    </TeamSettingsRoute>
  );
}
