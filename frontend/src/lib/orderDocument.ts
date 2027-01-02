import type { AnyRec } from "./api";
import { num } from "./format";

export type DocumentRow = { name: string; qty?: number; price?: number; sum?: number };

const cents = (v: number) => Math.round(v * 100) / 100;

/** Строки документа. Сумма строк всегда равна цене заказа: разницу с ценами изделий показываем отдельно. */
export function documentRows(o: AnyRec, words: { item: string; discount: string; extra: string }): DocumentRow[] {
  const total = o.total_price != null ? Number(o.total_price) : undefined;
  const items: AnyRec[] = o.projects || [];
  const clean = (name: string) => name.replace(" (копия)", "");
  if (items.length > 1 && items.every((p) => p.price != null)) {
    const rows: DocumentRow[] = items.map((p) => {
      // Штуки у изделия не указаны, а в заказе их много: число не выдумываем
      const n = p.quantity ?? (Number(o.quantity || 1) > 1 ? undefined : 1);
      return { name: clean(p.name), qty: n, price: n && cents(Number(p.price) / n), sum: Number(p.price) };
    });
    const diff = total === undefined ? 0 : cents(total - rows.reduce((s, r) => s + r.sum!, 0));
    return diff ? [...rows, { name: diff < 0 ? words.discount : words.extra, sum: diff }] : rows;
  }
  const qty = Number(o.quantity || 1);
  const name = String(o.description || "").trim() || items.map((p) => clean(p.name)).join(", ") || words.item;
  return [{ name, qty, price: total === undefined ? undefined : cents(total / qty), sum: total }];
}

/** «Кухня 180 × 240 см» */
export const windowText = (w: AnyRec, cm: string) =>
  [w.name, (w.width != null || w.height != null) && `${w.width != null ? num(w.width) : "?"} × ${w.height != null ? num(w.height) : "?"} ${cm}`]
    .filter(Boolean)
    .join(" ");
