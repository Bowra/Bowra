"use client";

/**
 * Knowledge bases: the "add members" picker of the Members tab and the Share dialog
 * (PRD §4.2, §4.3; technical design §3.1 Members).
 *
 * Search is by name, never by ID. People come from the Team directory; a Space knowledge base offers only members
 * of its Space (Q2), read from the Space member list and intersected with the directory. Groups come from the
 * groups directory, and the server decides whether a group applies (C8). Spaces are offered only for Team knowledge
 * bases and stand for that Space's members (C9). Both directory endpoints degrade to empty lists while they are
 * unavailable, so an empty unfiltered directory (the caller is always in it) is reported as unavailable; a search that
 * fails outright says so in the list with Retry. Space viewers can only use a Space knowledge base, so choosing one
 * offers only "Can use", with the reason.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "@/components/ui/directory-picker";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { Notice } from "@/components/ui/notice";
import { ApiError, apiJson } from "@/lib/api-client";
import { fetchTeamGroups, searchTeamDirectory, type DirectoryGroup, type DirectoryUser } from "@/lib/content-share-api";
import { kbFileError } from "@/lib/kb-file-error";
import {
  KNOWLEDGE_BASE_LEVELS,
  type KnowledgeBaseDTO,
  type KnowledgeBaseHome,
  type KnowledgeBaseLevel,
  type KnowledgeBasePrincipalType,
} from "@/lib/knowledge-bases-api";
import { useSpaceSelection } from "@/lib/use-space";

type Translator = ReturnType<typeof useTranslations>;

export interface KbPickedPrincipal {
  principal_type: KnowledgeBasePrincipalType;
  principal_id: string;
  /** The name shown in the picker, reused in confirmations and error copy. */
  name: string;
}

/** The key of a principal in exclusion sets (`user:usr_1`, `group:grp_1`, `space:ws_1`). */
export function principalKey(type: KnowledgeBasePrincipalType, id: string): string {
  return `${type}:${id}`;
}

export const KB_MEMBER_INVALID_REASONS = [
  "not_in_space",
  "not_in_team",
  "owner",
  "group_inactive",
  "group_not_applicable",
  "space_entries_team_only",
  "space_not_found",
  "space_viewer",
] as const;

export type KbMemberInvalidReason = (typeof KB_MEMBER_INVALID_REASONS)[number];

/** The `reason` of a 422 `knowledge_base_member_invalid` (`detail.error.reason`); null for any other failure. */
export function memberInvalidReason(error: unknown): KbMemberInvalidReason | null {
  if (!(error instanceof ApiError) || error.code !== "knowledge_base_member_invalid") return null;
  const body = error.body as { detail?: { error?: { reason?: unknown } } } | null | undefined;
  const reason = body?.detail?.error?.reason ?? error.details?.reason;
  return KB_MEMBER_INVALID_REASONS.find((known) => known === reason) ?? null;
}

/**
 * Actionable copy for a failed member change: a refused entry names the person, group or Space and what to choose
 * instead; every other failure goes through `kbFileError` (never raw server text).
 * `t` is `knowledge_bases.members`, `tErrors` is `knowledge_base`.
 */
export function memberChangeErrorText(
  error: unknown,
  context: { name: string; home: KnowledgeBaseHome },
  t: Translator,
  tErrors: Translator,
): string {
  const reason = memberInvalidReason(error);
  if (reason === "group_not_applicable") {
    return t(context.home === "space" ? "reason_group_not_applicable_space" : "reason_group_not_applicable_team", { name: context.name });
  }
  if (reason) return t(`reason_${reason}`, { name: context.name });
  const key = kbFileError(error, "scope");
  // The generic scope fallback talks about files; member changes get their own.
  return key === "errors.scope_change_failed" ? t("change_failed_generic") : tErrors(key);
}

/** Level menu used by the picker and by each member row: 可使用 / 可编辑 / 可管理. */
export function KbLevelMenu({
  value,
  onChange,
  label,
  disabled = false,
  testId,
}: {
  value: KnowledgeBaseLevel;
  onChange: (level: KnowledgeBaseLevel) => void;
  /** Accessible name of the control and the menu, e.g. "李华的权限". */
  label: string;
  disabled?: boolean;
  testId?: string;
}) {
  const tCommon = useTranslations("knowledge_bases.common");
  const labelId = useId();
  const options = KNOWLEDGE_BASE_LEVELS.map((level) => ({ value: level, label: tCommon(`level_${level}`) }));
  return (
    <>
      <span id={labelId} className="kbm-visually-hidden">{label}</span>
      <FilterMenuButton<KnowledgeBaseLevel>
        value={value}
        options={options}
        onChange={onChange}
        format={(text) => text}
        menuLabel={label}
        active={false}
        labelledBy={labelId}
        disabled={disabled}
        className="kbm-level"
        testId={testId}
      />
    </>
  );
}

type KbKind = "space" | "group" | "user";
type KbPrincipal = DirectoryPrincipalOf<KbKind>;

