import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import * as access from "@/lib/admin-access-api";
import { fetchAdminMembers } from "@/lib/admin-members-api";
import { OrganizationProfileDialog, RuleGroupDialog } from "./local-directory-dialogs";

vi.mock("@/lib/admin-access-api", async (original) => ({
  ...(await original<typeof import("@/lib/admin-access-api")>()),
  fetchOrganizationProfile: vi.fn(),
  saveOrganizationProfile: vi.fn(),
  previewGroupRule: vi.fn(),
  createAccessGroup: vi.fn(),
}));
vi.mock("@/lib/admin-members-api", async (original) => ({
  ...(await original<typeof import("@/lib/admin-members-api")>()),
  fetchAdminMembers: vi.fn(),
}));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

it("saves a member profile with a manager selected from the Team roster", async () => {
  vi.mocked(access.fetchOrganizationProfile).mockResolvedValue({
    department: "",
    title: "",
    manager_id: null,
    manager_label: null,
    revision: 2,
  });
  vi.mocked(fetchAdminMembers).mockResolvedValue({
    items: [{ user_id: "lead", display_name: "Lee", email: "lee@example.org" }],
  } as Awaited<ReturnType<typeof fetchAdminMembers>>);
  const close = vi.fn();
  renderIntl(<OrganizationProfileDialog teamId="retail" memberId="employee" name="Pat" onClose={close} />, {
    locale: "en-US",
  });
  fireEvent.change(await screen.findByLabelText("Department"), { target: { value: "East" } });
  fireEvent.change(screen.getByLabelText("Job title"), { target: { value: "Manager" } });
  await screen.findByRole("option", { name: /Lee/ });
  fireEvent.change(screen.getByRole("combobox", { name: "Direct manager" }), { target: { value: "lead" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(access.saveOrganizationProfile).toHaveBeenCalledWith("retail", "employee", {
    department: "East",
    title: "Manager",
    manager_id: "lead",
    revision: 2,
  });
});

it("previews matching members and creates a group with the same conditions", async () => {
  vi.mocked(access.previewGroupRule).mockResolvedValue({
    total: 1,
    items: [{ user_id: "emp", display_name: "Pat", email: "pat@example.org" }],
  });
  vi.mocked(access.createAccessGroup).mockResolvedValue({ id: "grp_sales" } as access.AccessGroup);
  const saved = vi.fn();
  renderIntl(<RuleGroupDialog teamId="retail" onClose={vi.fn()} onSaved={saved} />, { locale: "en-US" });
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "East managers" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "East" } });
  fireEvent.change(screen.getByLabelText("Job title"), { target: { value: "Manager" } });
  await screen.findByText("Pat · pat@example.org");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith("grp_sales"));
  expect(access.createAccessGroup).toHaveBeenCalledWith(
    { name: "East managers", membership_rule: { department: "East", title: "Manager" } },
    "retail",
  );
});
