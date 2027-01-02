import { describe, expect, it } from "vitest";
import {
  buildOrderClientMessage,
  buildOrderIcs,
  buildOrderShareText,
  buildShoppingShareText,
  buildTelegramUrl,
  buildWhatsAppUrl,
  normalizePhoneDigits,
} from "./share";

describe("share helpers", () => {
  it("normalizes RU/KZ phones and skips telegram handles", () => {
    expect(normalizePhoneDigits("+7 777 123-45-67")).toBe("77771234567");
    expect(normalizePhoneDigits("8 (701) 555-12-34")).toBe("77015551234");
    expect(normalizePhoneDigits("@anastasia_sew")).toBeNull();
    expect(normalizePhoneDigits("12345")).toBeNull();
  });

  it("builds WhatsApp and Telegram URLs", () => {
    expect(buildWhatsAppUrl("+7 701 555-12-34", "Готово!")).toBe(
      `https://wa.me/77015551234?text=${encodeURIComponent("Готово!")}`,
    );
    expect(buildWhatsAppUrl("@user")).toBeNull();
    expect(buildTelegramUrl("@anastasia_sew")).toBe("https://t.me/anastasia_sew");
    expect(buildTelegramUrl("t.me/anastasia_sew")).toBe("https://t.me/anastasia_sew");
    expect(buildTelegramUrl("+7 701 555-12-34")).toBeNull();
  });

  it("formats order client message, summary, and shopping list", () => {
    const order = {
      id: "ord-1",
      client_name: "Динара Касымова",
      contact: "+7 777 123-45-67",
      description: "Брюки палаццо",
      status: "ready",
      deadline: "2026-12-31T12:00:00Z",
      total_price: 36000,
      prepayment: 10000,
      balance_due: 26000,
    };
    const msg = buildOrderClientMessage(order, "KZT");
    expect(msg).toContain("Здравствуйте, Динара!");
    expect(msg).toContain("готов");
    expect(msg).toContain("26");

    const summary = buildOrderShareText(order, "KZT");
    expect(summary).toContain("Динара Касымова");
    expect(summary).toContain("Брюки палаццо");
    expect(summary).toContain("Остаток к оплате:");

    const shop = buildShoppingShareText(
      [{ name: "Шёлк пудровый", qty: 1.5, unit: "m", project_links: [{ name: "Платье А-силуэт" }] }],
      [{ name: "Пуговицы", qty: 6, unit: "pcs", status: "planned" }],
    );
    expect(shop).toContain("☐ Шёлк пудровый");
    expect(shop).toContain("Платье А-силуэт");
    expect(shop).toContain("☐ Пуговицы");
  });

  it("builds valid RFC 5545 ICS calendar event", () => {
    const ics = buildOrderIcs({
      id: "abc-123",
      client_name: "Айгерим",
      description: "Платье, лён",
      status: "in_work",
      deadline: "2026-12-31T12:00:00Z",
      total_price: 48000,
      prepayment: 20000,
      balance_due: 28000,
    });
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101");
    expect(ics).toContain("BEGIN:VALARM");
    expect(ics).toContain("TRIGGER:-P1D");
    expect(ics).toContain("END:VCALENDAR");
  });

  it("кладёт встречи в календарь и без срока заказа", () => {
    const order = { id: "1", client_name: "Томирис", visits: [
      { id: "v1", title: "Примерка", starts_at: "2027-01-05T10:00:00Z", done: false },
      { id: "v2", title: "Замер", starts_at: "2027-01-01T10:00:00Z", done: true },
    ] };
    const ics = buildOrderIcs(order);
    expect(ics?.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("DTSTART:20270105T100000Z");
    expect(buildOrderIcs({ id: "1", client_name: "А" })).toBeNull();
  });

  it("не просит долг по отменённому заказу и напоминает о нём по выданному", () => {
    const o = { client_name: "Анна", description: "Юбка", total_price: 100, prepayment: 40, balance_due: 60 };
    expect(buildOrderClientMessage({ ...o, status: "cancelled" })).toBe("Здравствуйте, Анна! Заказ «Юбка» отменён.");
    expect(buildOrderClientMessage({ ...o, status: "issued" })).toContain("Остаток к оплате");
  });
});
