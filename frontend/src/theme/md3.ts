import { alpha, createTheme, darken, type Theme } from "@mui/material/styles";

import type { Md3Palette, Md3Tokens } from "./dynamicPalette";
import { PRESET_PALETTES } from "./presetPalettes";

export type { Md3Palette, Md3Tokens };

export const DEFAULT_SEED = "#B87D36";

export const SEED_PRESETS: { name: string; hex: string }[] = [
  { name: "Бенгал", hex: "#B87D36" },
  { name: "Розовая пудра", hex: "#B83B66" },
  { name: "Сирень", hex: "#8E4FA3" },
  { name: "Терракота", hex: "#B85C3A" },
  { name: "Небо", hex: "#2B7FA8" },
  { name: "Мята", hex: "#2E857B" },
  { name: "Шалфей", hex: "#4F6A52" },
];

const SEED_STORAGE_KEY = "swatch-theme-seed";

export function getSeedColor(): string {
  try {
    return localStorage.getItem(SEED_STORAGE_KEY) || DEFAULT_SEED;
  } catch {
    return DEFAULT_SEED;
  }
}

export function setSeedColor(hex: string) {
  try {
    localStorage.setItem(SEED_STORAGE_KEY, hex);
  } catch {
    /* noop */
  }
  window.dispatchEvent(new Event("swatch-seed-change"));
}

declare module "@mui/material/styles" {
  interface Theme {
    md3: Md3Tokens;
  }
  interface ThemeOptions {
    md3?: Md3Tokens;
  }
}

export function getPresetPalette(seedHex: string, dark: boolean): Md3Palette | null {
  const entry = PRESET_PALETTES[seedHex.trim().toUpperCase()];
  if (!entry) return null;
  return dark ? entry.dark : entry.light;
}

