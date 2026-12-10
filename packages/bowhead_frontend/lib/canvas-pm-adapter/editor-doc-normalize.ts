/**
 * Project a canvas document into the representation that the editor holds after setContent.
 * Use this representation for editor comparisons. The source document can carry attributes
 * that the editor schema omits but the Markdown serializer uses, such as list compactness.
 */

import { Node as PMNode, type Schema } from "@tiptap/pm/model";
import type { JSONContent } from "@tiptap/react";

export function normalizeDocForEditor(
  schema: Schema,
  doc: JSONContent,
): JSONContent {
  try {
    return PMNode.fromJSON(schema, doc as never).toJSON() as JSONContent;
  } catch {
    // On parse failure, return unchanged: comparison can only report a difference → one extra setContent,
    // matching pre-fix behavior, never suppressing an update that should be applied.
    return doc;
  }
}

function omitRev(record: Record<string, unknown>): Record<string, unknown> {
  const out = { ...record };
  delete out.rev;
  return out;
}

/**
 * Drop the server revision that section nodes carry (`meta.extras.rev` on text-based nodes, `payload.rev` on
 * atomic nodes). A save writes the new revision into the store, so the next document differs from the editor
 * only by this number. Saves take revisions from the save hook, not from the document, so a revision-only
 * difference must not replace the editor document: that moves the cursor and breaks Undo after every autosave.
 */
export function withoutSectionRevisions(doc: JSONContent): JSONContent {
  const attrs = doc.attrs as Record<string, unknown> | undefined;
  let nextAttrs = attrs;
  const meta = attrs?.meta as Record<string, unknown> | undefined;
  const extras = meta?.extras as Record<string, unknown> | undefined;
  if (meta && extras && typeof extras === "object" && "rev" in extras) {
    const rest = omitRev(extras);
    const nextMeta: Record<string, unknown> = { ...meta, extras: rest };
    if (Object.keys(rest).length === 0) delete nextMeta.extras;
    nextAttrs = { ...nextAttrs, meta: nextMeta };
  }
  const payload = attrs?.payload as Record<string, unknown> | undefined;
  if (payload && typeof payload === "object" && "rev" in payload) {
    nextAttrs = { ...nextAttrs, payload: omitRev(payload) };
  }
  return {
    ...doc,
    ...(nextAttrs !== attrs ? { attrs: nextAttrs } : {}),
    ...(doc.content ? { content: doc.content.map(withoutSectionRevisions) } : {}),
  };
}
