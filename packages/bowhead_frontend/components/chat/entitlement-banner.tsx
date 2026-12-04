"use client";

/**
 * Licensing FE slice A (§13.2) — entitlement condition banner.
 *
 * A shared Banner below the top nav (mounted in main.v2-main after v2-main-head, app/page.tsx) that pushes the
 * workspace down — never an overlay. `active` renders nothing (healthy is silent). State comes from the
 * entitlement-store (X-Entitlement-Health on a 200, or the 402/403 deny code). The Banner carries the state
 * (`data-state`) and the test id, and `.ent-banner` places it under the top bar.
 *
 * Copy comes from the `entitlement` messages, except the tamper error code, which is shown verbatim as a support
 * reference (confirmed by the product owner on 2026-11-30). Action links route to LICENSE_ACTION_HREF — the in-app admin licensing home by
 * default (no dead `#` links); an external sales/support portal can be supplied via
 * NEXT_PUBLIC_BOWHEAD_LICENSE_CONTACT_URL, which opens in the same tab as before. An online activation/renewal flow is
 * Phase 3 (out of scope).
 */

import { useTranslations } from "next-intl";

import { useEntitlement } from "@/lib/entitlement-store";
import {
  BadgeCheck as LucideBadgeCheck,
  CircleX as LucideCircleX,
  Lock as LucideLock,
  RotateCw as LucideRotateCw,
  Upload as LucideUpload,
  type LucideIcon,
} from "lucide-react";
import { LucideGlyph } from "@/components/icon-refresh";
import { CharIconText } from "@/components/char-icon";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { ButtonLink } from "@/components/ui/button-link";

/** Where Renew / Upload License / Contact Support / View Reason point: an unprefixed app route (ButtonLink adds the
 *  public-entry prefix) or the external override URL. */
const LICENSE_ACTION_HREF = process.env.NEXT_PUBLIC_BOWHEAD_LICENSE_CONTACT_URL || "/team/settings/license/";

const IconLock = () => (
  <LucideGlyph icon={LucideLock} size={12} />
);

/** The persistent read-only chip rendered near the composer input (over_grace / suspended). */
export function EntitlementReadOnlyChip() {
  const t = useTranslations("entitlement");
  return (
    <span className="ent-ro-chip" data-testid="ent-ro-chip">
      <IconLock />
      {t("read_only")} <span className="dim">{t("read_only_restore")}</span>
    </span>
  );
}

function DegradedTag() {
  const t = useTranslations("entitlement");
  return (
    <>
      {" "}
      <Badge tone="outline" size="sm">{t("degraded_tag")}</Badge>
    </>
  );
}

/** A license action: secondary for the main step, ghost for the reading link (with ↗ when it leads elsewhere). */
function LicenseLink({ children, main = false, outward = false, icon }: {
  children: string;
  main?: boolean;
  outward?: boolean;
  icon?: LucideIcon;
}) {
  return (
    <ButtonLink href={LICENSE_ACTION_HREF} size="sm" variant={main ? "secondary" : "ghost"} icon={icon} external={false}>
      {outward ? <CharIconText ch="↗" at="end">{children}</CharIconText> : children}
    </ButtonLink>
  );
}

/** Names the state for tests and diagnostics, and places the Banner under the top bar. */
function placed(state: string) {
  return { className: "ent-banner", "data-testid": "ent-banner", "data-state": state } as const;
}

/** YYYY-MM-DD from an ISO grace-until (handles both date-only and full timestamps). */
function fmtGraceDate(raw: string | null): string {
  if (!raw) return "";
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : raw;
}

export function EntitlementBanner() {
  const t = useTranslations("entitlement");
  const ent = useEntitlement();
  if (!ent.visible) return null;

  const { health, graceUntil, degraded, dismissible, dismiss } = ent;
  const onDismiss = dismissible ? dismiss : undefined;
  const dismissLabel = t("close");

  // ── grace — warning, dismissible (re-appears next session) ──
  if (health === "grace") {
    return (
      <Banner
        {...placed("grace")}
        tone="warning"
        onDismiss={onDismiss}
        dismissLabel={dismissLabel}
        actions={<LicenseLink outward>{t("contact_sales_renew")}</LicenseLink>}
      >
        {t("grace_msg_before")}<b>{fmtGraceDate(graceUntil)}</b>{t("grace_msg_after")}
        {degraded ? <DegradedTag /> : null}
      </Banner>
    );
  }

  // ── over_grace — read-only, persistent ──
  if (health === "over_grace") {
    return (
      <Banner
        {...placed("over_grace")}
        tone="error"
        icon={<LucideGlyph icon={LucideLock} size={16} />}
        title={t("read_only")}
        actions={(
          <>
            <LicenseLink outward>{t("contact_sales_renew")}</LicenseLink>
            <LicenseLink main>{t("renew_now")}</LicenseLink>
          </>
        )}
      >
        {t("over_grace_msg_before")}<b>{t("read_only")}</b>{t("over_grace_msg_after")}
        {degraded ? <DegradedTag /> : null}
      </Banner>
    );
  }

  // ── suspended — admin-directed, no self-serve CTA ──
  if (health === "suspended") {
    return (
      <Banner
        {...placed("suspended")}
        tone="error"
        icon={<LucideGlyph icon={LucideCircleX} size={16} />}
        title={t("read_only")}
        actions={<LicenseLink outward>{t("view_suspend_reason")}</LicenseLink>}
      >
        <b>{t("suspended_team")}</b>{t("suspended_msg_after")}
      </Banner>
    );
  }

  // ── needs_license — on-prem not activated ──
  if (health === "needs_license") {
    return (
      <Banner
        {...placed("needs_license")}
        tone="info"
        icon={<LucideGlyph icon={LucideBadgeCheck} size={16} />}
        actions={(
          <>
            <LicenseLink>{t("how_to_get_license")}</LicenseLink>
            <LicenseLink main icon={LucideUpload}>{t("upload_license")}</LicenseLink>
          </>
        )}
      >
        {t("needs_license_before")}<b>{t("needs_license_term")}</b>{t("needs_license_after")}
      </Banner>
    );
  }

  // ── tamper — strongest, app hard-blocked; the error code stays verbatim ──
  if (health === "tamper") {
    return (
      <Banner {...placed("tamper")} tone="error" actions={<LicenseLink main>{t("contact_support")}</LicenseLink>}>
        <b>{t("tamper_label")}</b>{t("tamper_msg_after")} <code translate="no">err · E-LIC-403</code>
      </Banner>
    );
  }

  // ── active + degraded — quietest standalone banner (informational, never red) ──
  if (health === "active" && degraded) {
    return (
      <Banner
        {...placed("degraded")}
        icon={<LucideGlyph icon={LucideRotateCw} size={16} />}
        onDismiss={onDismiss}
        dismissLabel={dismissLabel}
      >
        {t("active_degraded_msg")}
      </Banner>
    );
  }

  return null;
}
