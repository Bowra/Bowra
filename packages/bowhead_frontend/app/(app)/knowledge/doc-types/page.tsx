"use client";

/**
 * Old extraction-table management address. Extraction tables live in the Knowledge page's Extraction tables tab
 * (`?tab=records`, PRD Q1); retain this route for static export, solely to redirect bookmarks and old links there.
 */

import { useEffect } from "react";

import { useAppRouter } from "@/lib/use-app-router";

export default function KnowledgeDocTypesRedirectPage() {
  const router = useAppRouter();
  useEffect(() => {
    router.replace("/knowledge?tab=records");
  }, [router]);
  return <div aria-busy="true" />;
}