function userName(user: DirectoryUser, t: Translator): string {
  return user.display_name?.trim() || user.email_masked || t("unnamed_user");
}

function matches(text: string, term: string): boolean {
  return !term || text.toLocaleLowerCase().includes(term.toLocaleLowerCase());
}

/** People per page shown before "load more"; a Space knowledge base reads more directory pages to fill it. */
const PEOPLE_TARGET = 8;
const MAX_AUTO_PAGES = 5;
/** Groups and Spaces shown while nothing is typed. */
const IDLE_LIMIT = 5;

/** The Space's member IDs and their roles (`admin`, `member`, `viewer`). */
type SpaceMembers = { status: "idle" | "loading" | "ready" | "failed"; roles: ReadonlyMap<string, string> };

export interface KbMemberPickerProps {
  kb: Pick<KnowledgeBaseDTO, "id" | "home" | "home_id">;
  /** Principals already listed (entries, owner, automatic managers), as `principalKey`s. */
  excluded: ReadonlySet<string>;
  /** A member change is being saved elsewhere in the editor. */
  busy?: boolean;
  /** Saves the entry; rejects with the API error, which the picker maps to actionable copy. */
  onAdd: (principal: KbPickedPrincipal, level: KnowledgeBaseLevel) => Promise<void>;
  /** Id of a visible label for the search box. */
  labelledBy?: string;
  autoFocus?: boolean;
}

/**
 * The search is the shared DirectoryPicker with this page's own `load`; the page keeps the pick, the level, Add, the
 * notices and the error. A pick stays in the search box until it is added or the text is edited.
 */
