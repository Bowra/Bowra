import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
const params = vi.hoisted(() => ({ value: { name: "consultant" } as { name: string } }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ replace }) }));
vi.mock("next/navigation", () => ({ useParams: () => params.value }));

import LegacyRedirect from "./page";
import LegacyBuiltinAgentPage, { generateStaticParams } from "./[name]/page";
import { BUILTIN_SUBAGENT_NAMES } from "@/lib/team-settings-paths";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("former Team settings › built-in Agents (IA P3 B2)", () => {
  it("opens My Agents › 内置智能体 with the query and hash", async () => {
    window.history.replaceState(null, "", "/team/settings/subagents/?capability_return=team#compute");
    render(<LegacyRedirect />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/agents/manage/builtin/?capability_return=team#compute"));
  });

  it("keeps an old Owner deep link going to that Agent in My Agents", async () => {
    window.history.replaceState(null, "", "/team/settings/subagents/?agent_id=osa_1&section=history#config");
    render(<LegacyRedirect />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/agents/manage/configure/?agent_id=osa_1&section=history#config"));
  });

  it("opens a built-in Agent's page in My Agents with the query and hash", async () => {
    params.value = { name: "kb-analyst" };
    window.history.replaceState(null, "", "/team/settings/subagents/kb-analyst/?from=help#skills");
    render(<LegacyBuiltinAgentPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/agents/manage/builtin/kb-analyst/?from=help#skills"));
  });

  it("still renders one redirect per built-in Agent in the static export", () => {
    expect(generateStaticParams()).toEqual(BUILTIN_SUBAGENT_NAMES.map((name) => ({ name })));
  });
});
