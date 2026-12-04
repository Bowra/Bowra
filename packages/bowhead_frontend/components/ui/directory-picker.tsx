"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useTranslations } from "next-intl";

import { Avatar } from "@/components/ui/avatar";
import { Combobox, type ComboboxOption, type ComboboxStatus } from "@/components/ui/combobox";
import { fetchTeamGroups, searchTeamDirectory, type DirectoryGroup, type DirectoryUser } from "@/lib/content-share-api";

export type DirectoryKind = "user" | "group" | "space";

export type DirectoryPrincipal =
  | { type: "user"; id: string; name: string; user: DirectoryUser }
  | { type: "group"; id: string; name: string; group: DirectoryGroup }
  /** A Space, standing for its members. */
  | { type: "space"; id: string; name: string };

/** The principals of the given kinds. */
export type DirectoryPrincipalOf<K extends DirectoryKind> = Extract<DirectoryPrincipal, { type: K }>;

/** Where the next page starts, as the previous page returned it. */
export type DirectoryCursor = string | number;

/**
 * A caller's own search: one page of principals for the trimmed term (empty lists everything). `cursor` is null for
 * the first page and the previous `nextCursor` for Load more, whose items are appended. `signal` aborts when a newer
 * search starts. Throw to show the failure with Retry; a later change of the function applies from the next search.
 */
export type DirectoryLoad<K extends DirectoryKind> = (
  term: string,
  cursor: DirectoryCursor | null,
  signal: AbortSignal,
) => Promise<{ items: Array<DirectoryPrincipalOf<K>>; nextCursor: DirectoryCursor | null }>;

export interface DirectoryPickerProps<K extends DirectoryKind = "user" | "group"> {
  /** The field's name; with `labelledBy` a visible label names it instead. */
  label: string;
  labelledBy?: string;
  placeholder?: string;
  /** The kinds listed, as groups in this order. Default: groups, then people. */
  kinds?: readonly K[];
  /**
   * The search. Default: the team directory, groups (read once, filtered by the term) then people paged by cursor.
   * Spaces are listed only by a caller's `load`.
   */
  load?: DirectoryLoad<K>;
  /** An available principal was chosen; without `selected` the text clears for the next one. */
  onPick: (principal: DirectoryPrincipalOf<K>) => void;
  /** Hide principals that are already on the list (a share's roster). */
  isExcluded?: (principal: DirectoryPrincipalOf<K>) => boolean;
  /** The right-hand note. Default: the masked email for people, the member count for groups, none for Spaces. */
  renderMeta?: (principal: DirectoryPrincipalOf<K>) => ReactNode;
  /** The row when a finished search lists nothing; null shows no row (a notice outside already explains). */
  emptyText?: (term: string) => string | null;
  /**
   * For a pick that a later step commits (a level, then Add): the principal the page holds. Passing it (null
   * included) keeps the picked name in the input; the list stays closed while one is held, editing the text calls
   * `onDeselect`, and setting it back to null clears the text for the next pick.
   */
  selected?: DirectoryPrincipalOf<K> | null;
  onDeselect?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  presentation?: "floating" | "inline" | "auto";
  /** Placement only. */
  className?: string;
}

/** Stop typing this long before the directory is searched. */
export const DIRECTORY_SEARCH_DELAY_MS = 180;

const DEFAULT_KINDS = ["group", "user"] as const;
const GROUP_LABEL = { user: "group_people", group: "group_groups", space: "group_spaces" } as const;

type SearchState = { kind: "idle" } | { kind: "loading" } | { kind: "error"; retry: () => void };
type Reader = (
  term: string,
  cursor: DirectoryCursor | null,
  signal: AbortSignal,
) => Promise<{ items: DirectoryPrincipal[]; nextCursor: DirectoryCursor | null }>;

const principalKey = (principal: DirectoryPrincipal) => `${principal.type}:${principal.id}`;

/**
 * Pick a person, group or Space (controls standard 浮层 · 搜索选择 · 成员选择) on the shared Combobox. The picker only
 * picks: levels, Add buttons and notices stay with the page. Nothing is read until the field is first focused; the
 * search runs 180 ms after typing stops, newest search only (older requests are aborted), with the kinds grouped in
 * order and further pages behind Load more. Meanwhile Combobox narrows the shown results to names containing the new
 * text (`optionsQuery`).
 * Failures say so and offer Retry instead of an empty list.
 */
