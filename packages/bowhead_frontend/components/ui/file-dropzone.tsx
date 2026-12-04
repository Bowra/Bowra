"use client";

import { useId, useRef, useState, type DragEvent, type MutableRefObject, type ReactNode, type Ref } from "react";
import { useTranslations } from "next-intl";

import { Upload } from "@/components/icons";

/**
 * Why a drop or pick was refused. `type` and `size` name the file; `count` (several files on a single-file zone) says
 * how many were dropped or picked, for copy such as "You dropped 3 files".
 */
export type FileRejection = { kind: "type" | "size"; file: File } | { kind: "count"; count: number };

export interface FileDropzoneProps {
  /** Passed to the file input and checked after a drop or pick (".zip,.md", "image/*", "application/pdf"). */
  accept?: string;
  /** `false` (default): several files at once are refused as a batch, never cut down to the first. */
  multiple?: boolean;
  /** Checked after a drop or pick. */
  maxBytes?: number;
  onFiles: (files: File[]) => void;
  /** The page writes the actionable error (what was wrong, what to do). */
  onReject?: (reason: FileRejection) => void;
  /** "拖入文件，或点击选择" (13 / 600). */
  title: ReactNode;
  /** Formats and size limit (12), so people know before they drag. */
  hint?: ReactNode;
  /** The chosen file's card: the zone then shrinks to a compact "choose another file". */
  selected?: ReactNode;
  replaceLabel?: ReactNode;
  disabled?: boolean;
  /** Working on the last file: aria-busy, drops ignored, the picker stays closed. */
  busy?: boolean;
  /** For a page that also opens the picker from elsewhere. */
  inputRef?: Ref<HTMLInputElement>;
  /** `data-testid` on the hidden file input, where tests set the chosen files. */
  inputTestId?: string;
  className?: string;
}

type DragState = { kind: "ready" } | { kind: "reject"; reason: "type" | "count" };

function acceptTokens(accept?: string): string[] {
  return (accept ?? "").split(",").map((token) => token.trim().toLowerCase()).filter(Boolean);
}

function typeMatches(type: string, token: string): boolean {
  return token.endsWith("/*") ? type.startsWith(token.slice(0, -1)) : type === token;
}

