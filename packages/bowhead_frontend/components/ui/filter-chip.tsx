"use client";

import { cloneElement, isValidElement, useId, type ButtonHTMLAttributes, type MouseEvent, type ReactElement, type ReactNode } from "react";

import { Check } from "@/components/icons";
import { CompositeGroup, CompositeOption } from "@/components/ui/composite-selection";

export type FilterChipSize = "md" | "sm";

function chipClass(size: FilterChipSize, check: boolean, className?: string) {
  return ["ui-filter-chip", size === "sm" ? "ui-filter-chip--sm" : null, check ? "ui-filter-chip--check" : null, className]
    .filter(Boolean)
    .join(" ");
}

function hideFromAccessibility(icon: ReactNode): ReactNode {
  if (!isValidElement(icon)) return icon;
  return cloneElement(icon as ReactElement<{ "aria-hidden"?: boolean | "true" | "false" }>, { "aria-hidden": true });
}

function ChipContent({
  pressed,
  check,
  busy,
  count,
  icon,
  children,
}: {
  pressed: boolean;
  check: boolean;
  busy: boolean;
  count?: number;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {busy ? (
        <span className="ui-filter-chip__spinner" aria-hidden="true" />
      ) : check ? (
        <span className="ui-filter-chip__check" aria-hidden="true">{pressed ? <Check size={14} /> : null}</span>
      ) : icon ? (
        <span className="ui-filter-chip__icon" aria-hidden="true">{hideFromAccessibility(icon)}</span>
      ) : null}
      <span className="ui-filter-chip__label">{children}</span>
      {count === undefined ? null : <span className="ui-filter-chip__count">{count}</span>}
    </>
  );
}

export interface FilterChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "disabled" | "type"> {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  /** The fixed label; it never changes with the state ("显示未生成内容", not "包含…" once on). */
  children: ReactNode;
  /** A leading 16px check box, for "只看…" conditions. It wins over `icon`. */
  check?: boolean;
  /** A leading 16px icon that names the kind of filter (deep search's sliders); hidden from assistive technology. */
  icon?: ReactNode;
  /** A trailing count; uses --c-ink-2 when off (--c-ink-3 falls to 4.0:1 on the fill in dark). */
  count?: number;
  /** Results are refreshing: a spinner in place, the chip stays focusable. */
  busy?: boolean;
  disabled?: boolean;
  /** Why it cannot be used, read as its description. */
  disabledReason?: string;
  size?: FilterChipSize;
}

/**
 * A filter that applies as soon as it is pressed (controls standard 筛选与身份 · 筛选 chip): pressed filters the list,
 * pressing again clears it. A filter that picks one value from a list is a FilterMenuButton; a yes/no in a form is a
 * Checkbox; switching views is a SegmentedControl.
 */
export function FilterChip({
  pressed,
  onPressedChange,
  children,
  check = false,
  icon,
  count,
  busy = false,
  disabled = false,
  disabledReason,
  size = "md",
  className,
  onClick,
  ...rest
}: FilterChipProps) {
  const reasonId = useId();
  const reason = disabled && disabledReason ? reasonId : undefined;
  return (
    <>
      <button
        {...rest}
        type="button"
        className={chipClass(size, check, className)}
        aria-pressed={pressed}
        aria-disabled={disabled || undefined}
        aria-busy={busy || undefined}
        aria-describedby={[rest["aria-describedby"], reason].filter(Boolean).join(" ") || undefined}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          onClick?.(event);
          if (event.defaultPrevented || disabled || busy) return;
          onPressedChange(!pressed);
        }}
      >
        <ChipContent pressed={pressed} check={check} busy={busy} count={count} icon={icon}>
          {children}
        </ChipContent>
      </button>
      {reason ? (
        <span id={reason} className="sr-only">
          {disabledReason}
        </span>
      ) : null}
    </>
  );
}

export interface FilterChipOption {
  value: string;
  label: ReactNode;
  count?: number;
  disabled?: boolean;
  disabledReason?: string;
}

interface FilterChipGroupBase {
  options: FilterChipOption[];
  /** The group's name; one of the two is required. */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  size?: FilterChipSize;
  className?: string;
}

export type FilterChipGroupProps =
  | (FilterChipGroupBase & { mode: "single"; value: string | null; onValueChange: (value: string) => void })
  | (FilterChipGroupBase & {
      mode: "multiple";
      value: string[];
      onValueChange: (value: string[]) => void;
      /** At most this many; the rest become unavailable, with `maxReason` shown under the group. */
      max?: number;
      maxReason?: string;
    });

/**
 * A row of filter chips. `single` is a radio group: one Tab stop, arrows move and select (the list refreshes for the
 * last choice only). `multiple` is a group of FilterChips, each its own Tab stop, with an optional maximum.
 */
export function FilterChipGroup(props: FilterChipGroupProps) {
  const hintId = useId();
  const { options, size = "md", className } = props;
  const groupClass = ["ui-filter-chip-group", className].filter(Boolean).join(" ");

  if (props.mode === "single") {
    const { value, onValueChange } = props;
    return (
      <CompositeGroup
        className={groupClass}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        containerRole="radiogroup"
        itemRole="radio"
        selectedAttr="aria-checked"
        onSelectValue={(next) => {
          const option = options.find((item) => item.value === next);
          if (option && !option.disabled && next !== value) onValueChange(next);
        }}
      >
        {options.map((option) => (
          <CompositeOption
            key={option.value}
            value={option.value}
            role="radio"
            aria-checked={value === option.value}
            aria-disabled={option.disabled || undefined}
            className={chipClass(size, false)}
            onClick={() => {
              if (!option.disabled && option.value !== value) onValueChange(option.value);
            }}
          >
            <ChipContent pressed={value === option.value} check={false} busy={false} count={option.count}>
              {option.label}
            </ChipContent>
          </CompositeOption>
        ))}
      </CompositeGroup>
    );
  }

  const { value, onValueChange, max, maxReason } = props;
  const full = max !== undefined && value.length >= max;
  return (
    <div className={groupClass} role="group" aria-label={props["aria-label"]} aria-labelledby={props["aria-labelledby"]} aria-describedby={full && maxReason ? hintId : undefined}>
      {options.map((option) => {
        const pressed = value.includes(option.value);
        const atMax = full && !pressed;
        return (
          <FilterChip
            key={option.value}
            pressed={pressed}
            count={option.count}
            size={size}
            disabled={Boolean(option.disabled) || atMax}
            disabledReason={option.disabled ? option.disabledReason : undefined}
            // At the maximum, the visible hint under the group is the reason.
            aria-describedby={atMax && !option.disabled && maxReason ? hintId : undefined}
            onPressedChange={(next) => onValueChange(next ? [...value, option.value] : value.filter((item) => item !== option.value))}
          >
            {option.label}
          </FilterChip>
        );
      })}
      {full && maxReason ? (
        <p id={hintId} className="ui-filter-chip-hint">
          {maxReason}
        </p>
      ) : null}
    </div>
  );
}
