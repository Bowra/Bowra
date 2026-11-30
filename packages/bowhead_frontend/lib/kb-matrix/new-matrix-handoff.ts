/**
 * "打开为矩阵" handoff from the knowledge file list to the new-matrix flow. The selection can be long (URL length is
 * unbounded), so it travels through sessionStorage, with whether it holds the viewer's personal files: those only go
 * into only-me matrices, so the flow picks "仅自己" for them.
 */

export const NEW_MATRIX_FILES_KEY = "kbMatrixNewFiles";
export const NEW_MATRIX_PERSONAL_KEY = "kbMatrixNewFilesPersonal";

export interface NewMatrixHandoff {
  fileIds: string[];
  /** The selection holds at least one of the viewer's personal files. */
  hasPersonal: boolean;
}

/** Store the selection; storage unavailable → the flow falls back to choosing files by hand. */
export function writeNewMatrixHandoff(fileIds: string[], hasPersonal: boolean): void {
  try {
    sessionStorage.setItem(NEW_MATRIX_FILES_KEY, JSON.stringify(fileIds));
    if (hasPersonal) sessionStorage.setItem(NEW_MATRIX_PERSONAL_KEY, "1");
    else sessionStorage.removeItem(NEW_MATRIX_PERSONAL_KEY);
  } catch {
    /* sessionStorage unavailable. */
  }
}

export function readNewMatrixHandoff(): NewMatrixHandoff {
  if (typeof window === "undefined") return { fileIds: [], hasPersonal: false };
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(NEW_MATRIX_FILES_KEY) ?? "[]");
    const fileIds = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    return { fileIds, hasPersonal: fileIds.length > 0 && sessionStorage.getItem(NEW_MATRIX_PERSONAL_KEY) === "1" };
  } catch {
    return { fileIds: [], hasPersonal: false };
  }
}

export function clearNewMatrixHandoff(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(NEW_MATRIX_FILES_KEY);
    sessionStorage.removeItem(NEW_MATRIX_PERSONAL_KEY);
  } catch {
    /* sessionStorage unavailable. */
  }
}
