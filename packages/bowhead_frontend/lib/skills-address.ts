"use client";

/**
 * The Skills page's address (PRD FR6, FR15; docs/sprints/skills-pages-2026-12-05/tech-design-s3.md §2): both tabs keep
 * their search and filters in the address and name the open Skill as `?skill=<ref>`.
 *
 * - Filter changes replace the current history entry, so typing adds no entries and reload or Back restores them.
 * - Opening a Skill pushes one entry, so Back closes the drawer and keeps the filters. Closing a drawer this page opened
 *   goes Back; closing one a link opened replaces the entry without `skill`.
 * - Addresses the page wrote itself are not read back; any other change (the sidebar's 技能 while filtered, Back or
 *   Forward across pages) sets the filters from the address.
 *
 * Writes use the history API, as the Tools page does; Next.js keeps `useSearchParams` in step with them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";

export interface SkillsAddressSpec<F> {
  /** The filter keys this tab keeps in the address. */
  keys: readonly string[];
  /** Filters an address asks for; unknown values read as their default. */
  read: (params: URLSearchParams) => F;
  /** Writes non-default filters into `params` (the keys are already removed). */
  write: (filters: F, params: URLSearchParams) => void;
}

/** Address parameters that only travel with an opened Skill. */
const SKILL_PARAMS = ["skill", "feedback_prefill"] as const;

export function useSkillsAddress<F extends object>(spec: SkillsAddressSpec<F>) {
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  const requestedSkill = searchParams?.get("skill") || null;
  const [filters, setFilterState] = useState<F>(() => spec.read(new URLSearchParams(search)));
  const filtersRef = useRef(filters);
  // Filter addresses this page wrote and has not seen come back yet.
  const ownWrites = useRef<string[]>([]);
  // Whether this page pushed the open Skill's history entry.
  const pushed = useRef(false);

  const keyOf = useCallback((params: URLSearchParams) => spec.keys.map((key) => `${key}=${params.get(key) ?? ""}`).join("&"), [spec.keys]);

  const writeAddress = useCallback(
    (mutate: (params: URLSearchParams) => void, mode: "replace" | "push") => {
      const url = new URL(window.location.href);
      mutate(url.searchParams);
      if (url.href === window.location.href) return;
      ownWrites.current = [...ownWrites.current.slice(-19), keyOf(url.searchParams)];
      const state = withoutNextRouterHistoryMarkers(window.history.state);
      if (mode === "push") window.history.pushState(state, "", url);
      else window.history.replaceState(state, "", url);
    },
    [keyOf],
  );

  // The address the filters were last read from or written to. The first render already read it, so a write made
  // before this effect first runs (a child's effect, such as the Agent repair context's search) is not undone.
  const lastSearch = useRef(search);
  useEffect(() => {
    if (lastSearch.current === search) return;
    lastSearch.current = search;
    const params = new URLSearchParams(search);
    const seen = ownWrites.current.indexOf(keyOf(params));
    if (seen >= 0) {
      // Our own write coming back (in order): drop it and any it superseded.
      ownWrites.current = ownWrites.current.slice(seen + 1);
      return;
    }
    const next = spec.read(params);
    filtersRef.current = next;
    setFilterState(next);
  }, [search, keyOf, spec]);

  useEffect(() => {
    if (!requestedSkill) pushed.current = false;
  }, [requestedSkill]);

  const updateFilters = useCallback(
    (next: Partial<F>) => {
      const merged = { ...filtersRef.current, ...next };
      filtersRef.current = merged;
      setFilterState(merged);
      writeAddress((params) => {
        for (const key of spec.keys) params.delete(key);
        spec.write(merged, params);
      }, "replace");
    },
    [spec, writeAddress],
  );

  /** Names `ref` as the open Skill: one new entry, or in place when a Skill is already open. */
  const openSkill = useCallback(
    (ref: string) => {
      const replacing = Boolean(new URL(window.location.href).searchParams.get("skill"));
      writeAddress((params) => {
        params.delete("feedback_prefill");
        params.set("skill", ref);
      }, replacing ? "replace" : "push");
      if (!replacing) pushed.current = true;
    },
    [writeAddress],
  );

  /** Removes the open Skill from the address: Back when this page added it, otherwise in place. */
  const closeSkill = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    writeAddress((params) => {
      for (const key of SKILL_PARAMS) params.delete(key);
    }, "replace");
  }, [writeAddress]);

  return { filters, updateFilters, requestedSkill, openSkill, closeSkill };
}
