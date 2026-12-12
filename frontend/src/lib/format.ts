const nf = new Intl.NumberFormat("ru-KZ", { maximumFractionDigits: 2 });

export function num(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = typeof v === "string" ? Number(v) : v;
  return nf.format(n);
}

export function money(v: number | string | null | undefined, currency = "₸"): string {
  if (v === null || v === undefined || v === "") return "цена не указана";
  const n = typeof v === "string" ? Number(v) : v;
  return `${nf.format(n)} ${currency}`;
}

export function durationRu(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} ч ${m} мин`;
  if (m > 0) return `${m} мин`;
  return `${s} сек`;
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
  return new Date(iso).toLocaleDateString("ru-KZ", { day: "numeric", month: "short", year: "numeric" });
}

export const UNITS: Record<string, string> = {
  m: "м", cm: "см", pcs: "шт.", g: "г", kg: "кг", spool: "катушка", pack: "упаковка",
};

export const PROJECT_STATUSES: Record<string, string> = {
  idea: "Идея",
  planned: "Планируется",
  waiting_materials: "Ожидает материалы",
  in_progress: "В работе",
  paused: "Приостановлено",
  completed: "Завершено",
  archived: "Архивировано",
  cancelled: "Отменено",
};

export const MATERIAL_TYPES: Record<string, string> = {
  fabric: "Ткань",
  accessory: "Фурнитура",
  thread: "Нитки",
  lining: "Подкладочная",
  interfacing: "Прокладочная",
  decorative: "Декоративная",
  consumable: "Расходная",
  other: "Прочее",
};
