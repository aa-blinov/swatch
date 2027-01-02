import type { AnyRec } from "./api";
import { dayInput } from "./format";

export interface PlanRow {
  key: string;
  time: string;
  title: string;
  note: string;
  order: AnyRec;
  visitId?: string;
}

/** Встречи и сроки сдачи по дням от from до to включительно: сначала по времени, сдачи без времени в конце. */
export function planByDay(orders: AnyRec[], from: string, to: string): [string, PlanRow[]][] {
  const days = new Map<string, PlanRow[]>();
  const put = (iso: string, row: PlanRow) => {
    const day = dayInput(0, iso);
    if (day >= from && day <= to) days.set(day, [...(days.get(day) || []), row]);
  };
  for (const order of orders) {
    for (const v of (order.visits || []) as AnyRec[]) {
      if (v.done) continue;
      const at = new Date(v.starts_at);
      const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      put(v.starts_at, { key: v.id, time, title: v.title, note: v.note || "", order, visitId: v.id });
    }
    if (order.deadline && !["issued", "cancelled"].includes(order.status)) {
      put(order.deadline, { key: `due-${order.id}`, time: "", title: String(order.description || "").trim().replace(/\s*\n\s*/g, ", "), note: "", order });
    }
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, rows]) => [day, rows.sort((a, b) => (a.time || "99").localeCompare(b.time || "99"))]);
}

/** Кто ещё записан на это же время (ближе часа) в других заказах. */
export function visitClash(orders: AnyRec[], orderId: string, at: Date): AnyRec | undefined {
  return orders.find(
    (o) =>
      o.id !== orderId &&
      ((o.visits || []) as AnyRec[]).some((v) => !v.done && Math.abs(new Date(v.starts_at).getTime() - at.getTime()) < 3600_000),
  );
}
