/**
 * Credit dialogs on the configuration form rules (config-form S9): labelled fields, problems named under the field
 * instead of a disabled button, 「可选」 on the optional reason, and a prompt before discarding typed values.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { CreditUserRow } from "@/lib/admin-credits-api";

import { EditUserModal } from "./edit-user-modal";
import { GrantCreditModal } from "./grant-credit-modal";
import { TeamQuotaModal } from "./team-quota-modal";

const user: CreditUserRow = {
  user_id: "usr_test",
  email: "member@example.com",
  display_name: "Member",
  tier: "pro",
  status: "active",
  credit_balance: 100,
  credit_quota: 1_000,
  credit_period_start: null,
  spend_30d: 0,
  last_activity_at: null,
  is_team_admin: false,
  attention_score: 0,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("credit dialogs", () => {
  it("grant: names a bad amount under the field, marks the reason optional, and asks before discarding", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    const onClose = vi.fn();
    renderIntl(<GrantCreditModal user={user} onClose={onClose} onSuccess={vi.fn()} />);
    expect(screen.getByRole("textbox", { name: "原因 可选" })).toBeTruthy();
    const amount = screen.getByRole("spinbutton", { name: "数额" });
    fireEvent.change(amount, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "发放" }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText("金额必须在 1 到 1,000,000 之间").closest(".settings-field")?.querySelector("input")).toBe(amount);

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("team quota: the confirm button stays enabled and names a short reason under the field", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    renderIntl(<TeamQuotaModal currentQuota={1000} onClose={vi.fn()} onSuccess={vi.fn()} />);
    // The current quota is shown as text, not as a disabled input.
    expect(screen.getByText("1,000")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: /确认/ }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "理由" }), { target: { value: "预算" } });
    expect(screen.getByText("还需 8 个字符")).toBeTruthy();
    fireEvent.click(confirm);
    expect(fetchSpy).not.toHaveBeenCalled();
    // One line says what is missing: the error replaces the counter until the next edit.
    expect(screen.getByText("理由至少要 10 个字符，还差 8 个。")).toBeTruthy();
    expect(screen.queryByText("还需 8 个字符")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "理由" })));
    fireEvent.change(screen.getByRole("textbox", { name: "理由" }), { target: { value: "预算追加" } });
    expect(screen.queryByText(/理由至少要 10 个字符/)).toBeNull();
    expect(screen.getByText("还需 6 个字符")).toBeTruthy();
  });

  it("edit user: an out-of-range quota is named under the quota field", () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    renderIntl(<EditUserModal user={user} capabilities={{ credit_user_tier_write: true, credit_user_quota_write: true } as never} onClose={vi.fn()} onSaved={vi.fn()} />);
    const quota = screen.getByRole("spinbutton", { name: "配额" });
    fireEvent.change(quota, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText("配额必须在 1 到 999,999,999 之间").closest(".settings-field")?.querySelector("input")).toBe(quota);
  });
});
