"use client";

import { useTranslations } from "next-intl";

import { Banner, type BannerTone } from "@/components/ui/banner";

export type NetworkBannerStatus = "disconnected" | "reconnecting" | "restored" | "failed";

export interface NetworkBannerProps {
  status: NetworkBannerStatus;
  onDismiss?: () => void;
}

const STATUS_KEY: Record<NetworkBannerStatus, string> = {
  disconnected: "network_disconnected",
  reconnecting: "network_reconnecting",
  restored: "network_restored",
  failed: "network_failed",
};

const STATUS_TONE: Record<NetworkBannerStatus, BannerTone> = {
  disconnected: "warning",
  reconnecting: "warning",
  restored: "success",
  failed: "error",
};

/**
 * The chat's connection condition above the turns. While the browser is still reconnecting, an indeterminate edge bar
 * shows it is working. #9 (dingsiyan 2026-07-07): "failed" is the terminal give-up (the frontend stopped reconnecting),
 * distinct from the actively reconnecting "disconnected": an error with no progress, since nothing is retrying, and the
 * copy tells the user to refresh (the report is usually done server-side, so a reload hydrates it). Only a restored
 * connection can be closed.
 */
export function NetworkBanner({ status, onDismiss }: NetworkBannerProps) {
  const tStep = useTranslations("step_list");
  const tCommon = useTranslations("common");
  const retrying = status === "disconnected" || status === "reconnecting";
  return (
    <Banner
      tone={STATUS_TONE[status]}
      progress={retrying ? "indeterminate" : undefined}
      onDismiss={onDismiss && status === "restored" ? onDismiss : undefined}
      dismissLabel={tCommon("close")}
    >
      {tStep(STATUS_KEY[status])}
    </Banner>
  );
}