export function buildMd3Theme(seedHex: string, dark: boolean, customPalette?: Md3Palette | null): Theme {
  const palette =
    getPresetPalette(seedHex, dark) ||
    customPalette ||
    (dark ? PRESET_PALETTES[DEFAULT_SEED].dark : PRESET_PALETTES[DEFAULT_SEED].light);
  const { primaryMain, onPrimary, primaryLight, primaryDark, secondaryMain, onSecondary, errorMain, onError, canvasBg, paperBg, md3 } = palette;
  const light = !dark;

  return createTheme({
    md3,
    palette: {
      mode: dark ? "dark" : "light",
      // dark это цвет кнопки под курсором, в тёмной теме он обязан остаться светлым
      primary: { main: primaryMain, contrastText: onPrimary, light: primaryLight, dark: light ? primaryDark : darken(primaryMain, 0.12) },
      secondary: { main: secondaryMain, contrastText: onSecondary },
      error: { main: errorMain, contrastText: onError, dark: darken(errorMain, 0.12) },
      success: { main: md3.success, contrastText: md3.onSuccess },
      // Свой синий MUI не из нашей палитры
      info: { main: primaryMain, contrastText: onPrimary },
      warning: { main: md3.onWarningContainer, contrastText: md3.warningContainer },
      // Значки, наведение и недоступные кнопки тоже из палитры, у MUI там чистый чёрный и белый
      action: {
        active: md3.onSurfaceVariant,
        hover: alpha(md3.onSurface, 0.06),
        selected: alpha(md3.onSurface, 0.1),
        focus: alpha(md3.onSurface, 0.1),
        disabled: alpha(md3.onSurface, 0.38),
        disabledBackground: alpha(md3.onSurface, 0.12),
      },
      background: { default: canvasBg, paper: paperBg },
      text: { primary: md3.onSurface, secondary: md3.onSurfaceVariant },
      divider: md3.outlineVariant,
    },
    // Одна шкала скруглений, как в MD3, её сторожит theme/radius.test.ts:
    // 4 столбики графика, 8 чипы и миниатюры до 56px, 12 поля, строки и фото внутри карточек,
    // 16 карточки и блоки с кнопками внутри, 28 окна и шторки, 999 кнопки и переключатели
    shape: { borderRadius: 12 },
    // Одна шкала текста, её и отступы сторожит theme/scale.test.ts:
    // 11 метки на фото, 12 подписи и мелкие чипы, 14 обычный текст, кнопки и вкладки,
    // 16 поля и имена в списках, 18 заголовки карточек и окон, 20 имя в шапке на телефоне, 22 крупные числа, 28 экран
    typography: {
      fontFamily: '"Roboto", "Noto Currency", system-ui, -apple-system, sans-serif',
      h1: { fontSize: "1.75rem", fontWeight: 600, lineHeight: 1.2, letterSpacing: "-0.015em" },
      h2: { fontSize: "1.375rem", fontWeight: 600, lineHeight: 1.25, letterSpacing: "-0.01em" },
      h3: { fontSize: "1.125rem", fontWeight: 600, lineHeight: 1.3 },
      h4: { fontSize: "1rem", fontWeight: 600, lineHeight: 1.35 },
      // Заголовок окна, тот же размер, что у шторок
      h6: { fontSize: "1.125rem", fontWeight: 600, lineHeight: 1.3 },
      button: { textTransform: "none", fontWeight: 500, letterSpacing: 0 },
    },
    components: {
      MuiAlert: {
        styleOverrides: {
          // По умолчанию MUI прижимает значок и крестик к верху, и они не на одной линии с текстом
          root: { alignItems: "center", borderRadius: 12 },
          icon: { fontSize: 20, color: "inherit !important", opacity: 1 },
          standardInfo: { backgroundColor: md3.surfaceContainer, color: md3.onSurface },
          standardSuccess: { backgroundColor: md3.successContainer, color: md3.onSuccessContainer },
          standardWarning: { backgroundColor: md3.warningContainer, color: md3.onWarningContainer },
          standardError: { backgroundColor: md3.errorContainer, color: md3.onErrorContainer },
          action: { alignItems: "center", paddingTop: 0 },
        },
      },
      MuiBadge: {
        styleOverrides: {
          badge: {
            borderRadius: 999,
            boxShadow: `0 0 0 2px ${paperBg}`,
            fontWeight: 600,
          },
        },
      },
      MuiCssBaseline: {
        styleOverrides: {
          html: {
            colorScheme: dark ? "dark" : "light",
            "@media (max-width: 899.95px)": {
              scrollPaddingBottom: "112px",
            },
          },
          body: {
            backgroundColor: canvasBg,
            color: md3.onSurface,
            overscrollBehaviorY: "none",
            WebkitTapHighlightColor: "transparent",
          },
          "input, textarea, select": { fontSize: "16px" },
        },
      },
      MuiPaper: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: { backgroundImage: "none" },
        },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: {
            borderRadius: 16,
            // Карточка, которая открывается целиком, поджимается под пальцем. Кнопки внутри неё не в счёт
            transition: "transform var(--sw-fast) var(--sw-ease)",
            '&:has(> .MuiCardActionArea-root:active, .opens-card:active):not(:has(button:active:not(.MuiCardActionArea-root), .MuiChip-root:active))': {
              transform: "scale(0.985)",
            },
            backgroundColor: paperBg,
            ...(light
              ? { border: "none", boxShadow: `0 1px 3px ${alpha(md3.onSurface, 0.05)}` }
              : { border: `1px solid ${alpha(md3.outlineVariant, 0.55)}` }),
          },
        },
      },
      // Поля карточек: раздел 16/20. Плотные карточки списков задают 12/16, плитки 12
      MuiCardContent: {
        styleOverrides: {
          root: {
            // Переменная из base.css: @media прямо здесь перебивал бы отступы, заданные через sx
            padding: "var(--sw-card-pad)",
            "&:last-child": { paddingBottom: "var(--sw-card-pad)" },
          },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: 999,
            minHeight: 44,
            paddingLeft: 20,
            paddingRight: 20,
            fontWeight: 500,
            "&.Mui-disabled": {
              color: alpha(md3.onSurface, light ? 0.38 : 0.42),
              borderColor: light ? "transparent" : md3.outlineVariant,
            },
          },
          sizeSmall: {
            minHeight: 36,
            paddingLeft: 16,
            paddingRight: 16,
            fontSize: "0.875rem",
          },
          sizeLarge: { fontSize: "1rem" },
          // Значок в маленькой кнопке 18, в остальных 20
          startIcon: ({ ownerState }) => ({ "& > *:nth-of-type(1)": { fontSize: ownerState.size === "small" ? 18 : 20 } }),
          outlined: light
            ? {
                borderColor: "transparent",
                backgroundColor: md3.surfaceContainer,
                color: md3.onSurface,
                "&:hover": {
                  borderColor: "transparent",
                  backgroundColor: md3.surfaceContainerHigh,
                },
                "&.Mui-disabled": {
                  borderColor: "transparent",
                  backgroundColor: md3.surfaceContainer,
                  color: alpha(md3.onSurface, 0.42),
                },
              }
            : {
                borderColor: md3.outlineVariant,
                "&:hover": {
                  borderColor: md3.outline,
                  backgroundColor: md3.surfaceContainerLow,
                },
              },
          outlinedError: light
            ? {
                borderColor: "transparent",
                backgroundColor: alpha(errorMain, 0.08),
                color: errorMain,
                "&:hover": {
                  borderColor: "transparent",
                  backgroundColor: alpha(errorMain, 0.14),
                },
              }
            : {
                borderColor: alpha(errorMain, 0.48),
                color: errorMain,
                "&:hover": {
                  borderColor: errorMain,
                  backgroundColor: alpha(errorMain, 0.12),
                },
              },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            minWidth: 44,
            minHeight: 44,
          },
          sizeSmall: {
            minWidth: 36,
            minHeight: 36,
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            fontWeight: 500,
            fontSize: "var(--sw-chip-font)", // на телефоне мельче, как и вкладки
            height: 36,
            "& .MuiChip-icon": { fontSize: 16, color: "inherit" },
            "& .MuiChip-deleteIcon, & .MuiChip-deleteIcon:hover": { fontSize: 16, color: "inherit" },
            // Рисуем чип маленьким, а нажать на него можно по высоте пальца
            "&.MuiChip-clickable::after": {
              content: '""',
              position: "absolute",
              left: 0,
              right: 0,
              top: "50%",
              height: 44,
              transform: "translateY(-50%)",
            },
          },
          filled: ({ ownerState }) =>
            ownerState.color === "default"
              ? {
                  backgroundColor: md3.surfaceContainer,
                  color: md3.onSurface,
                  ...(ownerState.clickable
                    ? {
                        "&:hover": {
                          filter: light ? "brightness(0.96)" : "brightness(1.12)",
                        },
                      }
                    : {}),
                }
              : {},
          outlined: light
            ? {
                borderColor: "transparent",
                backgroundColor: paperBg,
                "&:hover": {
                  backgroundColor: md3.surfaceContainer,
                },
              }
            : {
                borderColor: md3.outlineVariant,
                backgroundColor: paperBg,
              },
          colorPrimary: {
            backgroundColor: md3.primaryContainer,
            color: md3.onPrimaryContainer,
            borderColor: "transparent",
            "&:hover": {
              backgroundColor: md3.primaryContainer,
            },
            "& .MuiChip-icon": { color: md3.onPrimaryContainer },
          },
          sizeSmall: {
            height: 26,
            fontSize: "0.75rem",
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            backgroundColor: paperBg,
            "& .MuiOutlinedInput-notchedOutline": {
              borderColor: light ? alpha(md3.outline, 0.32) : md3.outlineVariant,
            },
            "&:hover .MuiOutlinedInput-notchedOutline": {
              borderColor: md3.outline,
            },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 28,
            backgroundColor: paperBg,
            "&:focus, &:focus-visible": { outline: "none" }, // Safari обводит окно синим, фокус на нём служебный
          },
        },
      },
      MuiSwitch: {
        styleOverrides: {
          track: { borderRadius: 999, backgroundColor: md3.outline },
          switchBase: { color: light ? paperBg : md3.onSurface },
        },
      },
      MuiTooltip: { styleOverrides: { tooltip: { borderRadius: 8 } } },
      MuiLinearProgress: { styleOverrides: { root: { borderRadius: 999, backgroundColor: md3.surfaceContainerHigh }, bar: { borderRadius: 999 } } },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: paperBg,
          },
        },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0, color: "default" },
        styleOverrides: {
          root: {
            backgroundColor: canvasBg,
            color: md3.onSurface,
            borderBottom: `1px solid ${light ? alpha(md3.onSurface, 0.07) : md3.outlineVariant}`,
          },
        },
      },
      MuiFab: {
        defaultProps: { color: "primary" },
        styleOverrides: {
          root: {
            borderRadius: 999,
            boxShadow: dark
              ? "0 4px 12px rgba(0,0,0,0.45)"
              : "0 4px 14px rgba(0,0,0,0.16)",
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: {
            minHeight: 44,
            borderBottom: `1px solid ${md3.outlineVariant}`,
          },
          indicator: {
            height: 3,
            borderRadius: "3px 3px 0 0",
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: "none",
            fontWeight: 500,
            minHeight: 44,
            minWidth: 0,
            fontSize: "0.875rem",
          },
          // На телефоне ширина вкладки по тексту, иначе длинные подписи обрезаются
          fullWidth: { "@media (max-width:599.95px)": { flexBasis: "auto" } },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: {
          root: {
            borderRadius: 999,
            backgroundColor: md3.surfaceContainer,
            padding: 3,
            gap: 2,
          },
          grouped: {
            border: "0 !important",
            borderRadius: "999px !important",
            margin: "0 !important",
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            textTransform: "none",
            fontWeight: 500,
            fontSize: "0.875rem",
            minHeight: 40,
            paddingLeft: 16,
            paddingRight: 16,
            color: md3.onSurfaceVariant,
            "&.Mui-selected": {
              backgroundColor: paperBg,
              color: md3.onSurface,
              boxShadow: dark ? "0 1px 4px rgba(0,0,0,0.4)" : "0 1px 3px rgba(0,0,0,0.1)",
              "&:hover": {
                backgroundColor: paperBg,
              },
            },
          },
        },
      },
      MuiAccordion: {
        defaultProps: { elevation: 0, disableGutters: true },
        styleOverrides: {
          root: {
            borderRadius: "16px !important",
            backgroundColor: paperBg,
            ...(light
              ? { border: "none", boxShadow: `0 1px 3px ${alpha(md3.onSurface, 0.05)}` }
              : { border: `1px solid ${alpha(md3.outlineVariant, 0.55)}` }),
            "&::before": { display: "none" },
          },
        },
      },
      MuiBottomNavigation: {
        styleOverrides: {
          root: {
            height: 76,
            backgroundColor: paperBg,
            borderTop: `1px solid ${light ? alpha(md3.onSurface, 0.07) : md3.outlineVariant}`,
          },
        },
      },
      MuiBottomNavigationAction: {
        styleOverrides: {
          root: {
            minWidth: 0,
            padding: "12px 0 8px",
            justifyContent: "flex-start",
            color: md3.onSurfaceVariant,
            "&.Mui-selected": {
              color: md3.onSurface,
            },
            // MD3: овал под значком раскрывается от центра, волна нажатия не выходит за него
            "& .nav-pill": {
              position: "relative",
              width: 64,
              height: 32,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              "&::before": {
                content: '""',
                position: "absolute",
                inset: 0,
                borderRadius: 16,
                backgroundColor: md3.primaryContainer,
                transform: "scaleX(0.4)",
                opacity: 0,
                transition: "transform var(--sw-move) var(--sw-ease), opacity 100ms linear",
              },
            },
            "&.Mui-selected .nav-pill": {
              color: md3.onPrimaryContainer,
              "&::before": { transform: "none", opacity: 1 },
            },
            "& .MuiTouchRipple-root": {
              inset: "12px auto auto 50%",
              width: 64,
              height: 32,
              marginLeft: -32,
              borderRadius: 16,
              color: md3.onPrimaryContainer,
              opacity: 0.45, // волна MUI плотностью 30% становится 13%, как в MD3
            },
          },
          label: {
            fontSize: "0.75rem",
            "@media (max-width:359.95px)": { fontSize: "0.6875rem" },
            marginTop: 4,
            fontWeight: 500,
            "&.Mui-selected": {
              fontSize: "0.75rem",
              fontWeight: 600,
            },
          },
        },
      },
    },
  });
}
