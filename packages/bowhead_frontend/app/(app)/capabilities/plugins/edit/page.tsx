"use client";

/**
 * /capabilities/plugins/edit/?id=<tcap_…> — edit a Team Plugin (plugins page S3, FR17). Static export: one page with
 * the Plugin in the query; `PluginEditorPage` owns access, loading and not-found, this route only reads the address.
 */
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { PluginEditorPage } from "@/components/capabilities/plugin-editor-page";

export default function CapabilityPluginEditPage() {
  return (
    <Suspense fallback={null}>
      <PluginEditRoute />
    </Suspense>
  );
}

function PluginEditRoute() {
  const params = useSearchParams();
  return <PluginEditorPage mode="edit" idRaw={params.get("id")} fromRaw={params.get("from")} />;
}
