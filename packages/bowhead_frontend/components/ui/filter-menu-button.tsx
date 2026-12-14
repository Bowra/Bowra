"use client";

/**
 * "Label: Value ⌄" menu button for list toolbars whose choices apply at once (Agents & Reports polish spec: 28 high,
 * filled; accent-soft while the value narrows the list). Three shapes on the shared menu primitives:
 *
 * - one value (the default): menuitemradio items; a pick closes the menu and returns focus to the button.
 * - `multiple`: the value is an array; menuitemcheckbox items toggle and keep the menu open. The button reads
 *   "Label: A, B", "Label: 3" past two, and the label alone while nothing is picked.
 * - `groups`: labelled sections, each its own single choice (a sort menu's field and order).
 *
 * Options may carry a second line (`description`), and `action` adds a last item after a separator ("Clear status").
 * Highlight (whole-row accent) and selection (leading check) stay separate, per the shared menu contract. The
 * button's accessible name is always the fixed label plus the value; a leading `icon` stands in for the visible label.
 */

import { Fragment, useId, useState, type ReactNode, type Ref } from "react";
import { useMergeRefs } from "@floating-ui/react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";

import { MenuSearchInput } from "@/components/ui/search-field";
import { LucideGlyph } from "@/components/icon-refresh";
import { MENU_DESCRIPTION_ATTR, MenuFloating, useMenu, useMenuItem } from "@/components/ui/menu";

export interface FilterMenuOption<T extends string = string> {
  value: T;
  label: string;
  /** Second line under the label (what the value covers). A menu with descriptions opens as a sheet on phones. */
  description?: string;
  disabled?: boolean;
}

/** A labelled section of the menu that is its own single choice. */
export interface FilterMenuGroup<T extends string = string> {
  /** Visible section title, also the group's accessible name. */
  label: string;
  /** The checked option; null (or a value no option has) checks none. */
  value: T | null;
  options: ReadonlyArray<FilterMenuOption<T>>;
  // Method syntax keeps groups of different value types assignable to one array.
  onChange(value: T): void;
}

/** The last item, after a separator, such as "Clear status". It closes the menu. */
export interface FilterMenuAction {
  label: string;
  onSelect: () => void;
}

interface FilterMenuButtonBase {
  /** Restore focus here when an applied filter is removed elsewhere. */
  triggerRef?: Ref<HTMLButtonElement>;
  /** Localized "Label: {value}" message, e.g. `(value) => t("filter_category", { value })`. */
  format: (value: string) => string;
  /**
   * The fixed label: the phone sheet title and the button text while a `multiple` or `groups` menu has no value. The
   * open menu is named by its button (the menu primitives label it with the trigger).
   */
  menuLabel: string;
  /** Whether the current value narrows the list (accent-soft fill). */
  active: boolean;
  className?: string;
  /** Button `data-testid`; the menu gets `${testId}-menu`. */
  testId?: string;
  disabled?: boolean;
  /** Id of a visible row label; the button is then named "<label> <value>" (settings rows, like the language rows). */
  labelledBy?: string;
  /**
   * Leading icon that stands in for the visible label (a sort menu's arrows): the button shows the icon and the value,
   * and the label stays in the accessible name. Hidden from assistive technology.
   */
  icon?: ReactNode;
  action?: FilterMenuAction;
}

interface FilterMenuSingleProps<T extends string> extends FilterMenuButtonBase {
  multiple?: false;
  groups?: undefined;
  valueText?: undefined;
  value: T;
  options: Array<FilterMenuOption<T>>;
  onChange: (value: T) => void;
  search?: {
    label: string;
    moreLabel: string;
    onOpen: () => void;
    status?: string;
    textOption: (query: string) => FilterMenuOption<T>;
  };
}

interface FilterMenuMultipleProps<T extends string> extends FilterMenuButtonBase {
  multiple: true;
  groups?: undefined;
  search?: undefined;
  value: readonly T[];
  options: ReadonlyArray<FilterMenuOption<T>>;
  /** The new value: the toggled option added at the end or removed. */
  onChange: (value: T[]) => void;
  /** The value shown on the button instead of the default summary ("A, B", or the count past two). */
  valueText?: string;
}

