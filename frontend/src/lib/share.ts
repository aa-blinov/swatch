import { apiUrl, downloadBlob, openExternal } from "../platform";
import type { AnyRec } from "./api";
import { ORDER_STATUSES, UNITS, dateRu, money, num, visitWhen } from "./format";
import { toast } from "./hooks";
import i18n from "./i18n";
import { windowText } from "./orderDocument";

export function normalizePhoneDigits(raw: string): string | null {
  const value = (raw || "").trim();
  if (!value || value.startsWith("@") || /t\.me\//i.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  // Convert 11-digit RU/KZ number starting with 8 -> 7
  if (digits.length === 11 && digits.startsWith("8")) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}

export function buildWhatsAppUrl(contact: string, message?: string): string | null {
  const digits = normalizePhoneDigits(contact);
  if (!digits) return null;
  const base = `https://wa.me/${digits}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function buildTelegramUrl(contact: string): string | null {
  const value = (contact || "").trim();
  if (!value) return null;
  if (/^@[a-zA-Z0-9_]{3,}$/.test(value)) {
    return `https://t.me/${value.slice(1)}`;
  }
  if (/^https?:\/\/(?:t\.me|telegram\.me)\/[a-zA-Z0-9_]+/i.test(value)) {
    return value;
  }
  if (/^t\.me\/[a-zA-Z0-9_]+/i.test(value)) {
    return `https://${value}`;
  }
  return null;
}

export function buildOrderClientMessage(order: AnyRec, currency = "KZT"): string {
  const firstName = String(order.client_name || "").trim().split(/\s+/)[0] || "";
  const greet = firstName ? `Здравствуйте, ${firstName}!` : "Здравствуйте!";
  const what = String(order.description || order.project_name || "").replace(" (копия)", "").trim();
  // Бирка в мастерской по номеру: клиент назовёт его у стойки
  const which = `${order.number != null ? ` №${order.number}` : ""}${what ? ` «${what}»` : ""}`;
  const cancelled = order.status === "cancelled";
  const bal = order.total_price != null && !cancelled ? Number(order.balance_due ?? 0) : 0;
  const balText = bal > 0 ? ` Остаток к оплате: ${money(bal, currency)}.` : "";

  if (order.status === "ready") {
    return `${greet} Ваш заказ${which} готов ✨${balText} Подскажите, когда удобно забрать?`;
  }
  if (cancelled) return `${greet} Заказ${which} отменён.`;
  if (order.status === "issued") {
    return `${greet} Спасибо за заказ${which}!${balText} С радостью сошью для вас снова.`;
  }
  // «16 янв. 2027 г.» уже с точкой
  const deadlinePart = order.deadline ? ` Срок: ${dateRu(order.deadline).replace(/\.$/, "")}.` : "";
  const visit = ((order.visits || []) as AnyRec[]).find((v) => !v.done && new Date(v.starts_at).getTime() > Date.now());
  const visitPart = visit ? ` ${visit.title}: ${visitWhen(visit.starts_at)}.` : "";
  return `${greet} Пишу по заказу${which}.${visitPart}${deadlinePart}${balText}`;
}

export function buildOrderShareText(order: AnyRec, currency = "KZT"): string {
  const lines: string[] = [];
  lines.push(`Заказ${order.number != null ? ` №${order.number}` : ""}: ${order.client_name}`);
  if (order.description) lines.push(String(order.description));
  if (Number(order.quantity) > 1) lines.push(`Количество: ${order.quantity} шт.`);
  if (order.address) lines.push(`Адрес: ${order.address}`);
  if (order.windows?.length) lines.push(`Окна: ${(order.windows as AnyRec[]).map((w) => windowText(w, "см")).join(", ")}`);
  const projs: AnyRec[] = order.projects || [];
  if (projs.length > 0) {
    lines.push(`Изделия: ${projs.map((p) => p.name).join(", ")}`);
  }
  lines.push(`Статус: ${ORDER_STATUSES[order.status] || order.status}`);
  if (order.deadline) lines.push(`Срок: ${dateRu(order.deadline)}`);
  if (order.total_price != null) {
    lines.push(`Стоимость: ${money(order.total_price, currency)}`);
    lines.push(`Оплачено: ${money(order.prepayment || 0, currency)}`);
    const bal = Number(order.balance_due ?? 0);
    if (order.status !== "cancelled") lines.push(bal > 0 ? `Остаток к оплате: ${money(bal, currency)}` : "Оплачено полностью");
  }
  return lines.join("\n");
}

