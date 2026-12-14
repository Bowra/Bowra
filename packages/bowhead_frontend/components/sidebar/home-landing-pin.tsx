"use client";

import { useTranslations } from "next-intl";

import { Pin } from "@/components/icons";
import { Banner } from "@/components/ui/banner";
import { IconButton } from "@/components/ui/icon-button";
import type { HomeLanding } from "@/lib/home-landing";
import type { HomeLandingPage } from "@/lib/sidebar-nav";

/**
 * The pin beside 首页 or 动态 (home-feed PRD FR1). The pinned row keeps its pin visible; the other shows it on
 * hover and keyboard focus. Pressing the pinned one does nothing: one of the two is always the start page.
 */
export function SidebarPinButton({ page, landing, product }: { page: HomeLandingPage; landing: HomeLanding; product: string }) {
  const t = useTranslations("sidebar");
  const pinned = landing.page === page;
  return (
    <IconButton
      size="sm"
      className="unified-sidebar-pin"
      icon={<Pin />}
      // The two pins sit side by side, so each names its page for a screen reader.
      label={t("pin", { product, page: t(page) })}
      title={pinned ? t("pinned", { product }) : undefined}
      pressed={pinned}
      data-testid={`sidebar-pin-${page}`}
      onClick={() => {
        if (!pinned) void landing.pin(page);
      }}
    />
  );
}

/** Once per account: what the two pages are and how to choose the start page (FR4). */
export function HomeLandingIntro({ landing, product }: { landing: HomeLanding; product: string }) {
  const t = useTranslations("sidebar");
  if (!landing.showIntro) return null;
  return (
    <Banner
      tone="info"
      icon={null}
      layout="inline"
      announce="off"
      className="unified-sidebar-landing-intro"
      title={t("landingIntro.title")}
      onDismiss={() => void landing.dismissIntro()}
      dismissAppearance="text"
      dismissLabel={t("landingIntro.dismiss")}
      data-testid="sidebar-landing-intro"
    >
      {t("landingIntro.body", { product })}
    </Banner>
  );
}