/** Whether a chosen or dropped file fits `accept`: extensions by name, MIME types (with `type/*`) by type. */
export function fileMatchesAccept(file: { name: string; type: string }, accept?: string): boolean {
  const tokens = acceptTokens(accept);
  if (tokens.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return tokens.some((token) => (token.startsWith(".") ? name.endsWith(token) : typeMatches(type, token)));
}

function dragKey(state: DragState | null): string {
  return state === null ? "" : state.kind === "ready" ? "ready" : `reject:${state.reason}`;
}

function hasFiles(dataTransfer: DataTransfer | null): boolean {
  return Boolean(dataTransfer && Array.from(dataTransfer.types ?? []).includes("Files"));
}

/**
 * The verdict while files are dragged over. Names are not known yet, only MIME types, and not in every browser: a type
 * is refused only when `accept` lists MIME types alone and every dragged type is known and fits none of them. Anything
 * uncertain passes and is checked after the drop.
 */
function judge(dataTransfer: DataTransfer, accept: string | undefined, multiple: boolean): DragState {
  const items = Array.from(dataTransfer.items ?? []).filter((item) => item.kind === "file");
  if (!multiple && items.length > 1) return { kind: "reject", reason: "count" };
  const tokens = acceptTokens(accept);
  const types = items.map((item) => (item.type || "").toLowerCase());
  const certain = tokens.length > 0 && !tokens.some((token) => token.startsWith(".")) && types.length > 0 && types.every(Boolean);
  if (certain && types.every((type) => !tokens.some((token) => typeMatches(type, token)))) return { kind: "reject", reason: "type" };
  return { kind: "ready" };
}

/**
 * Where a file is uploaded (controls standard 操作 · 拖放区): drag files in, or press it to open the file picker. While
 * files are dragged over, it says whether it takes them; a drop or pick is checked for type, count and size, and what
 * fails goes to `onReject` for the page to explain. Chat attachments use the composer's own drop handling instead.
 */
export function FileDropzone({
  accept,
  multiple = false,
  maxBytes,
  onFiles,
  onReject,
  title,
  hint,
  selected,
  replaceLabel,
  disabled = false,
  busy = false,
  inputRef,
  inputTestId,
  className,
}: FileDropzoneProps) {
  const t = useTranslations("common.dropzone");
  const titleId = useId();
  const hintId = useId();
  const [drag, setDrag] = useState<DragState | null>(null);
  const depth = useRef(0);
  const input = useRef<HTMLInputElement | null>(null);
  const blocked = disabled || busy;

  const setInput = (node: HTMLInputElement | null) => {
    input.current = node;
    if (typeof inputRef === "function") inputRef(node);
    else if (inputRef) (inputRef as MutableRefObject<HTMLInputElement | null>).current = node;
  };

  const take = (files: File[]) => {
    if (files.length === 0) return;
    if (!multiple && files.length > 1) {
      onReject?.({ kind: "count", count: files.length });
      return;
    }
    const accepted: File[] = [];
    for (const file of files) {
      if (!fileMatchesAccept(file, accept)) onReject?.({ kind: "type", file });
      else if (maxBytes !== undefined && file.size > maxBytes) onReject?.({ kind: "size", file });
      else accepted.push(file);
    }
    if (accepted.length > 0) onFiles(accepted);
  };

  const dragHandlers = {
    onDragEnter: (event: DragEvent<HTMLButtonElement>) => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (blocked) return;
      depth.current += 1;
      setDrag(judge(event.dataTransfer, accept, multiple));
    },
    onDragOver: (event: DragEvent<HTMLButtonElement>) => {
      if (!hasFiles(event.dataTransfer)) return;
      // Always prevent the default, or a dropped file would replace the page.
      event.preventDefault();
      if (blocked) {
        event.dataTransfer.dropEffect = "none";
        return;
      }
      const next = judge(event.dataTransfer, accept, multiple);
      // A wrong type cannot be dropped. Several files can, so the page can explain the refusal after the drop.
      event.dataTransfer.dropEffect = next.kind === "reject" && next.reason === "type" ? "none" : "copy";
      setDrag((previous) => (dragKey(previous) === dragKey(next) ? previous : next));
    },
    onDragLeave: (event: DragEvent<HTMLButtonElement>) => {
      // Moving over the icon or text inside fires leave and enter in pairs: count them, so the zone does not flicker.
      depth.current = Math.max(0, depth.current - 1);
      // Leaving for somewhere outside also ends it; without a known target the count decides.
      const related = event.relatedTarget;
      if (depth.current === 0 || (related instanceof Node && !event.currentTarget.contains(related))) {
        depth.current = 0;
        setDrag(null);
      }
    },
    onDrop: (event: DragEvent<HTMLButtonElement>) => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      depth.current = 0;
      setDrag(null);
      if (!blocked) take(Array.from(event.dataTransfer.files ?? []));
    },
  };

  const open = () => {
    if (!blocked) input.current?.click();
  };
  const reason = drag?.kind === "reject" ? t(drag.reason === "count" ? "too_many" : "wrong_type") : null;
  const zoneClass = [
    "ui-dropzone",
    selected ? "ui-dropzone--compact" : null,
    drag?.kind === "ready" ? "is-active" : null,
    drag?.kind === "reject" ? "is-rejected" : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={["ui-dropzone-field", className].filter(Boolean).join(" ")}>
      {selected}
      <button
        type="button"
        className={zoneClass}
        aria-labelledby={titleId}
        aria-describedby={selected || !(reason ?? hint) ? undefined : hintId}
        aria-busy={busy || undefined}
        aria-disabled={disabled || undefined}
        onClick={open}
        {...dragHandlers}
      >
        {selected ? (
          <>
            <Upload size={16} aria-hidden="true" />
            <span id={titleId} className="ui-dropzone__title">
              {reason ?? replaceLabel ?? t("replace")}
            </span>
          </>
        ) : (
          <>
            <span className="ui-dropzone__icon" aria-hidden="true">
              {busy ? <span className="ui-dropzone__spinner" /> : <Upload size={20} />}
            </span>
            <span id={titleId} className="ui-dropzone__title">
              {title}
            </span>
            {reason ?? hint ? (
              <span id={hintId} className="ui-dropzone__hint">
                {reason ?? hint}
              </span>
            ) : null}
          </>
        )}
      </button>
      <input
        ref={setInput}
        type="file"
        data-testid={inputTestId}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        accept={accept}
        multiple={multiple}
        onChange={(event) => {
          take(Array.from(event.target.files ?? []));
          // Cleared after each pick, so choosing the same file again still counts.
          event.target.value = "";
        }}
      />
      <span role="status" aria-live="polite" className="sr-only">
        {drag ? (reason ?? t("ready")) : ""}
      </span>
    </div>
  );
}
