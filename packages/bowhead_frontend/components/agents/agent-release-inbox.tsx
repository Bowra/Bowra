"use client";

import { agentReleaseReviewHref } from "@/lib/agent-navigation";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { listAgentReleaseInbox, type AgentReleaseInboxItem } from "@/lib/agents-api";
import { appPath } from "@/lib/base-path";
import { formatDateTime } from "@/lib/locale";
import { useAgentReleaseBarCapability } from "@/lib/use-agent-release-bar-capability";
import { agentArtworkStyle } from "./agent-artwork";
import { agentMark } from "./agent-mark";
import { EmptyState } from "@/components/ui/state-block";

function formatDate(value: string, locale: string): string {
  return formatDateTime(value, locale, { dateStyle: "medium" }) || value;
}

export function AgentReleaseInbox({ totalCount = 0 }: { totalCount?: number }) {
  const t = useTranslations("agents_marketplace");
  const locale = useLocale();
  // FEATURE_AGENT_RELEASE_BAR: 开始审批 is a secondary action on every row (design §9).
  const queueV2 = useAgentReleaseBarCapability();
  const [items, setItems] = useState<AgentReleaseInboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void listAgentReleaseInbox().then((result) => {
      if (cancelled) return;
      setItems(result.items);
      setError(false);
    }).catch(() => {
      if (!cancelled) setError(true);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [reloadToken]);

  const count = Math.max(totalCount, items.length);
  // The 待审批 tab already names this page, so there is no card title; one line gives the count and what is reviewed,
  // in the same form as the 团队智能体 summary line.
  return (
    <section className="am-release-inbox" aria-label={t("release_inbox_title")} aria-busy={loading}>
      {!error && !loading && items.length ? (
        <p className="am-mt-summary">
          <span>{t.rich("release_inbox_count", { count, b: (chunks) => <b>{chunks}</b> })}</span>
          <span aria-hidden="true">·</span>
          <span>{t("release_inbox_body")}</span>
        </p>
      ) : null}
      <div className="am-release-inbox-card">
      {error ? <EmptyState kind="error" layout="list" title={t("release_inbox_failed")} primaryAction={{ label: t("retry"), onClick: () => setReloadToken((value) => value + 1) }} /> : loading ? <div className="am-release-inbox-loading"><i /><i /></div> : items.length ? (
        <div className="am-release-inbox-list" data-layout={queueV2 ? "v2" : undefined}>
          {items.map((item) => (
            <a key={item.candidate_id} href={appPath(agentReleaseReviewHref(item.agent_id, item.candidate_id))}>
              <span className="am-management-mark" style={agentArtworkStyle(`${item.agent_id}:${item.display_name}`)}>{agentMark(item.display_name)}</span>
              <div><h3>{item.display_name}</h3><p>{t("release_inbox_request", { audience: t(`release_audience_${item.audience.mode}` as never), risk: t(`risk_${item.risk.level ?? "unknown"}` as never) })}</p><small>{formatDate(item.submitted_at, locale)}</small></div>
              <span>{t("release_review_action")}</span>
            </a>
          ))}
        </div>
      ) : <EmptyState layout="list" title={t("release_inbox_empty_title")} body={t("release_inbox_empty_body")} />}
      </div>
    </section>
  );
}
