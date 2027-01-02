/// <reference types="vite/client" />
import { expect, it } from "vitest";

// 3px у полоски под вкладкой по спецификации MD3, 9999px у цветных точек
const ALLOWED = new Set(["0", "3", "4", "8", "12", "16", "28", "999", "9999", "50%"]);
const files = import.meta.glob(["../**/*.{ts,tsx,css}", "!../**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

it("скругления только из шкалы", () => {
  const bad: string[] = [];
  let seen = 0;
  for (const [file, src] of Object.entries(files)) {
    for (const m of src.matchAll(/border(?:-radius|\w*Radius)["']?\s*(?::|=)\s*\{?\s*(?:md: )?["']?([\d][\d.a-z%! ]*)/g)) {
      seen++;
      const values = m[1].replace("!important", "").trim().split(/\s+/).map((v) => v.replace("px", ""));
      if (values.some((v) => !ALLOWED.has(v))) bad.push(`${file}: ${m[0]}`);
    }
  }
  expect(seen).toBeGreaterThan(100);
  expect(bad).toEqual([]);
});
