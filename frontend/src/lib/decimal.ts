import i18n from "./i18n";

/** Парсинг чисел с поддержкой десятичной запятой и пробелов («1 250,5» → 1250.5). */
export function parseDecimal(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Очищает артефакты IEEE-754 (например, 1.7000000000000002 → "1,7"). */
export function formatEditableDecimal(value: number | string | null | undefined, maxDecimals = 3): string {
  const num = parseDecimal(value);
  if (num === null) return "";
  const factor = 10 ** maxDecimals;
  const rounded = Math.round(num * factor) / factor;
  // В русском дробная часть через запятую, parseDecimal понимает оба вида
  return i18n.language?.startsWith("en") ? String(rounded) : String(rounded).replace(".", ",");
}

export function mmToCm(mm: number | string | null | undefined): string {
  const v = parseDecimal(mm);
  if (v === null || v <= 0) return "";
  return formatEditableDecimal(v / 10, 2);
}

export function cmToMm(cm: string | number | null | undefined): number | null {
  const v = parseDecimal(cm);
  if (v === null || v <= 0) return null;
  return Math.round(v * 10);
}

export function metersToMm(m: string | number | null | undefined): number | null {
  const v = parseDecimal(m);
  if (v === null || v <= 0) return null;
  return Math.round(v * 1000);
}
