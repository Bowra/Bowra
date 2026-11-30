"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { PageFrame, PageHeader } from "@/components/shell/page-frame";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { useAppRouter } from "@/lib/use-app-router";
import { CapabilityMeGate } from "./capability-me";
import { CapabilityOverview } from "./capability-overview";
import styles from "./capability-center.module.css";

/**
 * Where an old `/capabilities/?type=tools|plugins` link now lives, keeping its other query parameters;
 * null for overview URLs. `view=my|team` always meant the overview, whatever `type` said.
 */
export function catalogRedirect(query: Pick<URLSearchParams, "get" | "toString">): string | null {
  const type = query.get("type");
  if (type !== "tools" && type !== "plugins") return null;
  if (["my", "team"].includes(query.get("view") ?? "")) return null;
  const rest = new URLSearchParams(query.toString());
  rest.delete("type");
  const search = rest.toString();
  return `/capabilities/${type}/${search ? `?${search}` : ""}`;
}

export function CapabilityCenter() {
  // The page reads the query (old catalog links); Suspense covers static rendering.
  return (
    <Suspense fallback={null}>
      <CapabilityCenterPage />
    </Suspense>
  );
}

function CapabilityCenterPage() {
  const query = useSearchParams();
  const router = useAppRouter();
  const t = useTranslations("sidebar.centers");
  const redirect = catalogRedirect(query);
  useEffect(() => {
    if (redirect) router.replace(redirect);
  }, [redirect, router]);
  return (
    // PageFrame (Header, Language & Paging Spec §2, D4–D6): shared top bar, the 1120 column, the standard header.
    <PageFrame title={t("title")}>
      {redirect ? null : (
        <CapabilityMeGate>
          {(me) => {
            const role = teamRoleForUser(me);
            const admin = role === "owner" || role === "team_admin";
            return (
              <section className={styles.content} aria-label={t("title")} data-testid="capability-center">
                <PageHeader title={t("title")} description={t("description")} />
                {/* ?view=team is the former Team Management view: members still get its refusal. */}
                {query.get("view") === "team" && !admin ? (
                  <p role="alert">{t("team_denied")}</p>
                ) : (
                  <CapabilityOverview key={`${me.id}|${me.team_id}|${me.auth_session_generation ?? ""}`} me={me} />
                )}
              </section>
            );
          }}
        </CapabilityMeGate>
      )}
    </PageFrame>
  );
}
