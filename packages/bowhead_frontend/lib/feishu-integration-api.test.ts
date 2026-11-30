// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

import { prepareFeishuBindingProof } from "./feishu-integration-api";

afterEach(() => vi.unstubAllGlobals());

it("starts bot verification for the selected Feishu binding session", async () => {
  const post = vi.fn(async () =>
    Response.json({ command: "/bind test-command" }),
  );
  vi.stubGlobal("fetch", post);

  await expect(prepareFeishuBindingProof("session_1", "bot")).resolves.toEqual({
    command: "/bind test-command",
  });
  expect(post).toHaveBeenCalledWith(
    "/api/v1/integrations/feishu/bindings/session_1/proof",
    expect.objectContaining({
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ method: "bot" }),
    }),
  );
});