interface FilterMenuGroupsProps extends FilterMenuButtonBase {
  groups: ReadonlyArray<FilterMenuGroup>;
  /** The value shown on the button (a sort's "Size · largest first"); without it the button shows `menuLabel`. */
  valueText?: string;
  multiple?: undefined;
  search?: undefined;
  value?: undefined;
  options?: undefined;
  onChange?: undefined;
}

export type FilterMenuButtonProps<T extends string = string> =
  | FilterMenuSingleProps<T>
  | FilterMenuMultipleProps<T>
  | FilterMenuGroupsProps;

/** Sentinel used to split a localized "Label: {value}" message around its value. */
const VALUE_SLOT = "\u0000";

/**
 * Splits `format(VALUE_SLOT)` into the text before and after the value, so locales keep their own punctuation
 * ("分类：", "Catégorie : ") while the value renders with its own emphasis.
 */
export function splitValueTemplate(format: (value: string) => string): [string, string] {
  const text = format(VALUE_SLOT);
  const index = text.indexOf(VALUE_SLOT);
  if (index < 0) return [text, ""];
  return [text.slice(0, index), text.slice(index + VALUE_SLOT.length)];
}

function FilterMenuItem<T extends string>({
  option,
  checked,
  multiple = false,
  onSelect,
}: {
  option: FilterMenuOption<T>;
  checked: boolean;
  multiple?: boolean;
  onSelect: (value: T) => void;
}) {
  const descriptionId = useId();
  const item = useMenuItem({
    label: option.label,
    disabled: option.disabled,
    checked,
    role: multiple ? "menuitemcheckbox" : "menuitemradio",
    closeOnSelect: !multiple,
    onSelect: () => onSelect(option.value),
  });
  if (!option.description) {
    return (
      <button type="button" className="ui-filter-menu-item" {...item}>
        <span>{option.label}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className="ui-filter-menu-item ui-filter-menu-item--described"
      aria-label={option.label}
      aria-describedby={descriptionId}
      {...item}
    >
      <span className="ui-filter-menu-item__text">
        <span className="ui-filter-menu-item__label">{option.label}</span>
        <span id={descriptionId} className="ui-filter-menu-item__description" {...{ [MENU_DESCRIPTION_ATTR]: "" }}>
          {option.description}
        </span>
      </span>
    </button>
  );
}

function MoreOptions({ label, onMore }: { label: string; onMore: () => void }) {
  const item = useMenuItem({ label, closeOnSelect: false, onSelect: onMore });
  return (
    <button type="button" className="ui-filter-menu-item" {...item}>
      {label}
    </button>
  );
}

function ActionItem({ action }: { action: FilterMenuAction }) {
  const item = useMenuItem({ label: action.label, onSelect: action.onSelect });
  return (
    <button type="button" className="ui-filter-menu-item ui-filter-menu__action" {...item}>
      {action.label}
    </button>
  );
}

function MenuSection({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <div id={id} className="ui-filter-menu__group-label" role="presentation">
        {label}
      </div>
      {children}
    </div>
  );
}

const SEARCH_PAGE_SIZE = 50;

export function FilterMenuButton<T extends string>(props: FilterMenuButtonProps<T>) {
  const { format, menuLabel, active, className, testId, disabled = false, labelledBy, icon, action } = props;
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(SEARCH_PAGE_SIZE);
  const valueId = useId();
  const single = props.groups === undefined && props.multiple !== true ? props : null;
  const search = single?.search;
  const selectedIndex = single
    ? Math.max(
        0,
        single.options.findIndex((option) => option.value === single.value),
      )
    : null;
  const menu = useMenu({
    open,
    placement: "bottom-start",
    offset: 4,
    // Several values or sections have no single "current" row: keyboard opening lands on the first item.
    selectedIndex: search ? null : selectedIndex,
    sheetTitle: menuLabel,
    onOpenChange: (next) => {
      setOpen(next);
      if (next) search?.onOpen();
      else {
        setQuery("");
        setLimit(SEARCH_PAGE_SIZE);
      }
    },
  });

  const reference = useMergeRefs<HTMLButtonElement>([menu.refs.setReference, props.triggerRef]);

  // The value on the button; a `multiple` or `groups` menu without one shows the fixed label alone.
  let valueText: string | null;
  if (single) valueText = single.options[selectedIndex ?? 0]?.label ?? "";
  else if (props.multiple) {
    const picked = props.options.filter((option) => props.value.includes(option.value)).map((option) => option.label);
    const summary = picked.length > 2 ? String(picked.length) : picked.join(tc("list_separator"));
    valueText = picked.length ? (props.valueText ?? summary) : null;
  } else valueText = props.valueText || null;
  const named = valueText === null ? menuLabel : format(valueText);
  const [prefix, suffix] = splitValueTemplate(format);

  const term = query.trim().toLocaleLowerCase();
  const matches =
    single && search && term
      ? single.options.filter((option) => option.label.toLocaleLowerCase().includes(term))
      : (single?.options ?? []);
  const typed = single && search && term ? search.textOption(query.trim()) : null;

  let items: ReactNode;
  if (props.groups) {
    items = props.groups.map((group, index) => (
      <Fragment key={index}>
        {index > 0 && <div role="separator" className="ui-filter-menu__separator" />}
        <MenuSection label={group.label}>
          {group.options.map((option) => (
            <FilterMenuItem
              key={option.value}
              option={option}
              checked={option.value === group.value}
              onSelect={(value) => group.onChange(value)}
            />
          ))}
        </MenuSection>
      </Fragment>
    ));
  } else if (props.multiple) {
    const { value, onChange } = props;
    items = props.options.map((option) => (
      <FilterMenuItem
        key={option.value}
        option={option}
        multiple
        checked={value.includes(option.value)}
        onSelect={(next) => onChange(value.includes(next) ? value.filter((item) => item !== next) : [...value, next])}
      />
    ));
  } else if (single) {
    items = (
      <>
        {typed && !matches.some((option) => option.value === typed.value) && (
          <FilterMenuItem option={typed} checked={typed.value === single.value} onSelect={single.onChange} />
        )}
        {(search ? matches.slice(0, limit) : matches).map((option) => (
          <FilterMenuItem
            key={option.value}
            option={option}
            checked={option.value === single.value}
            onSelect={single.onChange}
          />
        ))}
        {search && matches.length > limit && (
          <MoreOptions label={search.moreLabel} onMore={() => setLimit((n) => n + SEARCH_PAGE_SIZE)} />
        )}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        ref={reference}
        className={["ui-filter-menu-button", className].filter(Boolean).join(" ")}
        data-active={active ? "true" : undefined}
        data-testid={testId}
        disabled={disabled}
        title={named}
        aria-label={icon && valueText !== null && !labelledBy ? named : undefined}
        aria-labelledby={labelledBy ? `${labelledBy} ${valueId}` : undefined}
        {...menu.getReferenceProps()}
      >
        {icon ? (
          <span className="ui-filter-menu-button__icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className="ui-filter-menu-button__text">
          {valueText === null ? (
            <span id={valueId}>{menuLabel}</span>
          ) : (
            <>
              {prefix && !icon ? <span className="ui-filter-menu-button__label">{prefix}</span> : null}
              <span id={valueId} className="ui-filter-menu-button__value">
                {valueText}
              </span>
              {suffix && !icon ? <span className="ui-filter-menu-button__label">{suffix}</span> : null}
            </>
          )}
        </span>
        <LucideGlyph icon={ChevronDown} size={14} aria-hidden="true" className="ui-filter-menu-button__chevron" />
      </button>
      <MenuFloating menu={menu}>
        <div
          ref={menu.refs.setFloating}
          data-testid={testId ? `${testId}-menu` : undefined}
          {...menu.getFloatingProps({ className: "ui-filter-menu", "aria-label": menuLabel })}
        >
          {search && (
            <MenuSearchInput
              label={search.label}
              value={query}
              onChange={(next) => {
                setQuery(next);
                setLimit(SEARCH_PAGE_SIZE);
              }}
            />
          )}
          {search?.status && (
            <div role="status" className="legacy-menu-space-note">
              {search.status}
            </div>
          )}
          {items}
          {action && (
            <>
              <div role="separator" className="ui-filter-menu__separator" />
              <ActionItem action={action} />
            </>
          )}
        </div>
      </MenuFloating>
    </>
  );
}
