import { beforeEach, describe, expect, it, vi } from "vitest";
import { appFetch } from "@/lib/base-path";
import { saveDepartment } from "./admin-access-api";

vi.mock("@/lib/base-path", () => ({ appFetch: vi.fn() }));

const api = vi.mocked(appFetch);
const retire = { department_id: "dept_east", name: "East", parent_id: null, revision: "v1", retire: true };
const tree = (revision = "v1", id = "dept_east") => Response.json({ revision, items: [{ id, name: "East" }] });
const interrupted = () => new TypeError("Connection interrupted");
const save = () => saveDepartment("team_a", retire);

describe("department retirement", () => {
  beforeEach(() => {
    api.mockReset();
  });

  it("checks the original ID in the same team after losing a response, even if the name has been reused", async () => {
    api.mockRejectedValueOnce(interrupted()).mockResolvedValueOnce(tree("v3", "replacement"));
    await expect(save()).resolves.toEqual({ id: "dept_east" });
    expect(api).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenLastCalledWith(
      "/api/v1/teams/team_a/departments",
      expect.objectContaining({
        cache: "no-store",
        headers: { "X-Team-Id": "team_a" },
      }),
    );
  });

  it("retries only the original revision and rechecks if the second response is also lost", async () => {
    api
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(tree())
      .mockRejectedValueOnce(interrupted())
      .mockResolvedValueOnce(tree());
    await expect(save()).rejects.toMatchObject({ code: "retirement_interrupted" });
    expect(api.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["POST", "GET", "POST", "GET"]);
    expect(api.mock.calls[2]).toEqual(api.mock.calls[0]);
  });

  it("recovers from one interruption when the saved revision is unchanged", async () => {
    api
      .mockRejectedValueOnce(interrupted())
      .mockResolvedValueOnce(tree())
      .mockResolvedValueOnce(Response.json({ id: "dept_east" }));
    await expect(save()).resolves.toEqual({ id: "dept_east" });
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("refuses to replay across a new hierarchy revision", async () => {
    api.mockRejectedValueOnce(interrupted()).mockResolvedValueOnce(tree("v2"));
    await expect(save()).rejects.toMatchObject({ code: "department_stale" });
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("accepts a stale response only after verifying the department is gone", async () => {
    api
      .mockResolvedValueOnce(Response.json({ detail: { code: "department_stale" } }, { status: 409 }))
      .mockResolvedValueOnce(tree("v2", "other"));
    await expect(save()).resolves.toEqual({ id: "dept_east" });
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("does not replay on lost connectivity, authorization failure or creation", async () => {
    api.mockRejectedValueOnce(interrupted()).mockRejectedValueOnce(interrupted());
    await expect(save()).rejects.toMatchObject({ code: "retirement_unconfirmed" });
    expect(api).toHaveBeenCalledTimes(2);
    api.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(save()).rejects.toMatchObject({ status: 403 });
    expect(api).toHaveBeenCalledTimes(3);
    api.mockRejectedValueOnce(interrupted());
    await expect(saveDepartment("team_a", { ...retire, department_id: null, retire: false })).rejects.toThrow(
      TypeError,
    );
    expect(api).toHaveBeenCalledTimes(4);
  });
});
