"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { fetchLlmCatalog } from "@/lib/llm-config-api";
import { useAppRouter } from "@/lib/use-app-router";

type IndexState = "idle" | "running" | "failed";

export function KbIndexNotice({ canManage }: { canManage: boolean }) {
  const t = useTranslations("knowledge_base.index_status");
  const router = useAppRouter();
  const [state, setState] = useState<IndexState>("idle");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const catalog = await fetchLlmCatalog();
        if (cancelled) return;
        const pending = catalog.kb?.reindex?.pending_embed;
        const next: IndexState = pending?.state === "failed"
          ? "failed"
          : pending && !["succeeded", "superseded", "cancelled"].includes(pending.state || "")
            ? "running"
            : "idle";
        setState(next);
        if (next === "running") timer = setTimeout(() => void refresh(), 3_000);
      } catch {
        // The file manager has its own error state. An unavailable catalog must not block it.
      }
    };
    void refresh();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);

  if (state === "idle") return null;
  if (state === "running") {
    // A rebuild of the team index: a run on this content, so the edge bar sweeps until it finishes.
    return (
      <Banner tone="info" progress="indeterminate" data-testid="kb-index-notice">
        {t("running")}
      </Banner>
    );
  }
  return (
    <Banner
      tone="error"
      data-testid="kb-index-notice"
      actions={canManage ? <Button size="sm" onClick={() => router.push("/knowledge/index/")}>{t("review_retry")}</Button> : undefined}
    >
      {t("failed")}
      {canManage ? null : <> <span>{t("needs_admin")}</span></>}
    </Banner>
  );
}
