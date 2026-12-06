"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";

import { builtinAgentHref } from "@/lib/agent-navigation";
import { useAppRouter } from "@/lib/use-app-router";

function decodeSegment(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] ?? "" : value ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Sends `/team/settings/subagents/<name>/` to the Agent's page in My Agents, keeping the query and hash. */
export function LegacyBuiltinAgentRedirect() {
  const router = useAppRouter();
  const name = decodeSegment(useParams<{ name: string }>()?.name);
  useEffect(() => {
    router.replace(`${builtinAgentHref(name)}${window.location.search}${window.location.hash}`);
  }, [name, router]);
  return null;
}
