/**
 * Pure href helpers for app routes below a runtime public-entry prefix. Kept apart from use-app-router.ts so that links
 * (AppLink, ButtonLink) can build their href without the router module, which many tests replace with a stub.
 */
import { appPath, unprefixAppPath } from "@/lib/base-path";
import { isSessionPath } from "@/lib/session-path";

export function appNavigationHref(href: string): string {
  const canonicalHref = canonicalizeInternalRoute(href);
  const internalHref = unprefixAppPath(canonicalHref);
  // Keep the browser URL when the runtime bootstrap would mistake Next's
  // internal conversation path for one that already has the deployment prefix.
  if (isSessionPath(internalHref.split(/[?#]/, 1)[0]) && unprefixAppPath(internalHref) !== internalHref) {
    return canonicalHref;
  }
  return internalHref;
}

/**
 * Build a browser-visible URL for a full-document transition.
 *
 * Public routes and authenticated routes use separate root layouts. Next must
 * hard-navigate when crossing that boundary, so callers cannot rely on the
 * history patch that normally restores the runtime public-entry prefix after
 * client navigation. Keep the prefix dynamic and canonicalize the target here.
 */
export function appDocumentHref(href: string): string {
  return appPath(appNavigationHref(href));
}

/** Navigate the current document while preserving the runtime public entry. */
export function navigateAppDocument(href: string): void {
  window.location.assign(appDocumentHref(href));
}

function canonicalizeInternalRoute(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const boundary = href.search(/[?#]/);
  const pathname = boundary === -1 ? href : href.slice(0, boundary);
  if (pathname === "/" || pathname.endsWith("/")) return href;
  const suffix = boundary === -1 ? "" : href.slice(boundary);
  return `${pathname}/${suffix}`;
}