export function buildShoppingShareText(deficits: AnyRec[], manualItems: AnyRec[]): string {
  const lines: string[] = [i18n.t("Список покупок")];
  if (deficits.length > 0) {
    lines.push("");
    lines.push(`${i18n.t("Не хватает для изделий")}:`);
    for (const d of deficits) {
      const unit = UNITS[d.unit] || d.unit || "";
      const projNames = ((d.project_links || []) as AnyRec[]).map((p) => p.name).filter(Boolean);
      const projSuffix = projNames.length ? ` (${projNames.join(", ")})` : "";
      lines.push(`☐ ${d.name} — ${num(d.qty)} ${unit}${projSuffix}`);
    }
  }
  const activeManual = manualItems.filter((i) => i.status !== "purchased");
  if (activeManual.length > 0) {
    lines.push("");
    lines.push(`${i18n.t("Свой список")}:`);
    for (const m of activeManual) {
      const unit = m.unit ? UNITS[m.unit] || m.unit : "";
      const qtyPart = m.qty != null ? ` — ${num(m.qty)} ${unit}`.trimEnd() : "";
      lines.push(`☐ ${m.name}${qtyPart}`);
    }
  }
  return lines.join("\n");
}

function icsEscape(text: string): string {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function formatIcsDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

export function buildOrderIcs(order: AnyRec, currency = "KZT"): string | null {
  const dt = order.deadline ? new Date(String(order.deadline)) : null;
  if (dt && Number.isNaN(dt.getTime())) return null;
  const visits = ((order.visits || []) as AnyRec[]).filter((v) => !v.done);
  if (!dt && visits.length === 0) return null;
  const next = dt && new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1);
  const now = new Date();
  const stamp = `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const descLines = [buildOrderShareText(order, currency)];
  if (order.contact) descLines.push(`Контакт: ${order.contact}`);
  const summary = `Сдача заказа: ${order.client_name}${order.description ? ` — ${order.description}` : ""}`.slice(0, 120);
  const utc = (ms: number) => `${new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const visitEvents = visits.flatMap((v) => {
    const at = new Date(v.starts_at).getTime();
    return [
      "BEGIN:VEVENT",
      `UID:visit-${v.id}@lapka.blinov.monster`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${utc(at)}`,
      `DTEND:${utc(at + 3_600_000)}`,
      `SUMMARY:${icsEscape(`${v.title}: ${order.client_name}`)}`,
      `DESCRIPTION:${icsEscape([v.note, order.contact].filter(Boolean).join("\n"))}`,
      "BEGIN:VALARM",
      "TRIGGER:-PT2H",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsEscape(`${v.title}: ${order.client_name}`)}`,
      "END:VALARM",
      "END:VEVENT",
    ];
  });
  const deadlineEvent = dt && next ? [
    "BEGIN:VEVENT",
    // Старый домен намеренно: с другим UID уже добавленные в календарь заказы задвоятся
    `UID:order-${order.id}@studio.blinov.monster`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${formatIcsDate(dt)}`,
    `DTEND;VALUE=DATE:${formatIcsDate(next)}`,
    `SUMMARY:${icsEscape(summary)}`,
    `DESCRIPTION:${icsEscape(descLines.join("\n"))}`,
    "BEGIN:VALARM",
    "TRIGGER:-P1D",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsEscape(`Завтра: ${summary}`)}`,
    "END:VALARM",
    "END:VEVENT",
  ] : [];
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Lapka//RU",
    "CALSCALE:GREGORIAN",
    ...deadlineEvent,
    ...visitEvents,
    "END:VCALENDAR",
  ].join("\r\n");
}

export function downloadOrderIcs(order: AnyRec, currency = "KZT"): boolean {
  const ics = buildOrderIcs(order, currency);
  if (!ics) return false;
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const slug = String(order.client_name || "order").toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "-").slice(0, 32) || "order";
  downloadBlob(blob, `zakaz-${slug}.ics`);
  toast(i18n.t("Событие добавлено в файл календаря"));
  return true;
}

export async function shareOrCopy(title: string, text: string, copiedMsg: string): Promise<void> {
  const isTouch =
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: coarse)").matches;

  if (isTouch) {
    try {
      await navigator.share({ title, text });
      return;
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast(copiedMsg);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast(copiedMsg);
    } catch {
      toast(i18n.t("Не удалось скопировать"), "error");
    } finally {
      ta.remove();
    }
  }
}

export async function shareOrDownloadBackup(
  path: string,
  filename: string,
  preferShare: boolean,
): Promise<"shared" | "downloaded" | "failed"> {
  const res = await fetch(apiUrl(path), { credentials: "same-origin" });
  if (!res.ok) {
    toast(i18n.t("Не удалось скачать файл"), "error");
    return "failed";
  }
  const blob = await res.blob();
  if (preferShare && typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], filename, { type: blob.type || "application/zip" });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: i18n.t("Резервная копия мастерской") });
        return "shared";
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return "failed";
    }
  }
  downloadBlob(blob, filename);
  return "downloaded";
}

export function relativeDaysLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfDt = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const diffDays = Math.round((startOfToday.getTime() - startOfDt.getTime()) / 86_400_000);
  if (diffDays <= 0) return i18n.t("сегодня");
  if (diffDays === 1) return i18n.t("вчера");
  return i18n.t("{{count}} дн. назад", { count: diffDays });
}

export function openSafeExternal(url: string | null | undefined): void {
  if (!url) return;
  openExternal(url);
}
