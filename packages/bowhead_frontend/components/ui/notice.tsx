import type { CSSProperties, ReactNode } from "react";

export type NoticeTone = "info" | "success" | "warning" | "error" | "muted";

export interface NoticeProps {
  tone?: NoticeTone;
  announce?: "polite" | "assertive" | "off";
  children: ReactNode;
  style?: CSSProperties;
  /** Classes appended after settings-notice (legacy classes moved from inline styles, UI-refresh hooks). */
  className?: string;
  /** So a field or a button can point `aria-describedby` at the notice. */
  id?: string;
  /** `data-*` attributes (a test id, a state hook) go on the root. */
  [data: `data-${string}`]: string | number | boolean | undefined;
}

/**
 * Inline notice: one short message inside a section, dialog or form. For a page or section in an ongoing condition
 * with actions or a dismiss button, use `Banner`.
 *
 * `announce` defaults to `assertive` for errors (an alert) and `polite` for everything else (a status). Pass `off` for a
 * note that is there when the page opens, so screen readers read it in order instead of announcing it.
 */
export function Notice({ tone = "info", announce, children, style, className, id, ...data }: NoticeProps) {
  const mode = announce ?? (tone === "error" ? "assertive" : "polite");
  return (
    <div
      {...data}
      id={id}
      className={`settings-notice settings-notice--${tone}${className ? ` ${className}` : ""}`}
      role={mode === "assertive" ? "alert" : mode === "polite" ? "status" : undefined}
      aria-live={mode === "off" ? undefined : mode}
      style={style}
    >
      {children}
    </div>
  );
}