export function KbMemberPicker({ kb, excluded, busy = false, onAdd, labelledBy, autoFocus = false }: KbMemberPickerProps) {
  const t = useTranslations("knowledge_bases.members");
  const tCommon = useTranslations("knowledge_bases.common");
  const tErrors = useTranslations("knowledge_base");
  const { items: spaces } = useSpaceSelection();
  const isSpace = kb.home === "space";
  const isTeam = kb.home === "team";

  const [selected, setSelected] = useState<KbPrincipal | null>(null);
  const [level, setLevel] = useState<KnowledgeBaseLevel>("use");
  const [adding, setAdding] = useState(false);
  const [refocus, setRefocus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [directoryUnavailable, setDirectoryUnavailable] = useState(false);
  const [spaceMembers, setSpaceMembers] = useState<SpaceMembers>({ status: isSpace ? "loading" : "idle", roles: new Map() });
  // The searches read these; the state above drives what the page shows.
  const spaceRoles = useRef<Promise<ReadonlyMap<string, string> | null> | null>(null);
  const allGroups = useRef<Promise<DirectoryGroup[]> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // A Space knowledge base needs its Space's member IDs (Q2): read with the page, so a failure is explained up front.
  useEffect(() => {
    if (!isSpace) {
      spaceRoles.current = null;
      return;
    }
    let alive = true;
    setSpaceMembers({ status: "loading", roles: new Map() });
    const read = apiJson<{ members?: Array<{ user_id: string; role?: string | null }> }>(
      `/api/v1/workspaces/${encodeURIComponent(kb.home_id)}/members`,
    )
      .then((result) => new Map((result.members ?? []).map((member) => [member.user_id, member.role ?? ""])) as ReadonlyMap<string, string>)
      .catch(() => null);
    spaceRoles.current = read;
    void read.then((roles) => {
      if (alive) setSpaceMembers(roles ? { status: "ready", roles } : { status: "failed", roles: new Map() });
    });
    return () => {
      alive = false;
    };
  }, [isSpace, kb.home_id]);

  /** Reads directory pages from `cursor`; a Space knowledge base keeps reading until enough Space members match. */
  const readPeople = async (term: string, cursor: number, signal: AbortSignal) => {
    const roles = isSpace ? await spaceRoles.current : null;
    // Without the Space member list no one can be offered; the notice below says so.
    if (isSpace && !roles) return { items: [] as DirectoryUser[], next: null, raw: 0, read: false };
    let items: DirectoryUser[] = [];
    let next: number | null = cursor;
    let raw = 0;
    for (let page = 0; page < MAX_AUTO_PAGES && next != null; page += 1) {
      const result = await searchTeamDirectory(term || undefined, next, signal);
      raw += result.items.length;
      items = items.concat(roles ? result.items.filter((user) => roles.has(user.id)) : result.items);
      next = result.next_cursor;
      if (!roles || items.length >= PEOPLE_TARGET) break;
    }
    return { items, next, raw, read: true };
  };

  // Spaces only for a Team knowledge base (C9), groups from the groups directory (the server decides whether one
  // applies, C8), people from the directory; while nothing is typed, at most a few Spaces and groups.
  const load: DirectoryLoad<KbKind> = async (term, cursor, signal) => {
    const first = cursor === null;
    const [people, groups] = await Promise.all([
      readPeople(term, typeof cursor === "number" ? cursor : 0, signal),
      first
        ? (allGroups.current ??= fetchTeamGroups()
            .then((result) => result.items)
            // A failed read leaves no groups to offer; people and Spaces stay searchable.
            .catch(() => []))
        : [],
    ]);
    // The directory answers an empty page when it is unavailable; the caller is an active Team member, so an empty
    // unfiltered directory means it is unavailable.
    if (first && !term && people.read && !signal.aborted) setDirectoryUnavailable(people.raw === 0);
    const limit = term ? Number.POSITIVE_INFINITY : IDLE_LIMIT;
    const listed = (type: KbKind, id: string) => !excluded.has(principalKey(type, id));
    const spaceItems: KbPrincipal[] =
      first && isTeam
        ? spaces
            .filter((space) => listed("space", space.id) && matches(space.name, term))
            .slice(0, limit)
            .map((space) => ({ type: "space", id: space.id, name: space.name }))
        : [];
    const groupItems: KbPrincipal[] = groups
      .filter((group) => listed("group", group.id) && matches(group.name, term))
      .slice(0, limit)
      .map((group) => ({ type: "group", id: group.id, name: group.name, group }));
    const userItems: KbPrincipal[] = people.items.map((user) => ({ type: "user", id: user.id, name: userName(user, t), user }));
    return { items: [...spaceItems, ...groupItems, ...userItems], nextCursor: people.next };
  };

  // Space viewers can only use a Space knowledge base (the server refuses more); Team admins among them who manage it
  // anyway are automatic managers and never offered here.
  const viewerOnly = isSpace && selected?.type === "user" && spaceMembers.roles.get(selected.id) === "viewer";

  // The search box is disabled while adding; focus returns to it once it is enabled again.
  useEffect(() => {
    if (!refocus || adding) return;
    setRefocus(false);
    inputRef.current?.focus();
  }, [adding, refocus]);

  const add = async () => {
    if (!selected || adding || busy) return;
    const picked: KbPickedPrincipal = { principal_type: selected.type, principal_id: selected.id, name: selected.name };
    setAdding(true);
    setError(null);
    try {
      await onAdd(picked, viewerOnly ? "use" : level);
      setSelected(null);
      setLevel("use");
      setRefocus(true);
    } catch (caught) {
      setError(memberChangeErrorText(caught, { name: picked.name, home: kb.home }, t, tErrors));
    } finally {
      setAdding(false);
    }
  };

  const placeholder = t(isTeam ? "picker_placeholder_team" : "picker_placeholder_space");

  return (
    <div className="kbm-picker">
      <div
        className="kbm-picker-row"
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          // Enter in the search box with a pick held (the list is closed) adds it.
          if (event.key !== "Enter" || event.defaultPrevented || event.target !== inputRef.current || !selected) return;
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          void add();
        }}
      >
        <DirectoryPicker<KbKind>
          label={placeholder}
          labelledBy={labelledBy}
          placeholder={placeholder}
          kinds={isTeam ? ["space", "group", "user"] : ["group", "user"]}
          load={load}
          isExcluded={(principal) => excluded.has(principalKey(principal.type, principal.id))}
          renderMeta={(principal) =>
            principal.type === "space"
              ? t("picker_space_meta")
              : principal.type === "group"
                ? t("picker_group_members", { count: principal.group.member_count })
                : principal.user.email_masked
          }
          // With nothing typed and no directory, the unavailable notice below explains the empty list.
          emptyText={(term) => (directoryUnavailable && !term ? null : t(isSpace ? "picker_no_results_space" : "picker_no_results_team"))}
          selected={selected}
          onPick={(principal) => {
            setSelected(principal);
            setError(null);
          }}
          onDeselect={() => {
            setSelected(null);
            setError(null);
          }}
          disabled={adding}
          autoFocus={autoFocus}
          inputRef={inputRef}
          className="kbm-picker-search"
        />
        {viewerOnly ? (
          <span className="kbm-level-fixed" data-testid="kb-member-picker-level-fixed">
            {tCommon("level_use")}
          </span>
        ) : (
          <KbLevelMenu value={level} onChange={setLevel} label={t("picker_level_menu")} disabled={adding} testId="kb-member-picker-level" />
        )}
        <Button variant="secondary" onClick={() => void add()} disabled={!selected || adding || busy} loading={adding}>
          {adding ? t("picker_adding") : t("picker_add")}
        </Button>
      </div>
      <p className="kbm-picker-hint">{t(isSpace ? "picker_hint_space" : "picker_hint_team")}</p>
      {viewerOnly && selected ? <Notice tone="muted">{t("reason_space_viewer", { name: selected.name })}</Notice> : null}
      {directoryUnavailable ? <Notice tone="muted">{t("picker_directory_unavailable")}</Notice> : null}
      {isSpace && spaceMembers.status === "failed" ? <Notice tone="muted">{t("picker_space_members_unavailable")}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
}
