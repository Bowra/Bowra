import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { catalogText } from "@/__tests__/catalog-glyph";
import { renderIntl } from "@/__tests__/intl-render";
import type { CreditActivationAttentionItem, CreditSummary } from "@/lib/admin-credits-api";

vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { SummaryCard } from "./summary-card";

afterEach(cleanup);

function attentionItem(overrides: Partial<CreditActivationAttentionItem>): CreditActivationAttentionItem {
  return {
    attention_item_id: "cai_1",
    team_id: "team_a",
    user_id: "u_power",
    workspace_id: null,
    policy_key: "low_balance_power_user",
    state: "open",
    severity: "warning",
    severity_rank: 2,
    primary_segment: "low_balance_power_user",
    segment_flags: ["low_balance_power_user"],
    attention_reason: "Power user is running low on credits",
    evidence: { email: "power@example.com", balance_pct: 0.08 },
    recommended_action_key: "grant_credit",
    recommended_action: {
      key: "grant_credit",
      label: "Grant credits",
      allowed: true,
      disabled_reason: null,
      capability_required: "credits:grant",
    },
    opened_at: "2026-12-01T00:00:00Z",
    expires_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    resolved_at: null,
    ...overrides,
  };
}

function summary(items: CreditActivationAttentionItem[]): CreditSummary {
  return {
    team: { balance: 2_000, quota: 10_000, period_start: null, last_reset_at: null },
    last_30d: { spend: 1_200, turns: 12, tokens_in: 10_000, tokens_out: 5_000 },
    active_users_7d: 3,
    total_users_active: 5,
    view_attention: [],
    view_top_users: [],
    view_top_workspaces: [],
    activation_attention: items,
  };
}

const zh = (key: string, values?: Record<string, string | number>) => catalogText("zh-CN", `admin.credits.${key}`, values);

describe("SummaryCard", () => {
  it("writes each attention reason from its policy key and keeps the server sentence only for unknown policies", () => {
    renderIntl(
      <SummaryCard
        summary={summary([
          attentionItem({}),
          attentionItem({
            attention_item_id: "cai_2",
            user_id: "u_other",
            policy_key: "future_policy",
            primary_segment: "future_policy",
            attention_reason: "Server-side reason",
            evidence: { email: "other@example.com" },
          }),
        ])}
        loading={false}
        error={null}
        onRetry={() => {}}
        onAttentionAction={() => {}}
        onAttentionStateChange={() => {}}
      />,
    );

    expect(screen.getByText(zh("attention_reason_low_balance_power_user"))).toBeTruthy();
    expect(screen.queryByText("Power user is running low on credits")).toBeNull();
    expect(screen.getByText("Server-side reason")).toBeTruthy();
  });

  it("keeps the recommended action secondary in every attention row", () => {
    renderIntl(
      <SummaryCard
        summary={summary([attentionItem({})])}
        loading={false}
        error={null}
        onRetry={() => {}}
        onAttentionAction={() => {}}
        onAttentionStateChange={() => {}}
      />,
    );

    const action = screen.getByRole("button", { name: zh("attention_action_grant_credit") });
    expect(action.className).toContain("settings-button--secondary");
    expect(document.querySelectorAll(".settings-button--primary")).toHaveLength(0);
  });

  it("names the credit unit and the usage line in words", () => {
    renderIntl(
      <SummaryCard summary={summary([])} loading={false} error={null} onRetry={() => {}} />,
    );

    expect(screen.getByText(zh("credit_amount", { amount: "2.0k / 10k", count: 10_000 }))).toBeTruthy();
    expect(screen.getByText(zh("team_pool_used_pct", { pct: 80 }))).toBeTruthy();
    expect(screen.getByText(zh("last_30d_activity", { turns: 12, tokens: "15k" }))).toBeTruthy();
    expect(document.body.textContent).not.toContain("⚡");
  });
});
