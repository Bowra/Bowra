"use client";

/**
 * Capability Center overview (`/capabilities/`): what needs the viewer's action, then one tile per resource in
 * sidebar order with its counts and entry points. Design: docs/sprints/capabilities-center-2026-11-29/tech-design.md
 * (S1). Every request fails soft: a tile whose counts cannot be read says so and keeps its links.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { BookOpen, ChevronRight, Plug, Puzzle, Wrench, type LucideIcon } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { Badge } from "@/components/ui/badge";
import type { MeUser } from "@/lib/auth-api";
import { fetchBuiltinPlugins, fetchBuiltinTools, type BuiltinPluginsView, type BuiltinToolState } from "@/lib/builtin-resources-api";
import { fetchCapabilityDiscoveryCatalog, type CapabilityDiscoveryCatalog } from "@/lib/capability-catalog-api";
import type { Locale } from "@/lib/locale";
import { MY_CONNECTIONS_PATH, TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { personalMcpApi, type PersonalMcpConnection } from "@/lib/personal-mcp-api";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { TEAM_PLUGINS_PATH } from "@/lib/plugins-paths";
import { TEAM_SKILLS_PATH } from "@/lib/skills-paths";
import { listSources, sourceNeedsAuthorization, type TeamToolSourcePublic } from "@/lib/team-tool-sources-api";
import { toolDisplay, visibleBuiltinToolStates } from "@/lib/tool-display";
import { useSkills } from "@/lib/use-skills";
import { CapabilityLink } from "./capability-link";
import { readinessFix } from "./tool-state-list";
import styles from "./capability-center.module.css";

/** undefined while loading, null when the read failed. */
type Loaded<T> = T | null | undefined;

interface OverviewData {
  plugins: Loaded<BuiltinPluginsView>;
  tools: Loaded<BuiltinToolState[]>;
  catalog: Loaded<CapabilityDiscoveryCatalog>;
  connections: Loaded<PersonalMcpConnection[]>;
  sources: Loaded<TeamToolSourcePublic[]>;
}

function useOverviewData({ admin, personalMcp }: { admin: boolean; personalMcp: boolean }): OverviewData {
  const [data, setData] = useState<OverviewData>({
    plugins: undefined,
    tools: undefined,
    catalog: undefined,
    connections: personalMcp ? undefined : null,
    sources: admin ? undefined : null,
  });
  useEffect(() => {
    let cancelled = false;
    const settle = <K extends keyof OverviewData>(key: K, read: () => Promise<OverviewData[K]>) => {
      void read()
        .catch(() => null)
        .then((value) => {
          if (!cancelled) setData((current) => ({ ...current, [key]: value }));
        });
    };
    settle("plugins", fetchBuiltinPlugins);
    settle("tools", fetchBuiltinTools);
    settle("catalog", fetchCapabilityDiscoveryCatalog);
    if (personalMcp) settle("connections", () => personalMcpApi<{ connections: PersonalMcpConnection[] }>("").then((result) => result.connections));
    if (admin) settle("sources", listSources);
    return () => {
      cancelled = true;
    };
  }, [admin, personalMcp]);
  return data;
}

interface AttentionItem {
  key: string;
  badge: string;
  title: string;
  detail: string;
  action?: { label: string; href: string };
}

const CONNECTION_ATTENTION: Record<string, { badge: string; title: string; detail: string; action: string }> = {
  authorizing: { badge: "badge_sign_in", title: "attention_connection_login", detail: "attention_connection_login_detail", action: "action_continue_login" },
  needs_reauth: { badge: "badge_sign_in", title: "attention_connection_reauth", detail: "attention_connection_reauth_detail", action: "action_sign_in_again" },
  unreachable: { badge: "badge_unreachable", title: "attention_connection_unreachable", detail: "attention_connection_unreachable_detail", action: "action_view_connection" },
};

