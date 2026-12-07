"use client";

/**
 * The Turn's process files that cleanup removed, for the trace's output chips (sandbox process files §4.3).
 *
 * Provided around a Turn's trace from the events envelope (owner only). Without a provider (replay, spike harness,
 * another person's view) nothing is marked and every chip opens its file as before.
 */
import { createContext, useContext, type ReactNode } from "react";

import type { CleanedFiles } from "@/lib/cleaned-files";

const NONE: CleanedFiles = {};
const CleanedFilesContext = createContext<CleanedFiles>(NONE);

export function CleanedFilesProvider({ files, children }: { files?: CleanedFiles | null; children: ReactNode }) {
  return <CleanedFilesContext.Provider value={files ?? NONE}>{children}</CleanedFilesContext.Provider>;
}

export function useCleanedFiles(): CleanedFiles {
  return useContext(CleanedFilesContext);
}
