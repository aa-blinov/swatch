import { currencySymbol, symbolOf } from "./currency";
import i18n from "./i18n";

export { getCurrency, setCurrency, currencySymbol, symbolOf } from "./currency";

function locale(): string {
  return (i18n.language || "ru").toLowerCase().startsWith("ru") ? "ru-KZ" : "en-US";
}

function numberFormat(): Intl.NumberFormat {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 });
}

function parseNum(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return NaN;
  return typeof v === "string" ? Number(v.trim().replace(/\s+/g, "").replace(",", ".")) : v;
}

export function num(v: number | string | null | undefined): string {
  const n = parseNum(v);
  if (!Number.isFinite(n)) return "—";
  return numberFormat().format(n);
}

/**
 * Форматирует сумму в явно указанной валюте записи (например, currency заказа "KZT")
 * либо в текущей валюте настроек, если валюта записи не задана.
 */
export function money(v: number | string | null | undefined, currency?: string | null): string {
  const n = parseNum(v);
  if (!Number.isFinite(n)) return i18n.t("format.priceUnknown");
  const sym = currency ? symbolOf(currency) : currencySymbol();
  return `${numberFormat().format(n)}\u00A0${sym}`;
}

export function durationRu(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0 && m === 0) return i18n.t("format.hours", { h });
  if (h > 0) return i18n.t("format.hoursMin", { h, m });
  if (m > 0) return i18n.t("format.minutes", { m });
  return i18n.t("format.seconds", { s });
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = String(Math.floor(s / 3600)).padStart(2, "0");
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return `${h}:${m}:${sec}`;
}

export function dateRu(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
}

/** «5 янв., 15:00» для примерок и встреч */
export function visitWhen(iso: string): string {
  return new Date(iso).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** «понедельник, 5 января» из значения поля даты */
export const dayName = (day: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });

/** Дата из поля ввода в полдень, чтобы часовой пояс не сдвинул день */
export const dayIso = (day: string): string => new Date(`${day}T12:00:00`).toISOString();

/** День плюс n для поля даты, без второго аргумента от сегодня */
export function dayInput(n = 0, from?: string): string {
  const d = from ? new Date(from) : new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localizedMap(map: Record<string, string>): Record<string, string> {
  return new Proxy(map, {
    get(target, prop) {
      if (typeof prop === "string" && prop in target) return i18n.t(target[prop]);
      return (target as Record<string | symbol, unknown>)[prop];
    },
  });
}

export const UNITS: Record<string, string> = localizedMap({
  m: "units.m", cm: "units.cm", pcs: "units.pcs", g: "units.g", kg: "units.kg",
  spool: "units.spool", pack: "units.pack",
});

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.floor(n));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 19) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** Возвращает локализованную единицу с учётом русского склонения для целых катушек/упаковок. */
export function unitFor(qty: number | string | null | undefined, unit: string): string {
  const n = parseNum(qty);
  const isRu = (i18n.language || "ru").toLowerCase().startsWith("ru");
  if (isRu && Number.isFinite(n) && Number.isInteger(n)) {
    if (unit === "spool") return pluralRu(n, "катушка", "катушки", "катушек");
    if (unit === "pack") return pluralRu(n, "упаковка", "упаковки", "упаковок");
  }
  return UNITS[unit] || unit;
}

export function pluralItems(count: number): string {
  const isRu = (i18n.language || "ru").toLowerCase().startsWith("ru");
  if (!isRu) return count === 1 ? "1 item" : `${count} items`;
  return `${count} ${pluralRu(count, "элемент", "элемента", "элементов")}`;
}

export const PROJECT_STATUSES: Record<string, string> = localizedMap({
  idea: "statuses.idea",
  planned: "statuses.planned",
  waiting_materials: "statuses.waiting_materials",
  in_progress: "statuses.in_progress",
  paused: "statuses.paused",
  completed: "statuses.completed",
  archived: "statuses.archived",
  cancelled: "statuses.cancelled",
});

export const ORDER_STATUSES: Record<string, string> = localizedMap({
  new: "orderStatuses.new",
  confirmed: "orderStatuses.confirmed",
  waiting_materials: "orderStatuses.waiting_materials",
  in_work: "orderStatuses.in_work",
  ready: "orderStatuses.ready",
  issued: "orderStatuses.issued",
  cancelled: "orderStatuses.cancelled",
});

export const MATERIAL_TYPES: Record<string, string> = localizedMap({
  fabric: "materialTypes.fabric",
  accessory: "materialTypes.accessory",
  thread: "materialTypes.thread",
  lining: "materialTypes.lining",
  interfacing: "materialTypes.interfacing",
  decorative: "materialTypes.decorative",
  consumable: "materialTypes.consumable",
  other: "materialTypes.other",
});

export const ALLOWED_PROJECT_TRANSITIONS: Record<string, string[]> = {
  idea: ["planned", "waiting_materials", "in_progress", "cancelled", "archived"],
  planned: ["waiting_materials", "in_progress", "cancelled", "archived", "idea"],
  waiting_materials: ["planned", "in_progress", "cancelled", "archived"],
  in_progress: ["paused", "completed", "cancelled", "archived"],
  paused: ["in_progress", "completed", "cancelled", "archived"],
  completed: ["archived", "in_progress"],
  archived: ["idea", "planned", "in_progress"],
  cancelled: ["idea", "archived"],
};