export function CapabilityOverview({ me }: { me: MeUser }) {
  const t = useTranslations("sidebar.centers");
  const h = useTranslations("sidebar.centers.home");
  const readiness = useTranslations("sidebar.centers.resources.readiness");
  const locale = useLocale() as Locale;
  const role = teamRoleForUser(me);
  const admin = role === "owner" || role === "team_admin";
  const capabilities = me.capabilities;
  const personalMcp = Boolean(capabilities?.personal_mcp);
  const showConnections = personalMcp || Boolean(capabilities?.google_workspace);
  const googleWorkspace = Boolean(capabilities?.google_workspace);
  const data = useOverviewData({ admin, personalMcp });
  const skills = useSkills();

  const attention: AttentionItem[] = [];
  for (const connection of data.connections ?? []) {
    const copy = CONNECTION_ATTENTION[connection.status];
    if (!copy) continue;
    attention.push({
      key: `connection:${connection.id}`,
      badge: h(copy.badge),
      title: h(copy.title, { name: connection.name }),
      detail: h(copy.detail),
      action: { label: h(copy.action), href: "/connections/" },
    });
  }
  for (const source of data.sources ?? []) {
    if (source.status === "disabled" || !sourceNeedsAuthorization(source)) continue;
    attention.push({
      key: `source:${source.id}`,
      badge: h("badge_authorize"),
      title: h("attention_source_auth", { name: source.name }),
      detail: h("attention_source_auth_detail"),
      action: { label: h("action_authorize"), href: TEAM_CONNECTIONS_PATH },
    });
  }
  for (const tool of visibleBuiltinToolStates(data.tools ?? [], googleWorkspace)) {
    const state = tool.readiness?.state;
    if (!tool.enabled || (state !== "needs_my_setup" && !(admin && state === "needs_team_setup"))) continue;
    const fix = readinessFix(tool.readiness, admin);
    if (!fix) continue;
    attention.push({
      key: `tool:${tool.name}`,
      badge: h("badge_set_up"),
      title: h("attention_tool_setup", { name: toolDisplay(tool.name, locale).label }),
      detail: readiness(fix.reason as never),
      ...(fix.href ? { action: { label: readiness(fix.actionKey ?? "set_up"), href: fix.href } } : {}),
    });
  }

  const mineSkills = skills.data ? skills.data.user_upload.length + skills.data.user_generated.length : undefined;
  const visibleTools = data.tools ? visibleBuiltinToolStates(data.tools, googleWorkspace) : data.tools;
  const external = data.catalog ? data.catalog.tools.filter((tool) => tool.source_kind !== "native") : data.catalog;
  const sourceCount = external ? new Set(external.map((tool) => tool.source_display_name).filter(Boolean)).size : 0;
  const plugins = data.plugins?.plugins;

  const tiles: TileProps[] = [
    {
      id: "skills",
      icon: BookOpen,
      title: t("skills"),
      description: h("desc_skills"),
      stats: skills.data
        ? [stat(h, "stat_mine", mineSkills ?? 0), stat(h, "stat_builtin", skills.data.builtin.length)]
        : skills.loading
          ? undefined
          : null,
      links: [
        { label: t("open", { name: t("skills") }), href: "/skills/" },
        ...(admin && capabilities?.workflow_creator ? [{ label: t("manage_workflows_button"), href: TEAM_SKILLS_PATH }] : []),
      ],
    },
    {
      id: "tools",
      icon: Wrench,
      title: t("tools_catalog"),
      description: h("desc_tools"),
      stats:
        visibleTools && external !== undefined
          ? [
              stat(h, "stat_builtin", visibleTools.length),
              ...(external ? [stat(h, "stat_external", external.length, { sources: sourceCount })] : []),
              stat(h, "stat_team_off", visibleTools.filter((tool) => !tool.enabled).length),
            ]
          : visibleTools === undefined || external === undefined
            ? undefined
            : null,
      links: [{ label: t("open", { name: t("tools_catalog") }), href: "/capabilities/tools/" }],
    },
    {
      id: "plugins",
      icon: Puzzle,
      title: t("capabilities_catalog"),
      description: h("desc_plugins"),
      // Built-in Tool groups are counted on the Tools tile; this page lists team Plugins and the settings assistant's.
      stats: plugins
        ? [
            ...(data.catalog ? [stat(h, "stat_team", data.catalog.capabilities.length)] : []),
            stat(
              h,
              "stat_team_off",
              plugins.filter((plugin) => plugin.family === "settings" && plugin.team_disabled).length
                + (data.catalog?.capabilities.filter((plugin) => plugin.status === "disabled").length ?? 0),
            ),
          ]
        : data.plugins === undefined
          ? undefined
          : null,
      links: [
        { label: t("open", { name: t("capabilities_catalog") }), href: "/capabilities/plugins/" },
        ...(admin ? [{ label: t("manage_capabilities_button"), href: TEAM_PLUGINS_PATH }] : []),
      ],
    },
    // 连接: the team's connections for owners and team administrators, the account's own when the team offers them.
    ...(showConnections || admin
      ? [
          {
            id: "connections",
            icon: Plug,
            title: t("connections"),
            description: h(admin ? "desc_connections_team" : "desc_connections"),
            stats: connectionStats(h, { admin, personalMcp, sources: data.sources, connections: data.connections }),
            links: [
              ...(showConnections ? [{ label: t("open", { name: t("connections") }), href: MY_CONNECTIONS_PATH }] : []),
              ...(admin ? [{ label: t("manage_tools_button"), href: TEAM_CONNECTIONS_PATH }] : []),
            ],
          } satisfies TileProps,
        ]
      : []),
  ];
  // Scheduled tasks are a 工作 item and Agents have their own sidebar group (P1 tech design §5), so the overview
  // keeps only the resources Agents use.

  return (
    <>
      {attention.length ? (
        <section className={styles.overviewSection} aria-labelledby="capability-attention-title" data-testid="capability-attention">
          <h2 id="capability-attention-title" className="ui-section-title">
            {h("attention_title")} <span className={styles.headingCount}>{attention.length}</span>
          </h2>
          <ul className={styles.attentionList}>
            {attention.map((item) => (
              <li key={item.key}>
                <Badge tone="warning" size="sm">
                  {item.badge}
                </Badge>
                <div className={styles.attentionText}>
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                </div>
                {item.action ? (
                  <CapabilityLink className="ui-btn" href={item.action.href}>
                    {item.action.label}
                  </CapabilityLink>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className={styles.overviewSection} aria-labelledby="capability-tiles-title">
        <h2 id="capability-tiles-title" className="ui-section-title">
          {h("all_title")}
        </h2>
        <div className={styles.tiles}>
          {tiles.map((tile) => (
            <Tile key={tile.id} {...tile} />
          ))}
        </div>
      </section>
    </>
  );
}

interface TileProps {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  /** undefined while loading, null when the counts could not be read, [] for a tile without counts. */
  stats: ReactNode[] | null | undefined;
  links: { label: string; href: string }[];
}

function stat(h: ReturnType<typeof useTranslations>, key: string, count: number, values: Record<string, number> = {}): ReactNode {
  return (
    <li key={key}>
      {h.rich(key, { count, ...values, b: (chunks) => <b>{chunks}</b> })}
    </li>
  );
}

/**
 * The 连接 tile's counts: team connections (MCP and OpenAPI) for owners and team administrators, then the account's own
 * personal connections; `undefined` while either is loading, `null` when nothing could be read.
 */
function connectionStats(
  h: ReturnType<typeof useTranslations>,
  { admin, personalMcp, sources, connections }: {
    admin: boolean;
    personalMcp: boolean;
    sources: Loaded<TeamToolSourcePublic[]>;
    connections: Loaded<PersonalMcpConnection[]>;
  },
): ReactNode[] | null | undefined {
  const team = admin ? sources : [];
  const mine = personalMcp ? connections : [];
  if (team === undefined || mine === undefined) return undefined;
  if (team === null && mine === null) return null;
  const signIn = (mine ?? []).filter((item) => item.status === "authorizing" || item.status === "needs_reauth").length;
  return [
    ...(admin && team ? [stat(h, "stat_team", team.length)] : []),
    ...(personalMcp && mine
      ? [
          admin ? stat(h, "stat_mine", mine.length) : stat(h, "stat_connections", mine.length),
          stat(h, "stat_connected", mine.filter((item) => item.status === "ready").length),
          ...(signIn ? [stat(h, "stat_needs_sign_in", signIn)] : []),
        ]
      : []),
  ];
}

function Tile({ id, icon, title, description, stats, links }: TileProps) {
  const h = useTranslations("sidebar.centers.home");
  const [first, ...rest] = links;
  return (
    <article className={styles.tile} aria-labelledby={`capability-tile-${id}`} data-testid={`capability-tile-${id}`}>
      <h3 id={`capability-tile-${id}`}>
        <LucideGlyph icon={icon} size={16} aria-hidden="true" />
        {title}
      </h3>
      <p>{description}</p>
      {stats === null ? (
        <p className={styles.tileUnavailable}>{h("count_unavailable")}</p>
      ) : stats && stats.length ? (
        <ul className={styles.stats}>{stats}</ul>
      ) : null}
      <div className={styles.tileLinks}>
        {first ? (
          <CapabilityLink className={styles.tileLink} href={first.href}>
            {first.label}
            <LucideGlyph icon={ChevronRight} size={14} aria-hidden="true" />
          </CapabilityLink>
        ) : null}
        {rest.map((link) => (
          <CapabilityLink key={link.href} className={styles.tileLinkQuiet} href={link.href}>
            {link.label}
          </CapabilityLink>
        ))}
      </div>
    </article>
  );
}
