/**
 * Process files of a Turn that cleanup removed (sandbox process files, detailed design §4.3).
 *
 * `GET /api/v1/turns/{id}/events` carries `cleaned_files` only for the Turn's owner, keyed by artifact id. A
 * trace chip for one of these files can no longer open it, so the trace shows it as cleaned instead.
 */

export interface CleanedFile {
  filename: string;
  /** The newer copy or the Turn's result that replaced it, while that file still exists. */
  resultArtifactId?: string;
  resultFilename?: string;
}

export type CleanedFiles = Readonly<Record<string, CleanedFile>>;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Read the envelope's `cleaned_files`; malformed entries are left out and anything else reads as none. */
export function parseCleanedFiles(raw: unknown): CleanedFiles {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const files: Record<string, CleanedFile> = {};
  for (const [artifactId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!artifactId.startsWith("art_") || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    const filename = text(entry.filename);
    if (!filename) continue;
    const resultArtifactId = text(entry.result_artifact_id);
    const resultFilename = text(entry.result_filename);
    files[artifactId] = {
      filename,
      ...(resultArtifactId ? { resultArtifactId } : {}),
      ...(resultArtifactId && resultFilename ? { resultFilename } : {}),
    };
  }
  return files;
}
