import { currencySymbol, symbolOf } from "./currency";
import i18n from "./i18n";

export { getCurrency, setCurrency } from "./currency";

function locale(): string {
  return (i18n.language || "ru").toLowerCase().startsWith("ru") ? "ru-KZ" : "en-US";
}

function numberFormat(): Intl.NumberFormat {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 });
}

export function num(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = typeof v === "string" ? Number(v) : v;
  return numberFormat().format(n);
}

export function money(v: number | string | null | undefined, currency = ""): string {
  if (v === null || v === undefined || v === "") return i18n.t("format.priceUnknown");
  const n = typeof v === "string" ? Number(v) : v;
  return `${numberFormat().format(n)} ${currency ? symbolOf(currency) : currencySymbol()}`;
}

export function durationRu(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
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

function localizedMap(map: Record<string, string>): Record<string, string> {
  return new Proxy(map, {
    get(target, prop) {
      if (typeof prop === "string" && prop in target) return i18n.t(target[prop]);
      return (target as any)[prop];
    },
  });
}

export const UNITS: Record<string, string> = localizedMap({
  m: "units.m", cm: "units.cm", pcs: "units.pcs", g: "units.g", kg: "units.kg",
  spool: "units.spool", pack: "units.pack",
});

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
