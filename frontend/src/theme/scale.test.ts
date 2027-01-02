/// <reference types="vite/client" />
import { expect, it } from "vitest";

const files = import.meta.glob(["../**/*.{ts,tsx,css}", "!../**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

// Каждое число из свойства: и «p: 2», и «p: { xs: 1.5, sm: 2 }», и «spacing={1.25}»
function collect(prop: string, value: string) {
  const out: [string, string][] = [];
  const re = new RegExp(`\\b(?:${prop})(?::\\s*|=\\{)(\\{[^}]*\\}|"[^"]*"|-?[\\d.]+)`, "g");
  for (const [file, src] of Object.entries(files)) {
    for (const m of src.matchAll(re)) for (const v of m[1].matchAll(new RegExp(value, "g"))) out.push([v[1], `${file}: ${m[0]}`]);
  }
  return out;
}

it("размеры текста только из шкалы", () => {
  // 11, 12, 14, 16, 18, 20, 22, 28px. Размеры в px и числом остаются значкам
  const scale = new Set([0.6875, 0.75, 0.875, 1, 1.125, 1.25, 1.375, 1.75]);
  const found = Object.entries(files).flatMap(([file, src]) =>
    [...src.matchAll(/([\d.]+)rem\b/g)].map((m) => [m[1], `${file}: ${m[0]}`]),
  );
  expect(found.length).toBeGreaterThan(40);
  expect(found.filter(([v]) => !scale.has(Number(v))).map(([, where]) => where)).toEqual([]);
});

it("жирность только 400, 500 и 600", () => {
  const found = collect("fontWeight", "(\\d+)");
  expect(found.length).toBeGreaterThan(100);
  expect(found.filter(([v]) => !["400", "500", "600"].includes(v)).map(([, where]) => where)).toEqual([]);
});

it("отступы только по сетке", () => {
  // В единицах темы (8px): 2, 4, 6, 8, 10, 12, 16, 20, 24, 28px и дальше целыми
  const scale = new Set([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 3.5]);
  const found = collect("p[xytblr]?|m[xytblr]?|gap|rowGap|columnGap|spacing", "(?:^|[:\\s])-?([\\d.]+)(?=\\s*(?:[,}]|$))");
  expect(found.length).toBeGreaterThan(500);
  expect(found.filter(([v]) => !scale.has(Number(v)) && !(Number(v) > 3.5 && Number.isInteger(Number(v)))).map(([, where]) => where)).toEqual([]);
});

it("цвета только из палитры", () => {
  // Темы, просмотр фото, логотип и заставка рисуются своими цветами. #000 в маске и тени это не цвет, а прозрачность
  const own = /(presetPalettes|dynamicPalette|md3|overlay|LogoMark|BrandLoader|Lightbox)\.tsx?$|\.css$/;
  const bad = Object.entries(files)
    .filter(([file]) => !own.test(file))
    .flatMap(([file, src]) =>
      src
        .split("\n")
        .filter((l) => /(?:color|Color|background)\w*["']?\s*[:=].*(?:["'`]#[0-9a-f]{3,8}\b|rgba?\()/i.test(l) && !/mask|shadow/i.test(l))
        .map((l) => `${file}: ${l.trim()}`),
    );
  expect(bad).toEqual([]);
});

it("значки только из шкалы", () => {
  // 14 рядом с мелкой подписью, 16 в чипах, 18 и 20 в кнопках и меню, 24 сами по себе, 32 и 40 крупные
  const scale = new Set(["14", "16", "18", "20", "24", "32", "40"]);
  const found = collect("fontSize", "(?:^|[:\\s\"])(\\d+)(?=px|\\s*[,}]|$)");
  expect(found.length).toBeGreaterThan(8);
  expect(found.filter(([v]) => !scale.has(v)).map(([, where]) => where)).toEqual([]);
});
