"use client";

/**
 * Number with an optional unit (controls audit, actions-forms §6b).
 *
 * - Always `type="text"` with `inputMode`: `type=number` reports "" for partial input such as "1e" and changes on
 *   wheel scroll. The draft string is kept; the caller parses and validates.
 * - The unit sits after the input and is part of the description, so "120, minutes" is read together.
 * - No min / max props: a text box cannot carry `aria-valuemin`, and nothing is clamped. Write the range in the
 *   Field hint and validate on save.
 */

import { forwardRef, type ChangeEvent, type InputHTMLAttributes, type ReactNode } from "react";

import { joinIds } from "@/components/ui/field-context";
import { controlClassName, useFieldWiring } from "@/components/ui/input";

export interface NumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "size" | "width" | "min" | "max" | "step" | "inputMode" | "readOnly"> {
  value: string;
  onValueChange?: (raw: string) => void;
  unit?: ReactNode;
  inputMode?: "numeric" | "decimal";
  /** `compact` (default) is 96px, right-aligned; `auto` keeps the browser width. */
  width?: "compact" | "auto";
  invalid?: boolean;
}

export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  {
    value,
    onValueChange,
    onChange,
    unit,
    inputMode = "numeric",
    width = "compact",
    invalid,
    autoComplete = "off",
    className,
    id,
    "aria-describedby": describedBy,
    ...rest
  },
  ref,
) {
  const wiring = useFieldWiring({ id, invalid, describedBy });
  const unitId = unit && wiring.id ? `${wiring.id}-unit` : undefined;
  const input = (
    <input
      {...rest}
      {...wiring}
      aria-describedby={joinIds(unitId, wiring["aria-describedby"])}
      ref={ref}
      type="text"
      inputMode={inputMode}
      value={value}
      autoComplete={autoComplete}
      spellCheck={false}
      className={controlClassName({ width }, "ui-number__input")}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        onChange?.(event);
        onValueChange?.(event.target.value);
      }}
    />
  );
  // Always wrapped: group cards stretch their control cell, and the wrapper keeps the input compact.
  return (
    <span className={["ui-number", className].filter(Boolean).join(" ")}>
      {input}
      {unit ? (
        <span id={unitId} className="ui-number__unit">
          {unit}
        </span>
      ) : null}
    </span>
  );
});
