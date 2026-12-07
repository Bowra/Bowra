"use client";

/**
 * /capabilities/plugins/new/ — create a Team Plugin (plugins page S3, FR17). `?from=list` says where 放弃 returns;
 * `PluginEditorPage` owns access and saving, this route only reads the address.
 */
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { PluginEditorPage } from "@/components/capabilities/plugin-editor-page";

export default function CapabilityPluginNewPage() {
  return (
    <Suspense fallback={null}>
      <PluginNewRoute />
    </Suspense>
  );
}

function PluginNewRoute() {
  const params = useSearchParams();
  return <PluginEditorPage mode="new" idRaw={null} fromRaw={params.get("from")} />;
}
