import { describe, expect, it, vi } from "vitest";
import { changeLanguage, ruDict, translateServer } from "./i18n";
import en from "./i18n-en.json";
import seed from "../../../backend/app/database/seed.py?raw";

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

  it("содержит все dotted-ключи из t(...) в русском и английском словарях", () => {
    const missingRu = new Set<string>();
    const missingEn = new Set<string>();
    for (const [file, code] of Object.entries(sources)) {
      if (file.includes(".test.")) continue;
      for (const m of code.matchAll(/\bt\(\s*"([a-z][a-zA-Z0-9]*\.[a-zA-Z0-9_.]+)"/g)) {
        const key = m[1];
        if (!(key in ruDict)) missingRu.add(key);
        if (!(key in en)) missingEn.add(key);
      }
    }
    expect([...missingRu]).toEqual([]);
    expect([...missingEn]).toEqual([]);
  });
});

it("одно понятие называется одним словом", () => {
  // Слева слово, которое уже заменили, справа то, которым пользуемся
  const banned: [RegExp, string][] = [
    [/проект/i, "изделие"],
    [/резерв(?!н(ая|ую|ой) копи)/i, "отложить, отложено"],
    [/редактир/i, "изменить"],
    [/фотографи[яюий]/i, "фото"],
    [/дефицит/i, "не хватает"],
    [/продолжительн/i, "длительность"],
    [/Например:/, "Например,"],
    [/\.\.\.$/, "…"],
  ];
  const texts = new Set(Object.values(ruDict));
  for (const [file, code] of Object.entries(sources)) {
    if (file.includes(".test.")) continue;
    for (const m of code.matchAll(/\bt\(\s*"([^"]*[а-яё][^"]*)"/gi)) texts.add(m[1]);
  }
  const bad = [...texts].flatMap((s) => banned.filter(([re]) => re.test(s)).map(([, use]) => `${s} → ${use}`));
  expect(bad).toEqual([]);
});

it("стандартные категории, типы, этапы и места с сервера переведены", () => {
  const names = [...seed.matchAll(/"([А-ЯЁ][^"]*)"/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(40);
  expect(names.filter((n) => !(n in en))).toEqual([]);
});

it("каждая ошибка сервера есть по-английски", async () => {
  const py = import.meta.glob(["../../../backend/app/**/*.py", "!../../../backend/app/mcp/**"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  changeLanguage("en");
  await vi.waitFor(() => expect(translateServer("Запись не найдена")).toBe("Record not found"));
  const messages = Object.values(py).flatMap((code) =>
    [...code.matchAll(/(?:\berr\(\s*"[a-z_]+",|"message":)\s*((?:f?"[^"\n]*"\s*)+)/g)].map((m) =>
      [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]).join("").replace(/\{[^}]*\}/g, "X"),
    ),
  );
  expect(messages.length).toBeGreaterThan(80);
  expect(messages.filter((m) => /[а-яё]/i.test(m) && translateServer(m) === m)).toEqual([]);
  changeLanguage("ru");
});
