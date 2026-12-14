import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import en from "@/messages/en-US.json";
import zh from "@/messages/zh-CN.json";
import type { AgentCapability } from "@/lib/agents-api";

import { useCapabilityLabel } from "./capability-label";

function labelIn(locale: "en-US" | "zh-CN", messages: Record<string, unknown>, capability: AgentCapability) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
  const { result } = renderHook(() => useCapabilityLabel(), { wrapper });
  return result.current(capability);
}

// The catalog sends its stored Chinese label; the page words the capability from its key.
const webFetch = { id: "cap_web_fetch", label_key: "cap_web_fetch", label: "读取指定网页" } as AgentCapability;

describe("useCapabilityLabel", () => {
  it("words the web-fetch capability in English", () => {
    expect(labelIn("en-US", en, webFetch)).toBe("Read given web pages");
  });

  it("words the web-fetch capability in Chinese", () => {
    expect(labelIn("zh-CN", zh, webFetch)).toBe("读取指定网页");
  });

  it("keeps the server label for a capability the page does not know", () => {
    const unknown = { id: "cap_future", label_key: "cap_future", label: "Future capability" } as AgentCapability;
    expect(labelIn("en-US", en, unknown)).toBe("Future capability");
  });
});
