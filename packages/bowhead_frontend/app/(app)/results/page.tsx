"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { fetchMe } from "@/lib/auth-api";
import { useSpace } from "@/lib/use-space";
import { useAppRouter } from "@/lib/use-app-router";
import { PageFrame } from "@/components/shell/page-frame";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { EmptyState } from "@/components/ui/state-block";
import { ResultLibrary } from "@/components/my-results/result-library";

export default function ResultsPage() {
  const t = useTranslations("my_results");
  const router = useAppRouter();
  const { activeId, loading } = useSpace();
  const [space, setSpace] = useState<string>();
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void fetchMe()
      .then((me) => {
        if (!live) return;
        if (me.capabilities?.my_results) setReady(true);
        else router.replace("/reports/");
      })
      .catch(() => {
        if (live) setReady(false);
      });
    return () => {
      live = false;
    };
  }, [router]);
  useEffect(() => {
    if (!activeId || loading) return;
    if (space && activeId !== space) {
      const url = new URL(window.location.href);
      for (const key of ["workspace_id", "artifact_id", "canvas_id", "source_query", "source_session_id", "exports"])
        url.searchParams.delete(key);
      history.replaceState({}, "", url);
    }
    setSpace(activeId);
  }, [activeId, loading, space]);
  return (
    <PageFrame title={t("title")} className="files-frame" mainClassName="v2-main files-main">
      {ready === null || loading || Boolean(activeId && space !== activeId) ? (
        <LoadingSkeleton rows={4} label={t("loading")} />
      ) : !ready || !activeId ? (
        <EmptyState
          kind="error"
          title={t("scope_error")}
          primaryAction={{ label: t("retry"), onClick: () => window.location.reload() }}
        />
      ) : (
        <ResultLibrary key={activeId} activeId={activeId} />
      )}
    </PageFrame>
  );
}
