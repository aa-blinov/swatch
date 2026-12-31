import { describe, expect, it } from "vitest";
import en from "./i18n-en.json";

const sources = import.meta.glob("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("английский словарь", () => {
  it("содержит каждую русскую строку из t(...)", () => {
    const missing = new Set<string>();
    for (const [file, code] of Object.entries(sources)) {
      if (file.includes(".test.")) continue;
      for (const m of code.matchAll(/\bt\(\s*"([^"]*[а-яё][^"]*)"/gi)) {
        if (!(m[1] in en)) missing.add(m[1]);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
