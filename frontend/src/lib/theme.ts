import { useEffect } from "react";

import type * as DynamicColor from "./dynamic-color";

export type ThemeMode = "light" | "dark" | "system";

let colorModule: typeof DynamicColor | null = null;

/** Тональные палитры подгружаются отдельным чанком, не раздувая основной бандл. */
export async function applyTheme(mode: ThemeMode) {
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  colorModule ??= await import("./dynamic-color");
  colorModule.applyDynamicColor(colorModule.getSeedColor(), dark);
}

export function useTheme(mode: ThemeMode | undefined) {
  useEffect(() => {
    if (!mode) return;
    void applyTheme(mode);
    const seedFn = () => { void applyTheme(mode); };
    window.addEventListener("swatch-seed-change", seedFn);
    const mq = mode === "system" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const themeFn = () => { void applyTheme("system"); };
    mq?.addEventListener("change", themeFn);
    return () => {
      window.removeEventListener("swatch-seed-change", seedFn);
      mq?.removeEventListener("change", themeFn);
    };
  }, [mode]);
}
