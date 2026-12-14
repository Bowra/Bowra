"use client";

/**
 * 动态 side column (FR27): this week's counts per chip (a row selects that chip), the team's most used Agents from the
 * existing ranking (only Agents at least five people used), and, for an Agent owner only, what happened to their
 * Agents this week. Counts only; no names of the people behind them.
 */
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { FeedFilter, FeedRail as Rail } from "@/lib/feed-api";

interface FeedRailProps {
  rail: Rail | null;
  onFilter: (filter: FeedFilter) => void;
}

export function FeedRail({ rail, onFilter }: FeedRailProps) {
  const t = useTranslations("feed");
  if (!rail) return null;
  return (
    <aside className="feed-rail" aria-label={t("rail.label")}>
      <section className="feed-rail-section">
        <h2 className="feed-rail-title">{t("rail.week", { space: rail.space })}</h2>
        <ul className="feed-rail-list">
          {rail.week.map((row) => (
            <li key={row.filter}>
              <Button variant="ghost" size="sm" className="feed-rail-row" onClick={() => onFilter(row.filter)}>
                <span>{t(`filter.${row.filter}`)}</span>
                <span className="feed-rail-count">{row.count}</span>
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <section className="feed-rail-section">
        <h2 className="feed-rail-title">{t("rail.popular")}</h2>
        {rail.team_popular.length ? (
          <ul className="feed-rail-list">
            {rail.team_popular.map((agent) => (
              <li key={agent.agent_id} className="feed-rail-item">
                <span>{agent.name}</span>
                <span className="feed-rail-count">{t("rail.people", { count: agent.people })}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="feed-rail-note">{t("rail.popularEmpty")}</p>
        )}
      </section>
      {rail.yours ? (
        <section className="feed-rail-section">
          <h2 className="feed-rail-title">{t("rail.yours")}</h2>
          <ul className="feed-rail-list">
            <li className="feed-rail-item">{t("rail.yoursUses", { count: rail.yours.uses })}</li>
            <li className="feed-rail-item">{t("rail.yoursEval", { count: rail.yours.eval_runs })}</li>
            <li className="feed-rail-item">{t("rail.yoursCoach", { count: rail.yours.coach_proposals })}</li>
          </ul>
        </section>
      ) : null}
    </aside>
  );
}
