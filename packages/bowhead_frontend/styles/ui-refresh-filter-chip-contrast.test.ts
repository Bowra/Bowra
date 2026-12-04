// @vitest-environment node
/**
 * Shared filter chip: selected text contrast.
 *
 * The selected chip (.ui-filter-chip pressed or checked, .kb-filterchip.active, agent marketplace capability radios) paints its label on
 * --c-accent-soft. Pure --c-accent there measured 4.47:1 in the default warm palette and about 4.0:1 on the served
 * product palette with a deeper soft fill, below body-text AA. The label now uses --c-accent-text (accent mixed toward
 * --c-ink); this test resolves the real token values of every globals.css palette in light and dark, plus a served
 * brand palette, and requires >= 4.5:1 for the selected chip and for the selected chip under hover (--c-fill-3).
 * The count after an unselected chip's label is --c-ink-2 on --c-fill-2 (and --c-fill-3 on hover): --c-ink-3 there measured
 * 3.99:1 on the dark surface, so the count uses --c-ink-2, checked here at >= 4.5:1 over both the surface and the page.
 * Generated presets and legacy registry palettes are covered by bowhead_core/tests/test_theme_filter_chip_contrast.py.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { E2E_PERSONAL_APPEARANCE } from "../e2e/_app-mocks";

const ROOT = resolve(__dirname, "..");
const BODY_TEXT_MIN = 4.5;

type Rgb = [number, number, number];
type Palette = Record<"accent" | "accentSoft" | "ink" | "surface" | "background", string>;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ");
}

function blocks(css: string): Array<{ selector: string; body: string }> {
  return Array.from(stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g), (m) => ({ selector: m[1].split(";").pop()!.trim(), body: m[2] }));
}

function decl(body: string, name: string): string | undefined {
  return body.match(new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+);`))?.[1].trim();
}

function hex(value: string): Rgb {
  const v = value.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as Rgb;
}

/** color-mix(in srgb, a p, b) on gamma-encoded channels, as browsers do. */
function mix(a: Rgb, b: Rgb, p: number): Rgb {
  return a.map((channel, i) => channel * p + b[i] * (1 - p)) as Rgb;
}

