"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { ListRow, ListRows } from "@/components/ui/list-rows";
import { CanvasSection, SectionHeading } from "@/components/ui/section-heading";
import { EmptyState } from "@/components/ui/state-block";
import { StatTiles } from "@/components/ui/stat-tiles";
import { FILE_LIBRARY_PATHS, fileLibraryListHref, libraryRead, type LibrarySummary } from "@/lib/file-library";
import { fmtSize } from "@/lib/files-taxonomy";

export function LibraryStorage({ revision }: { revision: number }) {
  const t = useTranslations("file_library");
  const f = useTranslations("files_page");
  const [summary, setSummary] = useState<LibrarySummary | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    void Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return;
        const next = await libraryRead<LibrarySummary>("/summary", controller.signal);
        if (!controller.signal.aborted) setSummary(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [revision, retry]);

  const quota = summary?.storage_quota;
  return (
    <div className="library-storage">
      {/* Nothing loaded yet: the failure replaces the overview. A refresh that fails keeps the last overview below. */}
      {error && !summary && (
        <EmptyState
          kind="error"
          title={t("usage_error")}
          primaryAction={{ label: f("state.retry"), onClick: () => setRetry((n) => n + 1) }}
        />
      )}
      {error && summary && (
        <Banner
          tone="error"
          actions={
            <Button size="sm" onClick={() => setRetry((n) => n + 1)}>
              {f("state.retry")}
            </Button>
          }
        >
          {t("usage_error")}
        </Banner>
      )}
      {!summary && !error && <p role="status">{f("loading")}</p>}
      {summary && (
        <>
          <CanvasSection labelledBy="library-usage">
            <SectionHeading
              level={2}
              id="library-usage"
              title={t("storage_usage")}
              action={<ButtonLink href={`${fileLibraryListHref("all")}&sort=size`}>{t("view_largest")}</ButtonLink>}
            />
            {quota && (
              <div className="library-quota" data-testid="files-storage-quota">
                <span>
                  {t.rich("capacity_used", {
                    used: fmtSize(quota.used_bytes),
                    limit: fmtSize(quota.limit_bytes),
                    strong: (chunks) => <strong>{chunks}</strong>,
                  })}
                </span>
                <span>{t("capacity_free", { size: fmtSize(quota.remaining_bytes) })}</span>
              </div>
            )}
            <ListRows label={t("storage_usage")}>
              <ListRow title={f("tabs.assets")} status={fmtSize(summary.bytes.assets ?? 0)} />
              <ListRow title={t("run")} status={fmtSize(summary.bytes.run ?? 0)} />
              <ListRow
                title={t("trash")}
                subtitle={t("file_count", { n: summary.counts.trash ?? 0 })}
                status={fmtSize(summary.bytes.trash ?? 0)}
              />
            </ListRows>
          </CanvasSection>
          <CanvasSection labelledBy="library-counts">
            <SectionHeading level={2} id="library-counts" title={t("file_counts")} />
            <StatTiles
              aria-labelledby="library-counts"
              tiles={(["all", "deliverables", "uploads", "run"] as const).map((id) => ({
                id,
                label: t(id),
                value: summary.counts[id] ?? 0,
              }))}
            />
            <p className="library-storage-note">{t("counts_overlap")}</p>
          </CanvasSection>
        </>
      )}
      <CanvasSection labelledBy="library-trash-entry">
        <SectionHeading
          level={2}
          id="library-trash-entry"
          title={t("trash")}
          action={<ButtonLink href={FILE_LIBRARY_PATHS.trash}>{t("open_trash")}</ButtonLink>}
        />
        <p className="library-storage-note">{t("trash_hint")}</p>
      </CanvasSection>
    </div>
  );
}
