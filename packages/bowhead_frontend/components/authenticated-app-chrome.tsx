"use client";

import { useEffect, useState } from "react";

import { SessionsDrawerProvider } from "@/components/sessions-drawer";
import { BrandMetadataController } from "@/components/brand-metadata-controller";
import { PersonalAppearanceProvider } from "@/components/settings/personal-appearance-provider";
import { ProductShell } from "@/components/shell/ProductShell";
import { ThemeBootstrap } from "@/components/theme-bootstrap";
import { ToastContainer } from "@/components/chat/toast-container";
import { ConfirmDialogHost } from "@/components/confirm-dialog-host";
import { AttentionLoop } from "@/components/attention-loop";
import type { AppChromePolicy } from "@/lib/app-route-policy";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { appPath, unprefixAppPath } from "@/lib/base-path";
import { markTabLanded, readTabLanding, tabLandingTarget } from "@/lib/home-landing";

/**
 * Authenticated application chrome. Its caller owns route classification and
 * mounts this component only after the shared session gate succeeds.
 */
export function AuthenticatedAppChrome({
  children,
  chrome,
  pathname,
}: {
  children: React.ReactNode;
  chrome: AppChromePolicy;
  pathname: string;
}) {
  // The start-page pin (home-feed §1): decided once, on the tab's first app page after sign-in. The decision is
  // pure, so a second render decides the same; the effect records the landing and replaces a bare `/` with the
  // pinned page before Home mounts, so Home neither flashes nor starts its requests. It is a document navigation:
  // the client router ignores a replace issued while the first page is still settling.
  const me = useOptionalAuthSession()?.me ?? null;
  const [landing] = useState(() =>
    typeof window === "undefined"
      ? null
      : tabLandingTarget({
          me,
          pathname: window.location.pathname,
          search: window.location.search,
          hash: window.location.hash,
          ...readTabLanding(),
        }),
  );
  useEffect(() => {
    if (me) markTabLanded(me);
    if (landing) window.location.replace(appPath(landing));
    // Once per page load: later navigations in the tab keep what they ask for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const landingPending = landing !== null && unprefixAppPath(pathname) === "/";

  useEffect(() => {
    if (
      typeof performance !== "undefined" &&
      typeof performance.mark === "function"
    ) {
      try {
        performance.mark("bowhead_shell_mounted");
      } catch {
        // Shell availability must not depend on best-effort telemetry.
      }
    }
  }, []);

  return (
    <PersonalAppearanceProvider>
      <ThemeBootstrap />
      <BrandMetadataController />
      <SessionsDrawerProvider>
        {landingPending ? null : chrome === "product-shell" ? (
          <ProductShell pathname={pathname}>{children}</ProductShell>
        ) : (
          children
        )}
        <ToastContainer />
        <AttentionLoop />
        <ConfirmDialogHost />
      </SessionsDrawerProvider>
    </PersonalAppearanceProvider>
  );
}
