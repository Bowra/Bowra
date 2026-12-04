// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchAllScopeKbFiles } from "./kb-api";

function stubFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function requestedUrl(fetchMock: ReturnType<typeof stubFetch>): URL {
  return new URL(String(fetchMock.mock.calls[0][0]), "http://app.test");
}

describe("fetchAllScopeKbFiles", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requests scope=all with the cursor and filters, and returns next_cursor", async () => {
    const fetchMock = stubFetch({ files: [{ file_id: "kbf_1", scope: "team" }], total: 3, has_more: true, next_cursor: "c2" });

    const page = await fetchAllScopeKbFiles({ cursor: "c1", limit: 1, q: "plan", order_by: "filename", order_dir: "asc" });

    const url = requestedUrl(fetchMock);
    expect(url.pathname).toBe("/api/v1/kb/files");
    expect(Object.fromEntries(url.searchParams)).toEqual({ scope: "all", cursor: "c1", limit: "1", q: "plan", order_by: "filename", order_dir: "asc" });
    expect(page.next_cursor).toBe("c2");
    expect(page.files[0].scope).toBe("team");
  });
});
