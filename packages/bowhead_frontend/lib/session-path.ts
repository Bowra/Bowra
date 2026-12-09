import { appPath, basePath, unprefixAppPath } from "./base-path";

const SESSION_PATH = /^\/s\/([A-Za-z0-9_-]+)\/?$/;

export function sessionHref(sessionId: string): string {
  return `${basePath()}/s/${encodeURIComponent(sessionId)}/`;
}

export function isSessionPath(pathname: string): boolean {
  return SESSION_PATH.test(pathname);
}

/** Restore the browser prefix on a conversation URL stored as an internal route. */
export function publicSessionRoute(route: string): string {
  return isSessionPath(route.split(/[?#]/, 1)[0]) ? `${basePath()}${route}` : route;
}

export function sessionIdFromPath(pathname: string): string | null {
  return SESSION_PATH.exec(unprefixAppPath(pathname))?.[1] ?? null;
}

export function setSessionPath(url: URL, sessionId: string | null): void {
  url.pathname = sessionId ? sessionHref(sessionId) : appPath("/");
}
