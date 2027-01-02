import { expect, it } from "vitest";

import { documentRows } from "./orderDocument";

const words = { item: "Пошив", discount: "Скидка", extra: "Доплата" };
const sum = (rows: { sum?: number }[]) => rows.reduce((s, r) => s + (r.sum || 0), 0);

it("строки документа сходятся с ценой заказа", () => {
  const projects = [{ name: "Пиджак (копия)", price: 45000 }, { name: "Брюки", price: 25000 }];
  const discounted = documentRows({ total_price: 65000, projects }, words);
  expect(discounted.map((r) => r.name)).toEqual(["Пиджак", "Брюки", "Скидка"]);
  expect(sum(discounted)).toBe(65000);
  expect(documentRows({ total_price: 70000, projects }, words)).toHaveLength(2);
  const batch = [{ name: "Китель", price: 120000, quantity: 10 }, { name: "Колпак", price: 15000 }];
  expect(documentRows({ total_price: 135000, quantity: 15, projects: batch }, words)).toEqual([
    { name: "Китель", qty: 10, price: 12000, sum: 120000 },
    { name: "Колпак", qty: undefined, price: undefined, sum: 15000 },
  ]);
  // Цена есть не у всех изделий: одна строка на весь заказ
  expect(documentRows({ total_price: 90, quantity: 3, projects: [projects[0], { name: "Юбка", price: null }] }, words)).toEqual([
    { name: "Пиджак, Юбка", qty: 3, price: 30, sum: 90 },
  ]);
  expect(documentRows({}, words)).toEqual([{ name: "Пошив", qty: 1, price: undefined, sum: undefined }]);
});
