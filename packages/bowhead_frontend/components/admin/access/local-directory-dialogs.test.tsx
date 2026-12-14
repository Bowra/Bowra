import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import * as access from "@/lib/admin-access-api";
import { fetchAdminMembers } from "@/lib/admin-members-api";
import { OrganizationProfileDialog, RuleGroupDialog } from "./local-directory-dialogs";

vi.mock("@/lib/admin-access-api", async (original) => ({
  ...(await original<typeof import("@/lib/admin-access-api")>()),
  fetchDepartments: vi.fn(),
  previewOrganizationProfile: vi.fn(),
  saveGroupRule: vi.fn(),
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

const units = {
  revision: "tree-1",
  items: ["East", "West"].map((area) => ({
    id: area.toLowerCase(),
    name: "Sales",
    path: area + " / Sales",
    parent_id: area + "-root",
    depth: 1,
    member_count: 1,
  })),
};

it("replaces a member's affiliations together, leaving the independent name unchanged", async () => {
  vi.mocked(access.fetchDepartments).mockResolvedValue(units);
  vi.mocked(access.previewOrganizationProfile).mockResolvedValue({
    added: ["West leads"],
    removed: ["East leads"],
    retained_by_name: ["Legacy leads"],
  });
  vi.mocked(access.fetchOrganizationProfile).mockResolvedValue({
    department: "Legacy",
    department_ids: ["east"],
    title: "Lead",
    manager_id: null,
    manager_label: null,
    revision: 3,
  });
  vi.mocked(fetchAdminMembers).mockResolvedValue({ items: [] } as unknown as Awaited<
    ReturnType<typeof fetchAdminMembers>
  >);
  renderIntl(<OrganizationProfileDialog teamId="t" departmentsEnabled memberId="u" name="Pat" onClose={vi.fn()} />, {
    locale: "en-US",
  });
  fireEvent.click(await screen.findByRole("checkbox", { name: "West / Sales" }));
  expect(screen.getByRole("checkbox", { name: "East / Sales" })).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: "East / Sales" }));
  expect(await screen.findByText("Legacy leads")).toBeVisible();
  expect(screen.getByText("East leads")).toBeVisible();
  expect(screen.getByText("West leads")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(access.saveOrganizationProfile).toHaveBeenCalledWith("t", "u", {
      department: "Legacy",
      department_ids: ["west"],
      directory_revision: "tree-1",
      title: "Lead",
      manager_id: null,
      revision: 3,
    }),
  );
});

it("shows both sides of a conversion and requires a fresh preview after a concurrent change", async () => {
  vi.mocked(access.fetchDepartments).mockResolvedValue(units);
  const added = [{ user_id: "new", display_name: "Sam", email: "sam@example.org" }];
  const removed = [{ user_id: "old", display_name: "Lee", email: "lee@example.org" }];
  vi.mocked(access.previewGroupRule).mockResolvedValue({
    total: 1,
    token: "refresh",
    items: added,
    added,
    removed,
    added_count: 1,
    removed_count: 1,
  });
  vi.mocked(access.saveGroupRule).mockRejectedValueOnce(new access.AdminAccessError(409, "preview_stale", ""));
  const saved = vi.fn();
  const group = {
    id: "old-group",
    name: "Sales",
    membership_rule: { department: "Sales", title: "Lead", revision: 4 },
  } as access.AccessGroup;
  renderIntl(<RuleGroupDialog teamId="t" departmentsEnabled group={group} onClose={vi.fn()} onSaved={saved} />, {
    locale: "en-US",
  });
  fireEvent.change(await screen.findByLabelText("Department"), { target: { value: "west" } });
  fireEvent.click(screen.getByLabelText("Include subdepartments"));
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  expect(await screen.findByText("Joining (1)")).toBeVisible();
  expect(screen.getByText("Leaving (1)")).toBeVisible();
  expect(screen.getByText("Lee · lee@example.org")).toBeVisible();
  expect(access.previewGroupRule).toHaveBeenLastCalledWith("t", {
    group_id: "old-group",
    department: "",
    department_id: "west",
    include_descendants: true,
    title: "Lead",
  });
  fireEvent.click(save);
  expect(await screen.findByText(/rule preview is out of date/)).toBeVisible();
  expect(save).toBeDisabled();
  expect(saved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect(saved).toHaveBeenCalledWith("old-group"));
  expect(access.saveGroupRule).toHaveBeenLastCalledWith("t", "old-group", {
    revision: 4,
    department: "",
    department_id: "west",
    title: "Lead",
    include_descendants: true,
    preview_token: "refresh",
  });
});
