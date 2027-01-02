import { expect, test } from "vitest";

import { factFromPlanText } from "./PriceCard";

const t = (key: string) => key;

test("предупреждает о частично списанной ткани только у завершённого изделия", () => {
  const cost = { planned_materials: 4400, actual_materials: 2200, fact_materials: 2200, currency: "KZT" };
  expect(factFromPlanText(cost, true, t)).toMatch(/^Материалов списано/);
  expect(factFromPlanText(cost, false, t)).toBe("");
  expect(factFromPlanText({ ...cost, actual_materials: 4000, fact_materials: 4000 }, true, t)).toBe("");
  // остальное взято из плана и списанным не считается
  expect(factFromPlanText({ ...cost, planned_materials: 24800, actual_materials: 6000, fact_materials: 12800, materials_from_plan: true }, true, (k, v) => k + (v ? v.used + v.need : ""))).toMatch(/6\D?000.*18\D?000/);
});
