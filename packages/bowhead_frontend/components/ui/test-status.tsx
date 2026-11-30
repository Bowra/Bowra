"use client";

/**
 * Status line at the top of the section a connection test checks (config-form design §4 "Save and test").
 *
 * - `running` / `ok` / `failed` / `stale` (the saved result no longer matches the edited fields).
 * - `title` says what was found; `detail` says what was seen and what to do next.
 * - `checkedAt` shows when, in the shared list-time format.
 * - `error` adds 复制诊断信息 through ErrorDiagnosticsInline, outside the live region so it is not read twice.
 * - Icon plus text, no coloured side bar.
 */

import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Clock, LoaderCircle } from "lucide-react";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { ListTime } from "@/components/ui/list-time";
import type { ErrorSurface } from "@/lib/error-presentation";

export type TestState = "running" | "ok" | "failed" | "stale";

const ICONS = { running: LoaderCircle, ok: CircleCheck, failed: CircleAlert, stale: Clock } as const;

export function TestStatus({
  state,
  title,
  detail,
  checkedAt,
  error,
  surface = "settings",
  className,
}: {
  state: TestState;
  title: ReactNode;
  detail?: ReactNode;
  checkedAt?: Date | string | null;
  /** The failure object, when there is one, for 复制诊断信息. */
  error?: unknown;
  surface?: ErrorSurface;
  className?: string;
}) {
  const Icon = ICONS[state];
  return (
    <div className={["ui-test-status", `ui-test-status--${state}`, className].filter(Boolean).join(" ")} data-state={state}>
      <div className="ui-test-status__body" role="status" aria-busy={state === "running" || undefined}>
        <span className="ui-test-status__line">
          <Icon size={14} aria-hidden="true" className="ui-test-status__icon" />
          <span className="ui-test-status__title">{title}</span>
          {checkedAt && state !== "running" ? (
            <span className="ui-test-status__time">
              <ListTime value={checkedAt} empty="" />
            </span>
          ) : null}
        </span>
        {detail ? <span className="ui-test-status__detail">{detail}</span> : null}
      </div>
      {state === "failed" && error !== undefined ? <ErrorDiagnosticsInline error={error} surface={surface} /> : null}
    </div>
  );
}
