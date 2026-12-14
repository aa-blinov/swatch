import { Hct, TonalPalette, argbFromHex, hexFromArgb } from "@material/material-color-utilities";

/**
 * MD3 dynamic color: роли темы выводятся из seed-цвета через тональные палитры
 * Material Color Utilities, а не задаются жёстко.
 */
export const DEFAULT_SEED = "#D0708C";

/** Готовые палитры для быстрого выбора в настройках. */
export const SEED_PRESETS: { name: string; hex: string }[] = [
  { name: "Розовая пудра", hex: "#D0708C" },
  { name: "Сирень", hex: "#9B7BC9" },
  { name: "Персик", hex: "#E58E6B" },
  { name: "Небо", hex: "#5E9BD1" },
  { name: "Мята", hex: "#4F9C86" },
  { name: "Шалфей", hex: "#4F6A52" },
];
const STORAGE_KEY = "swatch-theme-seed";

export function getSeedColor(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_SEED;
  } catch {
    return DEFAULT_SEED;
  }
}

export function setSeedColor(hex: string) {
  try { localStorage.setItem(STORAGE_KEY, hex); } catch { /* noop */ }
  window.dispatchEvent(new Event("swatch-seed-change"));
}

const tone = (palette: TonalPalette, value: number) => hexFromArgb(palette.tone(value));

export function applyDynamicColor(seedHex: string, dark: boolean) {
  const hct = Hct.fromInt(argbFromHex(seedHex));
  const primary = TonalPalette.fromHueAndChroma(hct.hue, Math.max(24, hct.chroma));
  const secondary = TonalPalette.fromHueAndChroma(hct.hue, Math.max(8, hct.chroma - 24));
  const tertiary = TonalPalette.fromHueAndChroma(hct.hue + 60, Math.max(16, hct.chroma));
  const neutral = TonalPalette.fromHueAndChroma(hct.hue, 6);
  const error = TonalPalette.fromHueAndChroma(25, 84);
  const light = !dark;
  const vars: Record<string, string> = {
    "--color-primary": tone(primary, light ? 40 : 80),
    "--color-on-primary": tone(primary, light ? 100 : 20),
    "--color-primary-container": tone(primary, light ? 90 : 30),
    "--color-on-primary-container": tone(primary, light ? 10 : 90),
    "--color-secondary": tone(secondary, light ? 40 : 80),
    "--color-tertiary": tone(tertiary, light ? 40 : 80),
    "--color-tertiary-container": tone(tertiary, light ? 90 : 30),
    "--color-on-tertiary-container": tone(tertiary, light ? 10 : 90),
    "--color-surface": tone(neutral, light ? 98 : 6),
    "--color-surface-container": tone(neutral, light ? 94 : 12),
    "--color-on-surface": tone(neutral, light ? 10 : 90),
    "--color-on-surface-variant": tone(secondary, light ? 30 : 80),
    "--color-outline": tone(neutral, light ? 50 : 60),
    "--color-outline-variant": tone(neutral, light ? 80 : 30),
    "--color-error": tone(error, light ? 40 : 80),
    "--color-on-error": tone(error, light ? 100 : 20),
    "--color-error-container": tone(error, light ? 90 : 30),
    "--color-on-error-container": tone(error, light ? 10 : 90),
    "--color-success": hexFromArgb(Hct.from(156, 48, light ? 40 : 80).toInt()),
    // Семантические алиасы компонентов сведены к MD3-ролям.
    "--color-bg": "var(--color-surface)",
    "--color-ink": "var(--color-on-surface)",
    "--color-muted": "var(--color-on-surface-variant)",
    "--color-sage": "var(--color-primary)",
    "--color-powder": "var(--color-tertiary)",
    "--color-line": "var(--color-outline)",
  };
  for (const [key, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(key, value);
  }
}
