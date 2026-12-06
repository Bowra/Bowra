"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { AdminShell } from "@/components/admin-shell";
import { ErrorDiagnosticsInline, type ShownError, shownError } from "@/components/error-notice";
import { AdminRouteState } from "@/components/shell/AdminRouteState";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AccessWhoCanHelpWhenEnabled } from "@/components/access/access-request-panel";
import { Disclosure } from "@/components/ui/disclosure";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { EmptyState } from "@/components/ui/state-block";
import { useAuthRedirect } from "@/lib/auth/use-auth-redirect";
import {
  adminTurnTraceUrl,
  fetchAdminTurnSnapshot,
  fetchAdminTurnTrace,
  fetchTurnIds,
  type AdminTurnTraceDTO,
  type MemoryPackSnapshotDTO,
} from "@/lib/api";
import { appPath } from "@/lib/base-path";
import { shouldPollTurnTrace, traceTime } from "@/lib/turn-execution-trace";
import { withHttpFailureReason } from "@/lib/user-facing-error";
import { useFileDownload } from "@/lib/use-file-download";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";

import { TurnTrace } from "./turn-trace";

const TRACE_POLL_MS = 2500;
const PROMPT_SETTLE_MS = 15_000;

export default function TurnsPage() {
  const tT = useTranslations("admin_turns");
  const auth = useAuthRedirect({ requireTeamAdmin: true });
  const [ids, setIds] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [trace, setTrace] = useState<AdminTurnTraceDTO | null>(null);
  const [observedAt, setObservedAt] = useState(0);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [snapshot, setSnapshot] = useState<MemoryPackSnapshotDTO | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotErr, setSnapshotErr] = useState<ShownError | null>(null);
  const [err, setErr] = useState<ShownError | null>(null);
  const initialTurnIdRef = useRef<string | null>(null);
  const initialTurnLoadedRef = useRef(false);
  const activeLoadRef = useRef<AbortController | null>(null);
  const latestLoadRef = useRef<AbortController | null>(null);
  const [latestLoading, setLatestLoading] = useState(false);

  useEffect(() => {
    // Read initial id from the query string; defer actual loading until authentication succeeds.
    const u = new URL(window.location.href);
    const init = u.searchParams.get("id");
    if (init) {
      initialTurnIdRef.current = init;
      setQ(init);
      setSelected(init);
    }
  }, []);

  useEffect(() => {
    if (auth.status !== "authed") return;
    const controller = new AbortController();
    void fetchTurnIds(200, controller.signal).then(
      (recent) => {
        if (!controller.signal.aborted) setIds((current) => [...new Set([...current, ...recent])].slice(0, 200));
      },
      (reason: unknown) => {
        if (!controller.signal.aborted) setErr(shownError(withHttpFailureReason(tT("list_failed_notice"), reason, { read: true }), reason));
      },
    );
    return () => controller.abort();
    // A locale change does not restart the recent list request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.status]);

  useEffect(() => {
    if (auth.status !== "authed") return;
    return () => {
      activeLoadRef.current?.abort();
      latestLoadRef.current?.abort();
      initialTurnLoadedRef.current = false;
    };
  }, [auth.status]);

  const load = useCallback((tid: string) => {
    activeLoadRef.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    activeLoadRef.current = controller;
    const url = new URL(window.location.href);
    if (url.searchParams.get("id") !== tid) {
      url.searchParams.set("id", tid);
      window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
    }

    setErr(null);
    setSelected(tid);
    setTrace(null);
    setEventsLoading(true);
    setSnapshot(null);
    setSnapshotLoading(true);
    setSnapshotErr(null);

    let pollTimer: number | undefined;
    signal.addEventListener("abort", () => window.clearTimeout(pollTimer), { once: true });
    async function readTrace() {
      try {
        const value = await fetchAdminTurnTrace(tid, signal);
        if (signal.aborted) return;
        setObservedAt(performance.now());
        setTrace(value);
        const lastEvent = traceTime(value.events.at(-1)?.occurred_at);
        const serverNow = traceTime(value.server_now);
        const recorderSettling = value.prompt_status === "available" && lastEvent !== undefined
          && serverNow !== undefined && serverNow - lastEvent < PROMPT_SETTLE_MS;
        if (shouldPollTurnTrace(value.events) || recorderSettling) pollTimer = window.setTimeout(readTrace, TRACE_POLL_MS);
      } catch (reason) {
        if (signal.aborted) return;
        setTrace(null);
        setErr(shownError(withHttpFailureReason(tT("events_failed_notice"), reason, { read: true }), reason));
      } finally {
        if (!signal.aborted) setEventsLoading(false);
      }
    }

    void readTrace();
    // The memory snapshot has its own access and can complete independently.
    void fetchAdminTurnSnapshot(tid).then(
      (value) => { if (!signal.aborted) setSnapshot(value); },
      (reason: unknown) => { if (!signal.aborted) setSnapshotErr(shownError(tT("snapshot_failed_notice"), reason)); },
    ).finally(() => { if (!signal.aborted) setSnapshotLoading(false); });
  }, [tT]);

  async function viewLatest() {
    setLatestLoading(true);
    const request = new AbortController();
    latestLoadRef.current = request;
    const { signal } = request;
    const previousLoad = activeLoadRef.current;
    try {
      const [latest] = await fetchTurnIds(1, signal);
      if (signal.aborted || activeLoadRef.current !== previousLoad) return;
      if (latest) {
        setIds((current) => [latest, ...current.filter((id) => id !== latest)].slice(0, 200));
        setQ(latest);
        load(latest);
      }
    } catch (reason) {
      if (!signal.aborted) setErr(shownError(withHttpFailureReason(tT("list_failed_notice"), reason, { read: true }), reason));
    } finally {
      if (!signal.aborted) setLatestLoading(false);
    }
  }

  useEffect(() => {
    if (auth.status !== "authed") return;
    if (initialTurnLoadedRef.current) return;
    const init = initialTurnIdRef.current;
    if (!init) return;
    initialTurnLoadedRef.current = true;
    void load(init);
  }, [auth.status, load]);

  const filtered = q ? ids.filter((i) => i.includes(q)) : ids;

  // 401 → useAuthRedirect bounced. Show placeholder while loading/redirecting.
  if (auth.status === "loading" || auth.status === "redirecting") {
    return (
      <AdminShell current="traces" mobileTitle={tT("title")}>
        <AdminRouteState title={tT("title")}>
          {tT("loading")}
        </AdminRouteState>
      </AdminShell>
    );
  }
  if (auth.status === "not_admin") {
    return (
      <AdminShell current="traces" mobileTitle={tT("title")}>
        <AdminRouteState title={tT("title")} tone="forbidden" aside={<AccessWhoCanHelpWhenEnabled scope="team" />}>
          {tT("not_authorized")}
        </AdminRouteState>
      </AdminShell>
    );
  }
  if (auth.status === "error") {
    return (
      <AdminShell current="traces" mobileTitle={tT("title")}>
        <AdminRouteState
          title={tT("title")}
          tone="error"
          aside={<ErrorDiagnosticsInline error={auth.errorCause} surface="route" />}
        >
          {tT("load_failed")}
        </AdminRouteState>
      </AdminShell>
    );
  }

  return (
    <AdminShell current="traces" mobileTitle={tT("title")}>
      <div className="admin-config-page">
        <div className="admin-config-page__content">
          <SettingsPageHeader title={tT("title")} description={tT("lead")} />

          <div className="legacy-turns-toolbar">
            <Input
              type="text"
              aria-label={tT("filter_placeholder")}
              placeholder={tT("filter_placeholder")}
              value={q}
              onChange={(event) => setQ(event.target.value)}
              className="legacy-turns-filter"
            />
            <Button variant="primary" disabled={!q.trim()} onClick={() => load(q.trim())}>
              {tT("load_btn")}
            </Button>
            <Button loading={latestLoading} disabled={latestLoading} onClick={viewLatest}>
              {tT("view_latest_btn")}
            </Button>
            {selected && trace?.events.length ? <DownloadTrace key={selected} turnId={selected} /> : null}
          </div>

          {err ? (
            <Banner tone="error" actions={<ErrorDiagnosticsInline error={err.error} surface="route" />}>
              {err.message}
            </Banner>
          ) : null}

          <div className="legacy-turns-layout">
            <div className="legacy-turns-ids">
              <div className="legacy-turns-ids-head">
                {tT("recent", { n: ids.length })}
              </div>
              {filtered.map((tid) => (
                <Button
                  key={tid}
                  variant="plain"
                  aria-current={selected === tid ? "true" : undefined}
                  onClick={() => load(tid)}
                  className={`legacy-turns-id${selected === tid ? " is-selected" : ""}`}
                >
                  {tid}
                </Button>
              ))}
              {filtered.length === 0 ? (
                <EmptyState kind="no-match" layout="inline" title={tT("no_match")} />
              ) : null}
            </div>

            <div className="legacy-turns-events">
              {!selected ? (
                <EmptyState layout="list" announce="off" title={tT("select_hint")} />
              ) : eventsLoading ? (
                <div data-testid="admin-replay-events-loading">
                  <LoadingSkeleton rows={4} label={tT("events_loading")} />
                </div>
              ) : trace?.events.length ? (
                <TurnTrace events={trace.events} prompts={trace.prompts} promptStatus={trace.prompt_status} serverNow={trace.server_now} observedAt={observedAt} />
              ) : !err ? (
                <div data-testid="admin-replay-events-empty">
                  <EmptyState layout="list" title={tT("events_empty")} />
                </div>
              ) : null}
            </div>
          </div>

          {/* V4 PRD-D-4-4: memory pack snapshot panel */}
          {selected ? (
            <MemoryPackSnapshotPanel
              snapshot={snapshot}
              loading={snapshotLoading}
              error={snapshotErr}
            />
          ) : null}
        </div>
      </div>
    </AdminShell>
  );
}


function DownloadTrace({ turnId }: { turnId: string }) {
  const t = useTranslations("admin_turns");
  const download = useFileDownload({
    downloadUrl: appPath(adminTurnTraceUrl(turnId) + "/download"),
    filename: `bowhead-turn-${turnId}.jsonl`,
    mime: "application/x-ndjson",
  });
  return (
    <>
      <Button onClick={download.download} loading={download.status === "downloading"} disabled={download.status === "downloading"}>
        {t("download_trace")}
      </Button>
      {download.status === "error" ? <Banner tone="error">{t("download_trace_failed")}</Banner> : null}
    </>
  );
}

function MemoryPackSnapshotPanel({
  snapshot,
  loading,
  error,
}: {
  snapshot: MemoryPackSnapshotDTO | null;
  loading: boolean;
  error: ShownError | null;
}) {
  const t = useTranslations("admin_turns");
  return (
    <section
      data-testid="admin-replay-snapshot"
      className="legacy-turns-snapshot"
    >
      <h2 className="legacy-turns-snapshot-title">
        {t("snapshot_title")}
      </h2>
      {loading ? (
        <EmptyState kind="loading" layout="list" title={t("loading")} />
      ) : error ? (
        <div data-testid="admin-replay-error">
          <EmptyState
            kind="error"
            layout="list"
            title={error.message}
            aside={<ErrorDiagnosticsInline error={error.error} surface="route" />}
          />
        </div>
      ) : snapshot === null ? (
        <div data-testid="admin-replay-empty">
          <EmptyState layout="list" title={t("snapshot_empty")} />
        </div>
      ) : (
        <>
          <div className="legacy-turns-kv">
            <div className="legacy-turns-k">turn_id</div>
            <div>{snapshot.turn_id}</div>
            <div className="legacy-turns-k">user_id</div>
            <div>{snapshot.user_id}</div>
            <div className="legacy-turns-k">team_id</div>
            <div>{snapshot.team_id ?? "—"}</div>
            <div className="legacy-turns-k">workspace_id</div>
            <div>{snapshot.workspace_id ?? "—"}</div>
            <div className="legacy-turns-k">pack_version</div>
            <div>{snapshot.pack_version}</div>
            <div className="legacy-turns-k">char_count</div>
            <div>{snapshot.char_count}</div>
            <div className="legacy-turns-k">created_at</div>
            <div>{snapshot.created_at}</div>
            <div className="legacy-turns-k">sections</div>
            <div data-testid="admin-replay-breakdown">
              {Object.entries(snapshot.sections_breakdown)
                .map(([k, v]) => `${k}: ${v}`)
                .join(" · ") || "—"}
            </div>
          </div>
          <Disclosure summary={t("snapshot_show_content", { count: snapshot.char_count })}>
            <pre
              data-testid="admin-replay-content"
              className="legacy-turns-content"
            >
              {snapshot.content}
            </pre>
          </Disclosure>
        </>
      )}
    </section>
  );
}
