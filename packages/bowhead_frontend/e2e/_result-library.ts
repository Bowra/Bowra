import type { Page } from "@playwright/test";
import { mockAuthedApp } from "./_app-mocks";

export async function mockResultLibrary(page: Page, failures = false) {
  await mockAuthedApp(page, { fileLibrary: true, myResults: true });
  const created = "2026-12-10T11:00:00Z";
  const edited = "2026-12-12T11:00:00Z";
  const title = "销售分析周报.txt";
  const sheet = "全国重点门店经营指标与库存周转变化分析及补货建议月报";
  const common = { workspace_id: "ws_smoke", created_at: created, event_at: created };
  const reports = ["南区经营报告", "北区经营报告"].map((name, index) => ({
    ...common,
    kind: "report",
    title: name,
    key: "report:cv_" + index,
    canvas_id: "cv_" + index,
    session_id: "s_report_" + index,
    status: "active",
    effective_status: "active",
    sections_count: 1,
    source: { session_id: "s_report_" + index, title: "季度经营回顾" },
    capabilities: ["open"],
    shared: false,
  }));
  const files = Array.from({ length: 51 }, (_, i) => ({
    ...common,
    workspace_id: i === 2 ? "ws_store" : "ws_smoke",
    created_at: edited,
    key: "artifact:art_" + i,
    file_id: "art_" + i,
    kind: "artifact",
    format: "TXT",
    mime: "text/plain",
    title: i < 3 ? title : sheet + "第" + String(i).padStart(2, "0") + "期.txt",
    version_no: 2,
    version_delivered_at: null,
    capabilities: ["download", "open"],
    open_session_id: "s_" + i,
    source: { session_id: "s_" + i, title: "销售分析与运营管理中心每周工作复盘" + (i === 1 ? "北区" : "南区") },
  }));
  const calls = { versions: 0, pages: 0, queries: 0 };
  await page.route("**/api/v1/auth/me/workspaces", (route) =>
    route.fulfill({
      json: {
        items: [
          { id: "ws_smoke", workspace_id: "ws_smoke", name: "零售", role: "owner" },
          { id: "ws_store", workspace_id: "ws_store", name: "商超", role: "member" },
        ],
        active_id: "ws_smoke",
      },
    }),
  );
  await page.route("**/api/v1/result-pins**", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v1/notifications/unread-count**", (route) =>
    route.fulfill({ json: { actionRequired: 0, updatesUnread: 0, totalBadge: 0 } }),
  );
  await page.route("**/api/v1/scheduled/jobs**", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/v1/results/library/query", (route) => {
    calls.queries++;
    const { view, target, q, cursor, report_state } = route.request().postDataJSON();
    if (cursor) {
      calls.pages++;
      if (failures && calls.pages === 1) return route.fulfill({ status: 503, json: { code: "results_source_unavailable" } });
    }
    const matches = reports.filter((r) => (r.status === "archived") === (report_state === "archived"));
    const rows = (
      view === "reports" ? matches : view === "deliverables" ? files : view === "shared" ? [] : [...files, ...matches]
    ).filter((item) => item.title.includes(q || ""));
    const previous = { ...files[0], file_id: "art_old", version_no: 1, created_at: created, version_delivered_at: created };
    const selected = target?.id === "art_old" ? previous : rows.find((row) => row.key === target?.kind + ":" + target?.id);
    return route.fulfill({
      json: {
        items: cursor ? rows.slice(50) : rows.slice(0, 50),
        issues: [],
        next_cursor: !cursor && rows.length > 50 ? "next" : null,
        selection: !target ? null : selected ? { state: "ready", item: selected } : { state: "unavailable" },
      },
    });
  });
  const revision = (id: string) => ({
    file_id: id,
    filename: files.find((row) => row.file_id === id)?.title ?? title,
    mime: "text/plain",
    mime_family: "text",
    kind: "deliverable",
    source: "sandbox_output",
    trust: "trusted",
    size: 11264,
    version_count: 2,
    created_at: id === "art_old" ? created : edited,
    version_no: id === "art_old" ? 1 : 2,
    delivered_at: created,
    version_delivered_at: id === "art_old" ? created : null,
  });
  await page.route("**/api/v1/files/library/items/art_*", (route) =>
    route.fulfill({ json: revision(route.request().url().split("/").pop()!) }),
  );
  await page.route("**/api/v1/files/library/items/art_*/versions", (route) => {
    calls.versions++;
    if (failures && calls.versions === 1) return route.fulfill({ status: 503, json: { code: "unavailable" } });
    return route.fulfill({ json: [revision("art_0"), revision("art_old")] });
  });
  await page.route("**/api/v1/files/art_*/preview?**", (route) =>
    route.fulfill({
      json: {
        family: "text",
        mode: "text",
        text: Array.from(
          { length: 60 },
          (_, i) => "第 " + (i + 1) + " 周  ·  门店盘点与库存复核\n周一完成对账，周二跟进库存差异。",
        ).join("\n\n"),
      },
    }),
  );
  await page.route("**/api/v1/canvas/by-session/s_report_**", (route) => {
    const row = reports.find((item) => route.request().url().includes(item.session_id))!;
    return route.fulfill({
      json: {
        canvas: {
          id: row.canvas_id,
          sessionId: row.session_id,
          workspaceId: row.workspace_id,
          title: row.title,
          status: row.status,
          createdAt: created,
          updatedAt: row.event_at,
        },
        sections: [
          { id: "sec_1", kind: "narrative", markdown: row.title + " · 本周销售与库存复盘\n\n门店对账已完成。".repeat(60) },
        ],
      },
    });
  });
  await page.route("**/api/v1/canvas/cv_*/status", (route) => {
    const row = reports.find((item) => route.request().url().includes(item.canvas_id))!;
    if (route.request().method() === "POST") {
      row.effective_status = row.status = route.request().postDataJSON().status;
      row.event_at = edited;
      reports.sort((a, b) => a.event_at.localeCompare(b.event_at));
    }
    return route.fulfill({ json: { status: row.status, effective_status: row.effective_status } });
  });
  return calls;
}
