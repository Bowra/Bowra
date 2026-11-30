"use client";

import { useSyncExternalStore } from "react";
import { isSpanishInterfaceEnabled, type Locale } from "./locale";
import { LOCALE_ORDER } from "./locale-names";

const BASE_LOCALES = LOCALE_ORDER.filter((locale) => locale !== "es-ES");
const subscribe = () => () => {};

/** Read static-build availability after hydration without changing server-rendered markup. */
export function useAvailableLocales(): readonly Locale[] {
  const enabled = useSyncExternalStore(subscribe, isSpanishInterfaceEnabled, () => false);
  return enabled ? LOCALE_ORDER : BASE_LOCALES;
}
