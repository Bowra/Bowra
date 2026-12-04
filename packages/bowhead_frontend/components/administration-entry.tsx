"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { AppShell } from "@/components/shell/AppShell";
import { AdminRouteState } from "@/components/shell/AdminRouteState";
import { Topbar } from "@/components/shell/Topbar";
import { administrationDestinationsForUser } from "@/lib/navigation-centers";
import { fetchMe } from "@/lib/auth-api";
import { trackInteraction as track } from "@/lib/metrics";
import { useAppRouter } from "@/lib/use-app-router";

type EntryState = "loading" | "denied" | "error";

/**
 * `/admin/` is a compatibility entry, not a second administration product.
 *
 * The standalone IA names a management-console destination but does not define
 * a new dashboard. Route to the first existing destination the current role can
 * actually open, while preserving every leaf URL for deep links and bookmarks.
 *
 * Until it redirects, it reads like the other admin pages: AdminRouteState keeps the title in the page head and says
 * what is happening (checking access, no destination, or the check failed with a Retry).
 */
export function AdministrationEntry() {
  const router = useAppRouter();
  const t = useTranslations("administration_hub");
  const tNav = useTranslations("sidebar");
  const [state, setState] = useState<EntryState>("loading");
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    void fetchMe()
      .then((user) => {
        if (cancelled) return;
        const destination = administrationDestinationsForUser(user)[0];
        if (!destination) {
          setState("denied");
          return;
        }
        track("bowhead_admin_destination_opened_total", {
          destination: destination.id,
          surface: "admin_entry",
        });
        router.replace(destination.route);
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [retryTick, router]);

  const title = tNav("user_menu.administration");

  return (
    <AppShell
      mobileTitle={title}
      topbar={<Topbar titleSlot={<span className="title">{title}</span>} />}
    >
      <div className="administration-entry">
        {/* Keyed by state, so each state is a new live region and is announced (a failure as an alert). */}
        <AdminRouteState
          key={state}
          title={title}
          tone={state === "denied" ? "forbidden" : state}
          action={state === "error" ? { label: t("retry"), onClick: () => setRetryTick((current) => current + 1) } : undefined}
        >
          {state === "loading" ? t("loading") : state === "denied" ? t("access_denied") : t("load_failed")}
        </AdminRouteState>
      </div>
    </AppShell>
  );
}
