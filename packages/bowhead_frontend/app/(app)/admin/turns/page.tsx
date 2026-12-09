"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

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
  fetchRecentTurns,
  type AdminTurnContextDTO,
  type AdminTurnTraceDTO,
  type MemoryPackSnapshotDTO,
  type RecentTurn,
} from "@/lib/api";
import { appPath } from "@/lib/base-path";
import { formatDateTime } from "@/lib/locale";
import { shouldPollTurnTrace, traceTime } from "@/lib/turn-execution-trace";
import { withHttpFailureReason } from "@/lib/user-facing-error";
import { useFileDownload } from "@/lib/use-file-download";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";

import { TurnTrace } from "./turn-trace";

const TRACE_POLL_MS = 2500;
const PROMPT_SETTLE_MS = 15_000;
const RECENT_LIMIT = 200;

/** Merge recent Turns by Turn ID, newest first, keeping a known Session over an unknown one. */
function mergeRecent(first: RecentTurn[], second: RecentTurn[]): RecentTurn[] {
  const merged = new Map<string, RecentTurn>();
  for (const turn of [...first, ...second]) {
    const known = merged.get(turn.turn_id);
    if (!known) merged.set(turn.turn_id, turn);
    else if (!known.session_id && turn.session_id) merged.set(turn.turn_id, { ...known, session_id: turn.session_id });
  }
  return [...merged.values()].slice(0, RECENT_LIMIT);
}

