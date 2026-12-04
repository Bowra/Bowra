"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type MutableRefObject,
  type ReactNode,
  type Ref,
  type UIEvent,
} from "react";
import { useTranslations } from "next-intl";
import {
  autoUpdate,
  flip,
  FloatingNode,
  FloatingPortal,
  offset,
  size,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useInteractions,
  useListNavigation,
} from "@floating-ui/react";

import { joinIds, useFieldControl } from "@/components/ui/field-context";
import { useNarrowViewport } from "@/components/ui/sheet";

export interface ComboboxOption {
  key: string;
  label: ReactNode;
  /** Plain text for the stale-results guard (`optionsQuery`); defaults to `label` when it is a string. */
  text?: string;
  /** Right-hand note (12, secondary): a masked email, a member count. */
  meta?: ReactNode;
  /** A second line under the label. */
  description?: ReactNode;
  /** Avatar or icon before the label. */
  leading?: ReactNode;
  /** Reachable and announced, never picked. */
  disabled?: boolean;
  /** Why it is unavailable ("已在名单里"); shown in place of `meta` and read with the option. */
  reason?: ReactNode;
  /** The key of its group in `groups`. */
  group?: string;
}

export interface ComboboxStatus {
  kind: "loading" | "empty" | "error";
  /** Read once by the polite status and shown as a row in the list popup. */
  text: string;
  /** For `error`: Retry in the popup, and Enter in the input when nothing is listed. */
  onRetry?: () => void;
}

export interface ComboboxProps {
  /**
   * The field's name; or `labelledBy` when a visible label names it. Inside a form kit `Field`, the input takes the
   * Field's id (so its `<label for>` names and focuses it), its hint and error descriptions, and its invalid state.
   */
  label?: string;
  labelledBy?: string;
  /** The input's id, when no Field provides one. */
  id?: string;
  describedBy?: string;
  placeholder?: string;
  /** The text in the input, updated on every keystroke (IME composition included). */
  inputValue: string;
  onInputValueChange: (value: string) => void;
  /** The committed text: never mid-composition, so searches do not run on partial pinyin. */
  onQueryChange?: (query: string) => void;
  options: ComboboxOption[];
  /**
   * For options searched asynchronously: the trimmed committed text they were found for. Until options for newly typed
   * text arrive, the list narrows to options whose text contains it (case-insensitive), so a quick Enter never picks a
   * row the text no longer matches; an empty narrowed list reads "Searching…", Load more waits, and an `empty` status
   * for the old text is not shown. Leave it out when `options` already follow the text (filtered in place).
   */
  optionsQuery?: string;
  /** Group headers in order; options are listed by group in this order, the rest after. */
  groups?: Array<{ key: string; label: ReactNode }>;
  /** Enter or click on an available option; the list closes. */
  onSelect: (option: ComboboxOption) => void;
  /** Names the listbox ("搜索结果"). */
  listLabel: string;
  status?: ComboboxStatus;
  /** The next page: a button after the list, also pulled when the list is scrolled to its end. */
  loadMore?: { onLoadMore: () => void; loading: boolean };
  /** `auto` (default): inline below 640 (in sheets the list sits under the input), floating otherwise. */
  presentation?: "floating" | "inline" | "auto";
  disabled?: boolean;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** Placement only. */
  className?: string;
}

const PAGE = 8;

/** The text the stale-results guard matches, or null when an option has none (it is then held back until fresh). */
function optionText(option: ComboboxOption): string | null {
  return option.text ?? (typeof option.label === "string" ? option.label : null);
}

/** Options in display order: by `groups`, then those without a known group, each keeping its own order. */
function ordered(options: ComboboxOption[], groups?: ComboboxProps["groups"]): ComboboxOption[] {
  if (!groups?.length) return options;
  const keys = groups.map((group) => group.key);
  const rank = (option: ComboboxOption) => {
    const index = option.group === undefined ? -1 : keys.indexOf(option.group);
    return index < 0 ? keys.length : index;
  };
  return options.map((option, index) => ({ option, index })).sort((a, b) => rank(a.option) - rank(b.option) || a.index - b.index).map(({ option }) => option);
}

/**
 * Choose one item from a list that follows what is typed (controls standard 浮层 · 搜索选择): people, groups, spaces,
 * search results from the server. Focus stays in the input; the arrows move a highlight (aria-activedescendant), Enter
 * picks, Esc closes the list before any dialog around it. A fixed short list is a Select or Menu; a command list is a
 * Menu; filtering a page's own list is a SearchField. Callers whose options come from an asynchronous search pass
 * `optionsQuery`, so options found for older text are never picked by a quick Enter.
 */
