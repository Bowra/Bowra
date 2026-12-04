import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { ShareConsequences } from "./agent-config-v2";

const copyLink = (text: () => string) => ({ label: "Copy link for members", copiedLabel: "Link copied", text, fallbackPrompt: "Copy this Agent's link:" });

describe("ShareConsequences", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies the member link next to the no-notification bullet and says so on the button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderIntl(<ShareConsequences mode="custom" copyLink={copyLink(() => "https://bowhead.test/agents/detail/?id=osa_1")} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link for members" }));
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("https://bowhead.test/agents/detail/?id=osa_1");
  });

  it("offers the link for manual copying where the browser refuses", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    renderIntl(<ShareConsequences mode="custom" copyLink={copyLink(() => "https://bowhead.test/agents/detail/?id=osa_1")} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link for members" }));
    expect(await screen.findByRole("button", { name: "复制失败" })).toBeTruthy();
    expect(prompt).toHaveBeenCalledWith("Copy this Agent's link:", "https://bowhead.test/agents/detail/?id=osa_1");
  });

  it("keeps the private note without a link", () => {
    renderIntl(<ShareConsequences mode="private" copyLink={copyLink(() => "unused")} />);
    expect(screen.queryByRole("button", { name: "Copy link for members" })).toBeNull();
  });
});
