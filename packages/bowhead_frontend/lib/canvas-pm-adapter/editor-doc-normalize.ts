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
