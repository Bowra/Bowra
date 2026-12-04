"use client";

import { SettingsEmailSection } from "./email-config";
import { withUiHooks } from "./ui-hook-classes";
import rawStyles from "./email-service.module.css";

// Append a global ui-email-* hook to each class (new appearance in styles/ui-refresh-pages-settings.css).
const styles = withUiHooks(rawStyles, "ui-email");

/** The email service page body; its head (title and description) is drawn by the route through SettingsShell `header`. */
export function EmailServiceSettings() {
  return (
    <div className={styles.page}>
      <SettingsEmailSection />
    </div>
  );
}