function luminance(c: Rgb): number {
  const f = (x: number) => {
    const s = x / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const globalsCss = readFileSync(join(ROOT, "app/globals.css"), "utf-8");
const refreshCss = readFileSync(join(ROOT, "styles/ui-refresh.css"), "utf-8");

function pick(body: string): Partial<Palette> {
  const out: Partial<Palette> = {};
  for (const [key, name] of [["accent", "--c-accent"], ["accentSoft", "--c-accent-soft"], ["ink", "--c-ink"], ["surface", "--c-surface"], ["background", "--c-bg"]] as const) {
    const value = decl(body, name);
    if (value?.startsWith("#")) out[key] = value;
  }
  return out;
}

function globalsPalettes(): Array<{ name: string; mode: "light" | "dark"; palette: Palette }> {
  const all = blocks(globalsCss);
  const base = { light: {} as Partial<Palette>, dark: {} as Partial<Palette> };
  for (const block of all) {
    if (block.selector === ":root") Object.assign(base.light, pick(block.body));
    if (block.selector === '[data-theme="dark"]') Object.assign(base.dark, pick(block.body));
  }
  const out: Array<{ name: string; mode: "light" | "dark"; palette: Palette }> = [
    { name: "default", mode: "light", palette: base.light as Palette },
    { name: "default", mode: "dark", palette: base.dark as Palette },
  ];
  for (const block of all) {
    const profile = block.selector.match(/^:root(?:\[data-theme="dark"\])?\[data-color-profile="([a-z]+)"\]/)?.[1];
    if (!profile) continue;
    const mode = block.selector.startsWith(':root[data-theme="dark"]') ? "dark" : "light";
    out.push({ name: profile, mode, palette: { ...base[mode], ...pick(block.body) } as Palette });
  }
  return out;
}

function servedPalettes(): Array<{ name: string; mode: "light" | "dark"; palette: Palette }> {
  const scheme = E2E_PERSONAL_APPEARANCE.effective.colorScheme;
  return (["light", "dark"] as const).map((mode) => {
    const { accent, accentSoft, ink, surface, background } = scheme[mode];
    return { name: "served-product", mode, palette: { accent, accentSoft, ink, surface, background } };
  });
}

/** --c-accent-text weight from its definition, so the test follows the token rather than a copied constant. */
function accentTextWeight(): number {
  const match = refreshCss.match(/--c-accent-text:\s*color-mix\(in srgb, var\(--c-accent\) (\d+)%, var\(--c-ink\)\);/);
  expect(match).not.toBeNull();
  return Number(match![1]) / 100;
}

/** Selected chip rules: the KB filter dropdown and the shared FilterChip (pressed toggle or checked radio). */
const SELECTED_SELECTORS = [
  ":root:root .kb-filterchip.active",
  ':root:root .ui-filter-chip:is([aria-pressed="true"], [aria-checked="true"])',
];

function ruleBody(selector: string): string {
  return blocks(refreshCss).find((block) => block.selector === selector)?.body ?? "";
}

/** Share of --c-accent-soft in the selected-hover fill (`color-mix(in srgb, var(--c-accent-soft) N%, var(--c-surface))`), the same for both chips. */
function selectedHoverWeight(): number {
  const weights = [
    ruleBody(":root:root .kb-filterchip.active:hover:not(:disabled)"),
    ruleBody(':root:root .ui-filter-chip:is([aria-pressed="true"], [aria-checked="true"]):hover:not([aria-disabled="true"])'),
  ].map((body) => decl(body, "background")?.match(/^color-mix\(in srgb, var\(--c-accent-soft\) (\d+)%, var\(--c-surface\)\)$/)?.[1]);
  expect(weights[0], "selected chips keep an accent fill on hover").toBeDefined();
  expect(weights[1], "the shared chip eases its selected hover the same way").toBe(weights[0]);
  return Number(weights[0]) / 100;
}

/** `--c-fill-N: color-mix(in srgb, var(--c-ink) P%, transparent)` per mode, from globals.css. */
function fillWeights(): Record<"light" | "dark", { fill2: number; fill3: number }> {
  const out = { light: { fill2: 0, fill3: 0 }, dark: { fill2: 0, fill3: 0 } };
  for (const block of blocks(globalsCss)) {
    const mode = block.selector === ":root" ? "light" : block.selector === '[data-theme="dark"]' ? "dark" : null;
    if (!mode) continue;
    for (const [key, name] of [["fill2", "--c-fill-2"], ["fill3", "--c-fill-3"]] as const) {
      const weight = decl(block.body, name)?.match(/^color-mix\(in srgb, var\(--c-ink\) (\d+)%, transparent\)$/)?.[1];
      if (weight) out[mode][key] = Number(weight) / 100;
    }
  }
  return out;
}

/** --c-ink-2 / --c-ink-3 per mode: globals.css defines them on :root and dark only; the served scheme has its own. */
function mutedInks(): Record<"light" | "dark", { ink2: Rgb; ink3: Rgb }> {
  const out = {} as Record<"light" | "dark", { ink2: Rgb; ink3: Rgb }>;
  for (const block of blocks(globalsCss)) {
    const mode = block.selector === ":root" ? "light" : block.selector === '[data-theme="dark"]' ? "dark" : null;
    if (!mode) continue;
    const ink2 = decl(block.body, "--c-ink-2");
    const ink3 = decl(block.body, "--c-ink-3");
    if (ink2?.startsWith("#") && ink3?.startsWith("#")) out[mode] = { ink2: hex(ink2), ink3: hex(ink3) };
  }
  return out;
}

describe("shared filter chip selected contrast", () => {
  const palettes = [...globalsPalettes(), ...servedPalettes()];

  it("reads every globals palette (default + four profiles, light and dark) and the served palette", () => {
    expect(palettes.map((p) => `${p.name}:${p.mode}`).sort()).toEqual(
      ["default", "forest", "graphite", "ocean", "plum", "served-product"].flatMap((n) => [`${n}:dark`, `${n}:light`]),
    );
    for (const { palette } of palettes) expect(Object.keys(palette).sort()).toEqual(["accent", "accentSoft", "background", "ink", "surface"]);
  });

  it.each(SELECTED_SELECTORS)("%s paints the selected label with --c-accent-text on --c-accent-soft", (selector) => {
    const body = ruleBody(selector);
    expect(decl(body, "background")).toBe("var(--c-accent-soft)");
    expect(decl(body, "color")).toBe("var(--c-accent-text)");
  });

  it.each(palettes.map((p) => [`${p.name} ${p.mode}`, p] as const))("%s: selected and selected-hover text reach 4.5:1", (_label, { palette }) => {
    const text = mix(hex(palette.accent), hex(palette.ink), accentTextWeight());
    const selected = contrast(text, hex(palette.accentSoft));
    // Hovering a selected chip keeps the accent fill, eased toward the surface (selected-hover rule).
    const hover = contrast(text, mix(hex(palette.accentSoft), hex(palette.surface), selectedHoverWeight()));
    expect(selected).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
    expect(hover).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
  });

  it("draws an unselected count in --c-ink-2 and lets a selected count follow the label", () => {
    expect(decl(ruleBody(":root:root .ui-filter-chip__count"), "color")).toBe("var(--c-ink-2)");
    expect(decl(ruleBody(':root:root .ui-filter-chip:is([aria-pressed="true"], [aria-checked="true"]) .ui-filter-chip__count'), "color")).toBe("inherit");
  });

  it.each(palettes.map((p) => [`${p.name} ${p.mode}`, p] as const))("%s: the count reaches 4.5:1 on the chip fill, resting and hovered", (_label, { name, mode, palette }) => {
    const weights = fillWeights()[mode];
    const served = E2E_PERSONAL_APPEARANCE.effective.colorScheme[mode];
    const ink2 = name === "served-product" ? hex(served.ink2) : mutedInks()[mode].ink2;
    for (const under of [palette.surface, palette.background]) {
      for (const weight of [weights.fill2, weights.fill3]) {
        expect(weight).toBeGreaterThan(0);
        expect(contrast(ink2, mix(hex(palette.ink), hex(under), weight))).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
      }
    }
  });

  it("would fail with --c-ink-3 for the count on the dark surface (negative control)", () => {
    const dark = palettes.find((p) => p.name === "default" && p.mode === "dark")!.palette;
    const fill = mix(hex(dark.ink), hex(dark.surface), fillWeights().dark.fill2);
    expect(contrast(mutedInks().dark.ink3, fill)).toBeLessThan(BODY_TEXT_MIN);
  });

  it("would fail with pure --c-accent on the served palette (negative control)", () => {
    const light = servedPalettes().find((p) => p.mode === "light")!.palette;
    expect(contrast(hex(light.accent), hex(light.accentSoft))).toBeLessThan(BODY_TEXT_MIN);
  });
});
