import { expect, test } from "vitest";

import { factFromPlanText } from "./PriceCard";

const t = (key: string) => key;

test("предупреждает о частично списанной ткани только у завершённого изделия", () => {
  const cost = { planned_materials: 4400, fact_materials: 2200, currency: "KZT" };
  expect(factFromPlanText(cost, true, t)).toMatch(/^Материалов списано/);
  expect(factFromPlanText(cost, false, t)).toBe("");
  expect(factFromPlanText({ ...cost, fact_materials: 4000 }, true, t)).toBe("");
});
