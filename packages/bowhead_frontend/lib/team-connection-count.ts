/**
 * How many connections a team has, counted one way for the 团队连接 page head and the Capability overview's 连接 tile
 * (docs/sprints/agent-resource-ia-2026-11-30/p2-tech-design.md §7.4): the team's MCP and OpenAPI sources, its built-in
 * services, and its 北极九章 (Datarc) data sources. Both callers pass what they read; neither counts on its own.
 */
import type { TeamBuiltinTool } from "@/lib/team-builtin-tools-api";

export interface BuiltinServiceCountInputs {
  /** The team's built-in service rows (`/api/v1/team-builtin-tools`). */
  builtinTools: readonly Pick<TeamBuiltinTool, "provider">[];
  /** Shopify rows count only while the deployment's Shopify switch is on for the account (`shopify_plugin`). */
  shopifyEnabled: boolean;
  /** Google Workspace is one connection, counted once the team has configured it. */
  googleConfigured: boolean;
}

export interface TeamConnectionCountInputs extends BuiltinServiceCountInputs {
  /** How many MCP and OpenAPI sources the team has. */
  sources: number;
  /** How many 北极九章 data sources the team has. */
  dataSources: number;
}

/** The built-in services the 团队连接 list shows: Shopify only with its switch, Google only when configured. */
export function builtinServiceCount({ builtinTools, shopifyEnabled, googleConfigured }: BuiltinServiceCountInputs): number {
  return builtinTools.filter((tool) => tool.provider !== "shopify" || shopifyEnabled).length + (googleConfigured ? 1 : 0);
}

/** Team sources + built-in services + 北极九章 data sources. */
export function teamConnectionCount({ sources, dataSources, ...services }: TeamConnectionCountInputs): number {
  return sources + builtinServiceCount(services) + dataSources;
}
