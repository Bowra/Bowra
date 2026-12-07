"use client";

/**
 * A Team Plugin's change history (plugins page S2, FR15): one line per saved version, newest first, with who saved it,
 * when, and what changed against the version before. Owners and team administrators only; older versions load on
 * 显示更早的.
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { Badge } from "@/components/ui/badge";
import { ListTime } from "@/components/ui/list-time";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadMore } from "@/components/ui/load-more";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { SectionHeading } from "@/components/ui/section-heading";
import { EmptyState } from "@/components/ui/state-block";
import { Table } from "@/components/ui/table";
import { ApiError } from "@/lib/api-client";
import { listTeamPluginRevisions, type TeamPluginRevision } from "@/lib/team-plugins-api";
import { useRevisionChangeText } from "./plugin-change-text";
import styles from "./capability-center.module.css";

type HistoryRead =
  | { state: "loading" }
  | { state: "ready"; items: TeamPluginRevision[]; nextBefore: number | null }
  | { state: "failed"; error: unknown };

export function PluginHistorySection({
  pluginId,
  revision,
  names,
}: {
  pluginId: string;
  /** The Plugin's current revision: a new save reloads the history. */
  revision: number;
  names: { tool: (ref: string) => string; skill: (id: string) => string };
}) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const t = useTranslations("sidebar.centers");
  const phone = useListRowsLayout();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<HistoryRead>({ state: "loading" });
  const [more, setMore] = useState<{ loading: boolean; error: unknown }>({ loading: false, error: null });

  useEffect(() => {
    let cancelled = false;
    setRead({ state: "loading" });
    listTeamPluginRevisions(pluginId).then(
      (page) => {
        if (!cancelled) setRead({ state: "ready", items: page.items, nextBefore: page.next_before });
      },
      (error: unknown) => {
        if (!cancelled) setRead({ state: "failed", error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [pluginId, revision, attempt]);

  const loadMore = useCallback(async () => {
    if (read.state !== "ready" || read.nextBefore === null || more.loading) return;
    setMore({ loading: true, error: null });
    try {
      const page = await listTeamPluginRevisions(pluginId, read.nextBefore);
      setRead((current) =>
        current.state === "ready" ? { state: "ready", items: [...current.items, ...page.items], nextBefore: page.next_before } : current,
      );
      setMore({ loading: false, error: null });
    } catch (error) {
      setMore({ loading: false, error });
    }
  }, [pluginId, read, more.loading]);

  const describeChange = useRevisionChangeText(names);
  const changeText = (item: TeamPluginRevision) => describeChange(item.change);
  const versionCell = (item: TeamPluginRevision) => (
    <>
      {pd("revision_n", { n: item.revision })}
      {item.current ? (
        <Badge tone="positive" size="sm" className={styles.badge}>
          {pd("current")}
        </Badge>
      ) : null}
    </>
  );
  const label = pd("history_title");

  return (
    <section className={styles.detailSection} aria-labelledby="plugin-history-title" data-testid="plugin-history">
      <SectionHeading level={2} id="plugin-history-title" title={label} />
      <p className={styles.sectionLead}>{pd("history_desc")}</p>
      {read.state === "loading" ? (
        <LoadingSkeleton rows={3} label={pd("history_loading")} />
      ) : read.state === "failed" ? (
        <div className={styles.impactFailed}>
          <EmptyState
            kind="error"
            layout="inline"
            title={pd("history_failed")}
            primaryAction={
              read.error instanceof ApiError && read.error.status === 403 ? undefined : { label: t("retry"), onClick: () => setAttempt((value) => value + 1) }
            }
            data-testid="plugin-history-failed"
          />
          <ErrorDiagnosticsInline error={read.error} surface="settings" />
        </div>
      ) : (
        <>
          {phone ? (
            <ListRows label={label}>
              {read.items.map((item) => (
                <ListRow
                  key={item.revision}
                  title={versionCell(item)}
                  subtitle={changeText(item)}
                  meta={item.created_by_name || "—"}
                  status={<ListTime value={item.created_at} />}
                />
              ))}
            </ListRows>
          ) : (
            <Table label={label} className={styles.catalogTable} fixed columns={["7rem", "8rem", "8rem", null]}>
              <thead>
                <tr>
                  <th scope="col">{pd("col_revision")}</th>
                  <th scope="col">{pd("col_editor")}</th>
                  <th scope="col">{pd("col_time")}</th>
                  <th scope="col">{pd("col_change")}</th>
                </tr>
              </thead>
              <tbody>
                {read.items.map((item) => (
                  <tr key={item.revision}>
                    <td className={styles.nowrap}>{versionCell(item)}</td>
                    <td>{item.created_by_name || "—"}</td>
                    <td className={styles.nowrap}>
                      <ListTime value={item.created_at} />
                    </td>
                    <td>{changeText(item)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <LoadMore
            hasMore={read.nextBefore !== null}
            loading={more.loading}
            error={more.error || undefined}
            onLoadMore={loadMore}
            labels={{ more: pd("history_more") }}
          />
        </>
      )}
    </section>
  );
}
