/**
 * The event an in-app navigation dispatches before it runs (see `useAppRouter`). It lives apart from the router so
 * leave guards can listen without importing the router module.
 */
export const BEFORE_APP_NAVIGATION_EVENT = "bowhead:before-app-navigation";

/**
 * Detail of {@link BEFORE_APP_NAVIGATION_EVENT}. A guard that needs to ask the
 * user first cancels the event synchronously, then calls `proceed()` once the
 * in-app confirmation resolves; `proceed` performs the original navigation
 * without dispatching the guard event again.
 */
export interface AppNavigationDetail {
  href: string | null;
  proceed: () => void;
}