export function Combobox({
  label,
  labelledBy,
  id,
  describedBy,
  placeholder,
  inputValue,
  onInputValueChange,
  onQueryChange,
  options: given,
  optionsQuery,
  groups,
  onSelect,
  listLabel,
  status: givenStatus,
  loadMore: givenLoadMore,
  presentation = "auto",
  disabled = false,
  autoFocus,
  inputRef,
  className,
}: ComboboxProps) {
  const field = useFieldControl();
  const t = useTranslations("common");
  const listId = useId();
  const statusId = useId();
  const nodeId = useFloatingNodeId();
  const narrow = useNarrowViewport(presentation === "auto");
  const inline = presentation === "inline" || (presentation === "auto" && narrow);
  // The text before an IME composition started: partial pinyin is neither searched nor used to narrow the list.
  const [composingFrom, setComposingFrom] = useState<string | null>(null);
  const committed = (composingFrom ?? inputValue).trim();
  // Stale results (optionsQuery): they answer older text, so only those that still contain the text are listed.
  const stale = optionsQuery !== undefined && committed !== optionsQuery;
  const needle = committed.toLocaleLowerCase();
  const fresh = stale && needle
    ? given.filter((option) => optionText(option)?.toLocaleLowerCase().includes(needle))
    : given;
  const options = ordered(fresh, groups);
  // While stale, an empty narrowed list is still searching, and "nothing found" belongs to the old text.
  const status: ComboboxStatus | undefined =
    stale && (!givenStatus || givenStatus.kind === "empty")
      ? options.length ? undefined : { kind: "loading", text: t("directory_picker.searching") }
      : givenStatus;
  const loadMore = stale ? undefined : givenLoadMore;
  const [open, setOpen] = useState(false);
  // The polite status mounts the first time the list opens (before any text arrives, so it is still announced), so a
  // page with several pickers does not carry a row of empty status regions.
  const [everOpened, setEverOpened] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<Array<HTMLElement | null>>([]);
  const previousKeys = useRef<string[]>([]);

  // New results start at the first option; a page appended to the same results keeps the highlight.
  const signature = options.map((option) => option.key).join("\u0000");
  useEffect(() => {
    const keys = signature ? signature.split("\u0000") : [];
    const before = previousKeys.current;
    const appended = before.length > 0 && before.length <= keys.length && before.every((key, index) => keys[index] === key);
    previousKeys.current = keys;
    if (!appended) setActiveIndex(keys.length ? 0 : null);
  }, [signature]);

  useEffect(() => {
    if (open) setEverOpened(true);
  }, [open]);

  const hasContent = options.length > 0 || Boolean(status) || Boolean(loadMore);
  const shown = open && hasContent && !disabled;

  const { refs, floatingStyles, context } = useFloating({
    nodeId,
    open: shown,
    onOpenChange: setOpen,
    placement: "bottom-start",
    strategy: "fixed",
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(6),
      flip({ padding: 8 }),
      size({
        padding: 8,
        apply({ rects, availableHeight, elements }) {
          Object.assign(elements.floating.style, { width: `${rects.reference.width}px`, maxHeight: `${Math.max(120, Math.min(360, availableHeight))}px` });
        },
      }),
    ],
  });
  // The list is a node of any dialog's floating tree: the first Esc closes it and leaves the dialog open.
  const dismiss = useDismiss(context, { bubbles: { escapeKey: false } });
  const navigation = useListNavigation(context, {
    listRef,
    activeIndex,
    onNavigate: setActiveIndex,
    virtual: true,
    loop: false,
    // Unavailable options are reachable so their reason is read; Enter does nothing on them.
    disabledIndices: [],
    // Hover is handled on pointer movement only, so scrolling the list does not move or clear the highlight.
    focusItemOnHover: false,
    scrollItemIntoView: { block: "nearest" },
  });
  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([dismiss, navigation]);

  const setInput = (node: HTMLInputElement | null) => {
    input.current = node;
    refs.setReference(node);
    if (typeof inputRef === "function") inputRef(node);
    else if (inputRef) (inputRef as MutableRefObject<HTMLInputElement | null>).current = node;
  };

  const pick = (index: number | null) => {
    const option = index === null ? undefined : options[index];
    if (!option || option.disabled) return;
    setOpen(false);
    onSelect(option);
  };

  const move = (index: number) => {
    setActiveIndex(index);
    listRef.current[index]?.scrollIntoView?.({ block: "nearest" });
  };

  const reference = getReferenceProps({
    onFocus: () => setOpen(true),
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      // Tab (or any focus leaving the field) closes the list without picking.
      const next = event.relatedTarget as Node | null;
      if (!next || !refs.floating.current?.contains(next)) setOpen(false);
    },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      onInputValueChange(event.target.value);
      setOpen(true);
      if (!composing.current) onQueryChange?.(event.target.value);
    },
    onCompositionStart: () => {
      composing.current = true;
      setComposingFrom(inputValue);
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      setComposingFrom(null);
      onQueryChange?.((event.target as HTMLInputElement).value);
    },
  }) as Record<string, unknown> & { onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void };
  const navigationKeyDown = reference.onKeyDown;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // An IME uses arrows and Enter to choose characters: none of them reach the list while composing.
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      if (!shown) return;
      event.preventDefault();
      if (activeIndex !== null) pick(activeIndex);
      else if (status?.kind === "error" && status.onRetry && options.length === 0) status.onRetry();
      return;
    }
    if (shown && options.length && (event.key === "Home" || event.key === "End" || event.key === "PageUp" || event.key === "PageDown")) {
      event.preventDefault();
      const last = options.length - 1;
      const current = activeIndex ?? 0;
      move(event.key === "Home" ? 0 : event.key === "End" ? last : event.key === "PageUp" ? Math.max(0, current - PAGE) : Math.min(last, current + PAGE));
      return;
    }
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) setOpen(true);
    navigationKeyDown?.(event);
  };

  const groupLabel = (key: string | undefined) => groups?.find((group) => group.key === key)?.label;
  const rows: ReactNode[] = [];
  let pending: { key: string; label: ReactNode; children: ReactNode[] } | null = null;
  const flush = () => {
    if (!pending) return;
    const headerId = `${listId}-group-${pending.key}`;
    rows.push(
      <div key={`group-${pending.key}`} role="group" aria-labelledby={headerId} className="ui-combobox__group">
        <div id={headerId} role="presentation" className="ui-combobox__group-label">
          {pending.label}
        </div>
        {pending.children}
      </div>,
    );
    pending = null;
  };
  options.forEach((option, index) => {
    const header = groupLabel(option.group);
    const node = (
      <div
        key={option.key}
        id={`${listId}-${index}`}
        role="option"
        aria-selected={false}
        aria-disabled={option.disabled || undefined}
        data-active={activeIndex === index || undefined}
        className={["ui-combobox__option", option.description ? "ui-combobox__option--two-line" : null].filter(Boolean).join(" ")}
        {...getItemProps({
          ref: (element: HTMLElement | null) => {
            listRef.current[index] = element;
          },
          onMouseDown: (event: MouseEvent) => event.preventDefault(),
          onMouseMove: () => {
            if (activeIndex !== index) setActiveIndex(index);
          },
          onClick: () => pick(index),
        })}
      >
        {option.leading ? (
          <span className="ui-combobox__leading" aria-hidden="true">
            {option.leading}
          </span>
        ) : null}
        <span className="ui-combobox__text">
          <span className="ui-combobox__label">{option.label}</span>
          {option.description ? <span className="ui-combobox__description">{option.description}</span> : null}
        </span>
        {option.reason ?? option.meta ? <span className="ui-combobox__meta">{option.reason ?? option.meta}</span> : null}
      </div>
    );
    if (header === undefined) {
      flush();
      rows.push(node);
      return;
    }
    if (pending?.key !== option.group) {
      flush();
      pending = { key: option.group as string, label: header, children: [] };
    }
    pending!.children.push(node);
  });
  flush();
  listRef.current.length = options.length;

  const popup = (
    <div
      ref={refs.setFloating}
      className={["ui-combobox__popup", inline ? "ui-combobox__popup--inline" : null].filter(Boolean).join(" ")}
      style={inline ? undefined : floatingStyles}
      {...getFloatingProps({
        // Pressing anywhere in the popup (an option, a button, its scrollbar) keeps focus in the input.
        onMouseDown: (event: MouseEvent) => event.preventDefault(),
        onScroll: (event: UIEvent<HTMLDivElement>) => {
          const element = event.currentTarget;
          if (loadMore && !loadMore.loading && element.scrollTop + element.clientHeight >= element.scrollHeight - 24) loadMore.onLoadMore();
        },
      })}
    >
      {options.length ? (
        <div id={listId} role="listbox" aria-label={listLabel} aria-busy={status?.kind === "loading" || undefined} className="ui-combobox__list">
          {rows}
        </div>
      ) : null}
      {status ? (
        // The persistent status outside the popup reads this text; the row repeats it for sighted people.
        <div className="ui-combobox__status" data-kind={status.kind}>
          <span aria-hidden="true">{status.text}</span>
          {status.kind === "error" && status.onRetry ? (
            <button type="button" className="ui-combobox__action" onMouseDown={(event) => event.preventDefault()} onClick={status.onRetry}>
              {t("retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {loadMore && !status ? (
        <button
          type="button"
          className="ui-combobox__action ui-combobox__more"
          aria-busy={loadMore.loading || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!loadMore.loading) loadMore.onLoadMore();
          }}
        >
          {loadMore.loading ? t("load_more.loading") : t("load_more.more")}
        </button>
      ) : null}
    </div>
  );

  return (
    <div className={["ui-combobox", className].filter(Boolean).join(" ")}>
      <input
        {...reference}
        ref={setInput}
        type="text"
        className="ui-input ui-combobox__input"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown && options.length ? listId : undefined}
        id={id ?? field?.id}
        aria-label={labelledBy || field ? undefined : label}
        aria-labelledby={labelledBy}
        aria-describedby={joinIds(field?.describedBy, describedBy)}
        aria-invalid={field?.invalid ? true : undefined}
        aria-required={field?.required ? true : undefined}
        autoComplete="off"
        placeholder={placeholder}
        value={inputValue}
        disabled={disabled}
        autoFocus={autoFocus}
        onKeyDown={onKeyDown}
      />
      {everOpened ? (
        <span id={statusId} role="status" className="sr-only">
          {shown && status ? status.text : ""}
        </span>
      ) : null}
      <FloatingNode id={nodeId}>{shown ? inline ? popup : <FloatingPortal>{popup}</FloatingPortal> : null}</FloatingNode>
    </div>
  );
}
