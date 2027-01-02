import { expect, it } from "vitest";
import { clientPrice, DEFAULT_PROJECT_TYPES as T, guessProjectType as g } from "./projectTypes";

it("угадывает тип изделия по названию", () => {
  expect([g(T, "Подшить брюки"), g(T, "Пышную юбку"), g(T, "Шторы в спальню"), g(T, "Костюм тройка"), g(T, "Китель"), g(T, "Спальня"), g(T, "")])
    .toEqual(["Ремонт", "Юбка", "Шторы", "Костюм", "Форма", "Прочее", "Прочее"]);
  expect(g(["Сумка"], "Шапка")).toBe("Сумка");
});

it("считает цену с наценкой", () => {
  expect([clientPrice(100_010, 30), clientPrice(50, 20), clientPrice(1000, -5)]).toEqual([130_100, 60, 1000]);
});
