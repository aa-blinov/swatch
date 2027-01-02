import { expect, test } from "vitest";

import { factFromPlanText, reservedAbovePlan } from "./PriceCard";

const t = (key: string) => key;

test("предупреждает о частично списанной ткани только у завершённого изделия", () => {
  const cost = { planned_materials: 4400, actual_materials: 2200, fact_materials: 2200, currency: "KZT" };
  expect(factFromPlanText(cost, true, t)).toMatch(/^Материалов списано/);
  expect(factFromPlanText(cost, false, t)).toBe("");
  expect(factFromPlanText({ ...cost, actual_materials: 4000, fact_materials: 4000 }, true, t)).toBe("");
  expect(factFromPlanText({ ...cost, actual_materials: 6600, fact_materials: 6600 }, true, t)).toMatch(/больше плана/);
  // остальное взято из плана и списанным не считается
  expect(factFromPlanText({ ...cost, planned_materials: 24800, actual_materials: 6000, fact_materials: 12800, materials_from_plan: true }, true, (k, v) => k + (v ? v.used + v.need : ""))).toMatch(/6\D?000.*18\D?000/);
});

test("занижен только план, который дешевле уже отложенного", () => {
  const pm = { planned_qty: 23, planned_unit_cost: 1500, reserved_qty: 23, reserved_unit_cost: 3304.35 };
  expect(Math.round(reservedAbovePlan(pm))).toBe(76000);
  // половина отложена дорого, остальное возьмём дешевле: средняя верная
  expect(reservedAbovePlan({ planned_qty: 20, planned_unit_cost: 2500, reserved_qty: 10, reserved_unit_cost: 4000 })).toBe(0);
  expect(reservedAbovePlan({ ...pm, planned_unit_cost: null })).toBe(0);
  expect(reservedAbovePlan({ ...pm, reserved_unit_cost: null })).toBe(0);
});
