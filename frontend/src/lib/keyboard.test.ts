import { expect, it } from "vitest";
import { keyboardInset } from "./keyboard";

it("считает перекрытую клавиатурой высоту", () => {
  expect(keyboardInset(750, { height: 414, offsetTop: 0, scale: 1 })).toBe(336); // iOS
  expect(keyboardInset(750, { height: 414, offsetTop: 336, scale: 1 })).toBe(0); // iOS сам сдвинул экран
  expect(keyboardInset(414, { height: 414, offsetTop: 0, scale: 1 })).toBe(0); // Android сжал страницу
  expect(keyboardInset(750, { height: 375, offsetTop: 0, scale: 2 })).toBe(0); // зум
});
