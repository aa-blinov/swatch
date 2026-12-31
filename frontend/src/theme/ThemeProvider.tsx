import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider as MuiThemeProvider } from "@mui/material/styles";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { buildMd3Theme, DEFAULT_SEED, getPresetPalette, getSeedColor, setSeedColor, type Md3Palette } from "./md3";

export type ThemeMode = "light" | "dark" | "system";

const MODE_STORAGE_KEY = "swatch-theme-mode";

function readStoredMode(): ThemeMode {
  try {
    const v = localStorage.getItem(MODE_STORAGE_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* noop */
  }
  return "system";
}

interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  seed: string;
  setSeed: (hex: string) => void;
  isDark: boolean;
}

const ThemeCtx = createContext<ThemeContextValue>({
  mode: "system",
  setMode: () => {},
  seed: DEFAULT_SEED,
  setSeed: () => {},
  isDark: false,
});

export function useAppTheme() {
  return useContext(ThemeCtx);
}

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [seed, setSeedState] = useState<string>(getSeedColor);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    const onSeed = () => setSeedState(getSeedColor());
    window.addEventListener("swatch-seed-change", onSeed);
    return () => {
      mq.removeEventListener("change", onChange);
      window.removeEventListener("swatch-seed-change", onSeed);
    };
  }, []);

  const setMode = (next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      /* noop */
    }
  };

  const setSeed = (hex: string) => {
    setSeedState(hex);
    setSeedColor(hex);
  };

  const isDark = mode === "dark" || (mode === "system" && systemDark);
  const [customPalette, setCustomPalette] = useState<{ key: string; palette: Md3Palette } | null>(null);

  useEffect(() => {
    if (getPresetPalette(seed, isDark)) return;
    const key = `${seed.toUpperCase()}:${isDark ? "d" : "l"}`;
    let cancelled = false;
    void import("./dynamicPalette").then((mod) => {
      if (cancelled) return;
      try {
        setCustomPalette({ key, palette: mod.computeDynamicPalette(seed, isDark) });
      } catch {
        /* fallback to default preset */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [seed, isDark]);

  const activeCustom =
    customPalette && customPalette.key === `${seed.toUpperCase()}:${isDark ? "d" : "l"}`
      ? customPalette.palette
      : null;
  const theme = useMemo(() => buildMd3Theme(seed, isDark, activeCustom), [seed, isDark, activeCustom]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute("content", theme.palette.background.default);
    });
  }, [isDark, theme]);

  const value = useMemo(
    () => ({ mode, setMode, seed, setSeed, isDark }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, seed, isDark],
  );

  return (
    <ThemeCtx.Provider value={value}>
      <MuiThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </MuiThemeProvider>
    </ThemeCtx.Provider>
  );
}
