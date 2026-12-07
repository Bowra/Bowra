"use client";

/**
 * /capabilities/plugins/detail/?id=<tcap_…|builtin:<name>> — one Plugin's page (plugins page S2). Static export: one
 * page with the Plugin in the query; `PluginDetailPage` owns loading and not-found, this route only reads the address.
 */
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { PluginDetailPage } from "@/components/capabilities/plugin-detail-page";

export default function CapabilityPluginDetailPage() {
  return (
    <Suspense fallback={null}>
      <PluginDetailRoute />
    </Suspense>
  );
}

function PluginDetailRoute() {
  const params = useSearchParams();
  return <PluginDetailPage refRaw={params.get("id")} />;
}
