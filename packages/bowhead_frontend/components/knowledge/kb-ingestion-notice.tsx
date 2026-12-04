"use client";

import { useTranslations } from "next-intl";

import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import type { KbIngestionReadiness } from "@/lib/kb-ingestion-readiness";

/**
 * Whether the knowledge base can take files: a condition of the upload or "Add to knowledge base" dialog, so an inline
 * Banner. A missing embedding model is a warning with Configure (administrators) and Check again; a check that could
 * not be confirmed is an error with Check again.
 */
export function KbIngestionNotice({ state, canConfigure, onRetry }: {
  state: KbIngestionReadiness;
  canConfigure: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("knowledge_base.ingestion_readiness");
  if (state === "ready") return null;
  return (
    <Banner
      layout="inline"
      tone={state === "checking" ? "neutral" : state === "missing" ? "warning" : "error"}
      data-testid="kb-ingestion-readiness"
      actions={state === "checking" ? undefined : (
        <>
          {state === "missing" && canConfigure ? (
            <ButtonLink size="sm" href="/team/settings/models/" external>{t("configure")}</ButtonLink>
          ) : null}
          <Button size="sm" onClick={onRetry}>{t("retry")}</Button>
        </>
      )}
    >
      {t(state === "missing" && !canConfigure ? "missing_member" : state)}
    </Banner>
  );
}
