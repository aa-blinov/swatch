import { expect, it } from "vitest";

import { isSmallChange } from "./motion";

it("анимирует правку пары карточек, но не смену фильтра, догрузку и перестановку", () => {
  const many = ["a", "b", "c", "d", "e", "f"];
  expect(isSmallChange(many, many.slice(1))).toBe(true);
  expect(isSmallChange(many, ["x", ...many])).toBe(true);
  expect(isSmallChange(many, ["a"])).toBe(false);
  expect(isSmallChange(["a"], many)).toBe(false);
  expect(isSmallChange(many, [...many].reverse())).toBe(false);
});
