"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Banner } from "@/components/ui/banner";
import { ButtonLink } from "@/components/ui/button-link";
import {
  getChatSendErrorMessage,
  resolveModelUnconfiguredPresentation,
} from "@/lib/chat-send-errors";

export function SendInitErrorBanner({
  reasonCode,
}: {
  reasonCode: string | null | undefined;
}) {
  const t = useTranslations("chat_send_errors.model_unconfigured");
  // credential-readiness D5: team_model_unconfigured branches by can_act—admins get
  // a direct Configure link (appPath adds the runtime prefix, CLAUDE.md P0); members get a contact list.
  // Before async enhancement, render role-neutral baseline copy; any query failure also stays at that baseline (never throws).
  const [presentation, setPresentation] = useState<{
    message: string;
    canAct: boolean;
  } | null>(null);

  useEffect(() => {
    setPresentation(null);
    if (reasonCode !== "team_model_unconfigured") return;
    let cancelled = false;
    void resolveModelUnconfiguredPresentation().then((p) => {
      if (!cancelled) setPresentation(p);
    });
    return () => {
      cancelled = true;
    };
  }, [reasonCode]);

  if (!reasonCode) return null;

  const message = presentation?.message ?? getChatSendErrorMessage(reasonCode);
  const showCta = reasonCode === "team_model_unconfigured" && presentation?.canAct;

  // A full-width condition under the top bar: the shared strip Banner, announced as an error. Configure follows the
  // message instead of sitting in the strip's actions at the far end: the send failure also raises an error toast that
  // stays until closed, and the toast stack covers the strip's right end (checked on 116, 1.8.9).
  return (
    <Banner layout="strip" tone="error" data-testid="send-init-error">
      {message}
      {showCta ? (
        <>
          {" "}
          <ButtonLink href="/team/settings/models/" variant="plain" size="sm" data-testid="send-init-error-configure">
            {t("configure")}
          </ButtonLink>
        </>
      ) : null}
    </Banner>
  );
}
