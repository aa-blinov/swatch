import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { planByDay, visitClash } from "./plan";

beforeAll(() => void vi.useFakeTimers({ now: new Date(2027, 0, 2, 10) }));
afterAll(() => void vi.useRealTimers());

it("собирает все встречи и сдачи по дням", () => {
  const at = (d: number, h: number) => new Date(2027, 0, d, h, 30).toISOString();
  const orders = [
    { id: "1", client_name: "А", status: "new", deadline: at(5, 12), description: "Платье", visits: [
      { id: "a", title: "Примерка", starts_at: at(5, 14) }, { id: "b", title: "Примерка", starts_at: at(3, 9) },
      { id: "c", title: "Замер", starts_at: at(3, 8), done: true }, { id: "d", title: "Выезд", starts_at: at(20, 9) }] },
    { id: "2", client_name: "Б", status: "issued", deadline: at(5, 12), visits: [{ id: "e", title: "Замер", starts_at: at(5, 9) }] },
    { id: "3", client_name: "В", status: "in_work", deadline: at(1, 12) }, { id: "4", client_name: "Г", status: "ready", deadline: at(1, 12) },
  ];
  expect(planByDay(orders, "2027-01-02", "2027-01-09").map(([d, r]) => [d, r.map((x) => x.key)])).toEqual([
    ["overdue", ["due-3"]],
    ["2027-01-03", ["b"]],
    ["2027-01-05", ["e", "a", "due-1"]],
  ]);
});

it("замечает чужую встречу на то же время", () => {
  const at = new Date(2027, 0, 5, 12);
  const orders = [{ id: "1", visits: [{ starts_at: at.toISOString() }] }];
  expect(visitClash(orders, "2", new Date(2027, 0, 5, 12, 30))?.id).toBe("1");
  expect(visitClash(orders, "2", new Date(2027, 0, 5, 13))).toBeUndefined();
  expect(visitClash(orders, "1", at)).toBeUndefined();
});
