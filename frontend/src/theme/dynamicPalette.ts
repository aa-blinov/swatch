import { Hct, TonalPalette, argbFromHex, hexFromArgb } from "@material/material-color-utilities";

export interface Md3Tokens {
  primaryContainer: string;
  onPrimaryContainer: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  outline: string;
  outlineVariant: string;
  onSurface: string;
  onSurfaceVariant: string;
  success: string;
  onSuccess: string;
  successContainer: string;
  onSuccessContainer: string;
  warningContainer: string;
  onWarningContainer: string;
  errorContainer: string;
  onErrorContainer: string;
}

export interface Md3Palette {
  primaryMain: string;
  onPrimary: string;
  primaryLight: string;
  primaryDark: string;
  secondaryMain: string;
  onSecondary: string;
  errorMain: string;
  onError: string;
  canvasBg: string;
  paperBg: string;
  md3: Md3Tokens;
}

const tone = (palette: TonalPalette, value: number) => hexFromArgb(palette.tone(value));

export function computeDynamicPalette(seedHex: string, dark: boolean): Md3Palette {
  const hct = Hct.fromInt(argbFromHex(seedHex));
  const primary = TonalPalette.fromHueAndChroma(hct.hue, Math.max(28, hct.chroma));
  const secondary = TonalPalette.fromHueAndChroma(hct.hue, Math.max(10, Math.min(20, hct.chroma * 0.45)));
  const tertiary = TonalPalette.fromHueAndChroma(hct.hue + 52, Math.max(20, hct.chroma * 0.65));
  const neutral = TonalPalette.fromHueAndChroma(hct.hue, 5);
  const neutralVar = TonalPalette.fromHueAndChroma(hct.hue, 8);
  const error = TonalPalette.fromHueAndChroma(25, 84);
  const success = TonalPalette.fromHueAndChroma(152, 46);
  // Если базовый цвет сам янтарный (рядом с 72°), уводим warning в чистый жёлтый (95°),
  // иначе плашки предупреждений сливаются с primaryContainer.
  const warnDiff = Math.abs(((hct.hue - 72 + 540) % 360) - 180);
  const warning = warnDiff < 24 ? TonalPalette.fromHueAndChroma(95, 72) : TonalPalette.fromHueAndChroma(72, 62);
  const light = !dark;

  return {
    primaryMain: tone(primary, light ? 40 : 80),
    onPrimary: tone(primary, light ? 100 : 20),
    primaryLight: tone(primary, 60),
    primaryDark: tone(primary, 30),
    secondaryMain: tone(secondary, light ? 40 : 80),
    onSecondary: tone(secondary, light ? 100 : 20),
    errorMain: tone(error, light ? 40 : 80),
    onError: tone(error, light ? 100 : 20),
    canvasBg: tone(neutral, light ? 96 : 6),
    paperBg: tone(neutral, light ? 100 : 12),
    md3: {
      primaryContainer: tone(primary, light ? 90 : 30),
      onPrimaryContainer: tone(primary, light ? 12 : 90),
      secondaryContainer: tone(secondary, light ? 90 : 28),
      onSecondaryContainer: tone(secondary, light ? 14 : 90),
      tertiary: tone(tertiary, light ? 40 : 80),
      tertiaryContainer: tone(tertiary, light ? 90 : 28),
      onTertiaryContainer: tone(tertiary, light ? 15 : 90),
      surfaceContainerLowest: tone(neutral, light ? 100 : 4),
      surfaceContainerLow: tone(neutral, light ? 97 : 10),
      surfaceContainer: tone(neutral, light ? 94 : 14),
      surfaceContainerHigh: tone(neutral, light ? 91 : 18),
      surfaceContainerHighest: tone(neutral, light ? 88 : 22),
      outline: tone(neutralVar, light ? 52 : 58),
      outlineVariant: tone(neutralVar, light ? 86 : 26),
      onSurface: tone(neutral, light ? 11 : 92),
      onSurfaceVariant: tone(neutralVar, light ? 32 : 78),
      success: tone(success, light ? 35 : 78),
      onSuccess: tone(success, light ? 100 : 16),
      successContainer: tone(success, light ? 90 : 24),
      onSuccessContainer: tone(success, light ? 14 : 90),
      warningContainer: tone(warning, light ? 90 : 28),
      onWarningContainer: tone(warning, light ? 18 : 90),
      errorContainer: tone(error, light ? 90 : 28),
      onErrorContainer: tone(error, light ? 16 : 92),
    },
  };
}
