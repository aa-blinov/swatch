import { expect, it } from "vitest";

import { shortMaterials } from "./CloseOrderSheet";

it("перед выдачей называет то, что не спишется со склада", () => {
  const pm = (id: string, planned: number, reserved: number) => ({ id, temp_name: id, planned_qty: planned, reserved_qty: reserved, material_id: id === "без склада" ? null : id, unit: "m" });
  const short = shortMaterials({
    materials: [pm("лён", 2, 1), pm("бязь", 3, 1), pm("нетронутое", 5, 0), pm("без склада", 5, 0), pm("всё есть", 2, 2)],
    consumptions: [{ project_material_id: "бязь", actual_qty: "1.5" }],
  });
  expect(short).toEqual([
    { name: "лён", qty: 1, unit: "m" },
    { name: "бязь", qty: 0.5, unit: "m" },
    { name: "нетронутое", qty: 5, unit: "m" },
  ]);
});
