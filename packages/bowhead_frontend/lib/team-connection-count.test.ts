import { describe, expect, it } from "vitest";

import { builtinServiceCount, teamConnectionCount } from "./team-connection-count";

const builtinTools = [
  { provider: "tavily" as const },
  { provider: "datarc" as const },
  { provider: "powerbi" as const },
  { provider: "shopify" as const },
];

describe("team connection count", () => {
  it("counts Shopify only with its switch and Google only once configured", () => {
    expect(builtinServiceCount({ builtinTools, shopifyEnabled: false, googleConfigured: false })).toBe(3);
    expect(builtinServiceCount({ builtinTools, shopifyEnabled: true, googleConfigured: false })).toBe(4);
    expect(builtinServiceCount({ builtinTools, shopifyEnabled: true, googleConfigured: true })).toBe(5);
    expect(builtinServiceCount({ builtinTools: [], shopifyEnabled: true, googleConfigured: true })).toBe(1);
  });

  it("adds team sources, built-in services and 北极九章 data sources", () => {
    expect(teamConnectionCount({ sources: 4, builtinTools, shopifyEnabled: false, googleConfigured: true, dataSources: 1 })).toBe(9);
    expect(teamConnectionCount({ sources: 0, builtinTools: [], shopifyEnabled: false, googleConfigured: false, dataSources: 0 })).toBe(0);
  });
});