export default function TurnsPage() {
  const tT = useTranslations("admin_turns");
  const auth = useAuthRedirect({ requireTeamAdmin: true });
  const [recent, setRecent] = useState<RecentTurn[]>([]);
  // Until the recent list answers, the picker says it is loading rather than "0 turns" and "No matches".
  const [recentLoading, setRecentLoading] = useState(true);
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
  // The Turns of a Session opened from the box, kept apart from the recent list so older Sessions show in full.
  const [sessionTurns, setSessionTurns] = useState<{ sessionId: string; turns: RecentTurn[] } | null>(null);
  const [opening, setOpening] = useState(false);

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
    void fetchRecentTurns(RECENT_LIMIT, controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return;
        setRecent((current) => mergeRecent(current, loaded));
        setRecentLoading(false);
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setErr(shownError(withHttpFailureReason(tT("list_failed_notice"), reason, { read: true }), reason));
        setRecentLoading(false);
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
      const [latest] = await fetchRecentTurns(1, signal);
      if (signal.aborted || activeLoadRef.current !== previousLoad) return;
      if (latest) {
        setRecent((current) => mergeRecent([latest], current));
        setQ(latest.turn_id);
        load(latest.turn_id);
      }
    } catch (reason) {
      if (!signal.aborted) setErr(shownError(withHttpFailureReason(tT("list_failed_notice"), reason, { read: true }), reason));
    } finally {
      if (!signal.aborted) setLatestLoading(false);
    }
  }

  /** Open what the box holds: a Turn ID as it is, anything else as a Session ID, at that Session's newest Turn. */
  const open = useCallback(async (value: string) => {
    const input = value.trim();
    if (!input) return;
    if (input.startsWith("t_")) {
      load(input);
      return;
    }
    latestLoadRef.current?.abort();
    const request = new AbortController();
    latestLoadRef.current = request;
    const { signal } = request;
    const previousLoad = activeLoadRef.current;
    setOpening(true);
    try {
      const turns = await fetchRecentTurns(RECENT_LIMIT, signal, input);
      if (signal.aborted || activeLoadRef.current !== previousLoad) return;
      if (turns.length === 0) {
        setErr(shownError(tT("session_not_found_notice", { id: input })));
        return;
      }
      setSessionTurns({ sessionId: input, turns });
      setQ(input);
      load(turns[0].turn_id);
    } catch (reason) {
      if (!signal.aborted) setErr(shownError(withHttpFailureReason(tT("list_failed_notice"), reason, { read: true }), reason));
    } finally {
      if (!signal.aborted) setOpening(false);
    }
  }, [load, tT]);

  useEffect(() => {
    if (auth.status !== "authed") return;
    if (initialTurnLoadedRef.current) return;
    const init = initialTurnIdRef.current;
    if (!init) return;
    initialTurnLoadedRef.current = true;
    void open(init);
  }, [auth.status, open]);

  // The filter matches a Turn ID or a Session ID, so a pasted Session lists its recent Turns. A Session opened with
  // Load lists all of its Turns, also when they are older than the recent list.
  const needle = q.trim();
  const openedSession = sessionTurns && needle === sessionTurns.sessionId ? sessionTurns : null;
  const listed = openedSession ? openedSession.turns : recent;
  const filtered = needle
    ? listed.filter((turn) => turn.turn_id.includes(needle) || (turn.session_id ?? "").includes(needle))
    : listed;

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
            <Button variant="primary" loading={opening} disabled={!q.trim() || opening} onClick={() => void open(q)}>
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

          {selected && trace?.context && trace.turn_id === selected ? (
            <TurnContext turnId={selected} context={trace.context} />
          ) : null}

          <div className="legacy-turns-layout">
            <div className="legacy-turns-ids">
              <div className="legacy-turns-ids-head">
                {openedSession
                  ? tT("session_turns", { n: openedSession.turns.length })
                  : recentLoading
                    ? tT("loading")
                    : tT("recent", { n: recent.length })}
              </div>
              {filtered.map(({ turn_id: tid, session_id: sessionId }) => (
                <Button
                  key={tid}
                  variant="plain"
                  wrap
                  aria-current={selected === tid ? "true" : undefined}
                  aria-label={sessionId ? tT("recent_item_label", { turn: tid, session: sessionId }) : undefined}
                  onClick={() => load(tid)}
                  className={`legacy-turns-id${selected === tid ? " is-selected" : ""}`}
                >
                  <span>{tid}</span>
                  {sessionId ? <span className="legacy-turns-id-session">{sessionId}</span> : null}
                </Button>
              ))}
              {!openedSession && recentLoading ? (
                <LoadingSkeleton rows={4} label={tT("loading")} />
              ) : filtered.length === 0 ? (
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

/** The selected Turn's complete identifiers and owner, matching the credit ledger and the chat. */
function TurnContext({ turnId, context }: { turnId: string; context: AdminTurnContextDTO }) {
  const t = useTranslations("admin_turns");
  const locale = useLocale();
  const member = [context.user_display_name, context.user_email].filter(Boolean).join(" · ");
  const startedAt = context.started_at ? formatDateTime(context.started_at, locale, { dateStyle: "medium", timeStyle: "medium" }) : "";
  return (
    <dl className="turns-context" data-testid="admin-replay-context">
      <dt>{t("context_turn")}</dt>
      <dd className="turns-context-id">{turnId}</dd>
      <dt>{t("context_session")}</dt>
      <dd className="turns-context-id">{context.session_id}</dd>
      <dt>{t("context_member")}</dt>
      <dd>
        {member ? <>{member} · </> : null}
        <span className="turns-context-id">{context.user_id}</span>
      </dd>
      <dt>{t("context_space")}</dt>
      <dd>
        {context.space_name ? <>{context.space_name} · </> : null}
        <span className="turns-context-id">{context.workspace_id}</span>
      </dd>
      {startedAt ? (
        <>
          <dt>{t("context_started_at")}</dt>
          <dd>{startedAt}</dd>
        </>
      ) : null}
    </dl>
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
  const locale = useLocale();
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
          {/* The Turn, member and Space are shown once, in the context above the trace. */}
          <div className="legacy-turns-kv">
            <div className="legacy-turns-k">{t("snapshot_pack_version")}</div>
            <div>{snapshot.pack_version}</div>
            <div className="legacy-turns-k">{t("snapshot_char_count")}</div>
            <div>{snapshot.char_count}</div>
            <div className="legacy-turns-k">{t("snapshot_created_at")}</div>
            <div>{formatDateTime(snapshot.created_at, locale, { dateStyle: "medium", timeStyle: "medium" }) || snapshot.created_at}</div>
            <div className="legacy-turns-k">{t("snapshot_sections")}</div>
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
