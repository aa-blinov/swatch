import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";

import { useStaged } from "./useStaged";

const list = Array.from({ length: 50 }, (_, i) => i);
const run = (key: string, all = false) => {
  window.history.replaceState({ __TSR_key: key }, "");
  const seen: number[] = [];
  const { result, unmount } = renderHook(() => {
    const shown = useStaged(list, all);
    seen.push(shown.length);
    return shown;
  });
  const last = result.current.length;
  unmount();
  return { first: seen[0], last };
};

it("сначала видимая часть, потом весь список", () => {
  const { first, last } = run("a");
  expect(first).toBeLessThan(50);
  expect(last).toBe(50);
});

it("после «назад» и по требованию список сразу целиком", () => {
  run("b");
  expect(run("c").first).toBeLessThan(50);
  expect(run("b").first).toBe(50);
  expect(run("d", true).first).toBe(50);
});
