"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { fetchMe, type MeUser } from "@/lib/auth-api";
import styles from "./capability-center.module.css";

/**
 * The signed-in account for Capability Center pages: the shell's session when there is one, else a direct read.
 * Children render once the account is known; loading and failure keep the page title and offer Retry.
 */
export function CapabilityMeGate({ children }: { children: (me: MeUser) => ReactNode }) {
  const session = useOptionalAuthSession();
  const t = useTranslations("sidebar.centers");
  const [fallback, setFallback] = useState<MeUser | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const me = session ? session.me : fallback;
  const loadFailed = session ? session.status === "error" : failed;
  useEffect(() => {
    if (session) return;
    let cancelled = false;
    setFailed(false);
    void fetchMe()
      .then((user) => {
        if (!cancelled) setFallback(user);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [session, retry]);
  if (me) return <>{children(me)}</>;
  return (
    <div className={styles.content}>
      <p role={loadFailed ? "alert" : "status"}>{t(loadFailed ? "load_failed" : "loading")}</p>
      {loadFailed ? (
        <button type="button" className="ui-btn" onClick={() => (session ? session.retry() : setRetry((value) => value + 1))}>
          {t("retry")}
        </button>
      ) : null}
    </div>
  );
}