export function DirectoryPicker<K extends DirectoryKind = "user" | "group">({
  label,
  labelledBy,
  placeholder,
  kinds = DEFAULT_KINDS as unknown as readonly K[],
  load,
  onPick,
  isExcluded,
  renderMeta,
  emptyText,
  selected,
  onDeselect,
  disabled = false,
  autoFocus,
  inputRef,
  presentation,
  className,
}: DirectoryPickerProps<K>) {
  const t = useTranslations("common.directory_picker");
  const [text, setText] = useState(() => selected?.name ?? "");
  // null until the field is first focused: opening a share dialog does not read the directory by itself.
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<DirectoryPrincipal[]>([]);
  const [next, setNext] = useState<DirectoryCursor | null>(null);
  const [search, setSearch] = useState<SearchState>({ kind: "idle" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [term, setTerm] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const allGroups = useRef<Promise<DirectoryGroup[]> | null>(null);
  const holding = selected !== undefined;
  const heldKey = selected ? principalKey(selected) : null;
  const heldName = selected?.name ?? null;
  const previousHeld = useRef<string | null>(heldKey);
  const typedAway = useRef(false);

  const kindList = kinds as readonly DirectoryKind[];
  const listed = (principal: DirectoryPrincipal): principal is DirectoryPrincipalOf<K> => kindList.includes(principal.type);

  const readTeamDirectory: Reader = async (searchTerm, cursor, signal) => {
    // Groups are a short list: read once, filtered by the term here. A failed read leaves people searchable.
    const groupList =
      cursor === null && kindList.includes("group")
        ? (allGroups.current ??= fetchTeamGroups()
            .then((result) => result.items)
            .catch(() => []))
        : null;
    const [page, groupItems] = await Promise.all([
      searchTeamDirectory(searchTerm || undefined, typeof cursor === "number" ? cursor : 0, signal),
      groupList,
    ]);
    const needle = searchTerm.toLocaleLowerCase();
    return {
      items: [
        ...(groupItems ?? [])
          .filter((group) => !needle || group.name.toLocaleLowerCase().includes(needle))
          .map((group) => ({ type: "group" as const, id: group.id, name: group.name, group })),
        ...page.items.map((user) => ({ type: "user" as const, id: user.id, name: user.display_name, user })),
      ],
      nextCursor: page.next_cursor,
    };
  };

  const run = (searchTerm: string, cursor: DirectoryCursor | null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (cursor === null) setSearch({ kind: "loading" });
    else setLoadingMore(true);
    const read: Reader = load ?? readTeamDirectory;
    read(searchTerm, cursor, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setItems((current) => (cursor === null ? page.items : [...current, ...page.items]));
        setNext(page.nextCursor);
        if (cursor === null) setTerm(searchTerm);
        setSearch({ kind: "idle" });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error as Error)?.name === "AbortError") return;
        setSearch({ kind: "error", retry: () => run(searchTerm, cursor) });
      })
      .finally(() => {
        if (request.current === controller) setLoadingMore(false);
      });
  };

  useEffect(() => {
    if (query === null) return;
    const timer = setTimeout(() => run(query.trim(), null), DIRECTORY_SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // `run` only sets state; the query is the trigger.
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => request.current?.abort(), []);

  // A held pick shows its name; when the page lets it go (after Add), the text clears unless typing let it go.
  useEffect(() => {
    const before = previousHeld.current;
    previousHeld.current = heldKey;
    if (heldKey === before) return;
    if (heldName !== null) setText(heldName);
    else if (before !== null && !typedAway.current) {
      setText("");
      setQuery((current) => (current === null ? null : ""));
    }
    typedAway.current = false;
    // The name follows the key.
  }, [heldKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const held = holding && selected !== null;
  const principals = held ? [] : items.filter(listed).filter((principal) => !isExcluded?.(principal));
  const byKey = new Map(principals.map((principal) => [principalKey(principal), principal]));
  const defaultMeta = (principal: DirectoryPrincipal): ReactNode =>
    principal.type === "user" ? principal.user.email_masked : principal.type === "group" ? t("member_count", { count: principal.group.member_count }) : undefined;
  const options: ComboboxOption[] = principals.map((principal) => ({
    key: principalKey(principal),
    label: principal.name,
    text: principal.name,
    meta: renderMeta ? renderMeta(principal) : defaultMeta(principal),
    leading: <Avatar name={principal.name} kind={principal.type === "user" ? "person" : principal.type} size={20} />,
    group: principal.type,
  }));

  // While a pick is held the list stays closed: no options, status or Load more.
  let status: ComboboxStatus | undefined;
  if (held) status = undefined;
  else if (search.kind === "loading") status = { kind: "loading", text: t("searching") };
  else if (search.kind === "error") status = { kind: "error", text: t("failed"), onRetry: search.retry };
  else if (term !== null && options.length === 0 && next === null) {
    const empty = emptyText ? emptyText(term) : term ? t("no_results", { term }) : t("no_directory");
    if (empty) status = { kind: "empty", text: empty };
  }

  return (
    <div
      className={className}
      onFocus={() => {
        if (query === null) setQuery(text);
      }}
    >
      <Combobox
        label={label}
        labelledBy={labelledBy}
        placeholder={placeholder}
        inputValue={text}
        onInputValueChange={(value) => {
          setText(value);
          if (held) {
            typedAway.current = true;
            onDeselect?.();
          }
        }}
        onQueryChange={setQuery}
        options={options}
        // Until the search for newly typed text answers, Combobox narrows these results to names containing it, so
        // Enter never picks an item the text no longer matches; the answer then replaces them.
        optionsQuery={held || term === null ? undefined : term}
        groups={kindList.map((kind) => ({ key: kind, label: t(GROUP_LABEL[kind]) }))}
        listLabel={t("list_label")}
        status={status}
        loadMore={!held && next !== null && search.kind === "idle" ? { loading: loadingMore, onLoadMore: () => run(term ?? "", next) } : undefined}
        presentation={presentation}
        disabled={disabled}
        autoFocus={autoFocus}
        inputRef={inputRef}
        onSelect={(option) => {
          const principal = byKey.get(option.key);
          if (!principal) return;
          onPick(principal);
          if (holding) {
            setText(principal.name);
            return;
          }
          setText("");
          setQuery("");
        }}
      />
    </div>
  );
}
