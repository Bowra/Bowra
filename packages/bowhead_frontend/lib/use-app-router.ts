"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { appNavigationHref } from "@/lib/app-href";

import { BEFORE_APP_NAVIGATION_EVENT, type AppNavigationDetail } from "@/lib/app-navigation-event";

export { BEFORE_APP_NAVIGATION_EVENT, type AppNavigationDetail };

/**
 * Router wrapper for static exports deployed below a runtime public-entry prefix.
 *
 * Next's client router normally receives an internal route. The Gateway
 * bootstrap restores the public prefix before history writes. When a
 * conversation route starts with the prefix itself, pass its public URL to Next.
 */
export function useAppRouter(): AppRouterInstance {
  const router = useRouter();

  return useMemo(() => ({
    ...router,
    push(href: string, options?: Parameters<AppRouterInstance["push"]>[1]) {
      const go = () => {
        if (options === undefined) router.push(appNavigationHref(href));
        else router.push(appNavigationHref(href), options);
      };
      if (appNavigationAllowed(href, go)) go();
    },
    replace(href: string, options?: Parameters<AppRouterInstance["replace"]>[1]) {
      const go = () => {
        if (options === undefined) router.replace(appNavigationHref(href));
        else router.replace(appNavigationHref(href), options);
      };
      if (appNavigationAllowed(href, go)) go();
    },
    back() {
      const go = () => router.back();
      if (appNavigationAllowed(null, go)) go();
    },
  }), [router]);
}

/**
 * Ask registered guards whether an in-app navigation may run now. `proceed`
 * is how a guard resumes the same navigation after an asynchronous confirmation.
 */
export function appNavigationAllowed(href: string | null, proceed: () => void): boolean {
  if (typeof window === "undefined") return true;
  return window.dispatchEvent(
    new CustomEvent<AppNavigationDetail>(BEFORE_APP_NAVIGATION_EVENT, {
      cancelable: true,
      detail: { href, proceed },
    }),
  );
}

export { appDocumentHref, appNavigationHref, navigateAppDocument } from "@/lib/app-href";
