import { beforeAll, describe, expect, it } from "vitest";

import { cmToMm, formatEditableDecimal, metersToMm, mmToCm, parseDecimal } from "./decimal";
import { money, num, unitFor } from "./format";
import { changeLanguage } from "./i18n";

beforeAll(() => changeLanguage("ru"));

describe("decimal helpers", () => {
  it("parses comma and spaces cleanly", () => {
    expect(parseDecimal("1 250,5")).toBe(1250.5);
    expect(parseDecimal("145,5")).toBe(145.5);
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("abc")).toBeNull();
  });

  it("removes floating-point noise for editable fields", () => {
    expect(formatEditableDecimal(2.2 - 0.5)).toBe("1,7");
    expect(formatEditableDecimal(1.5)).toBe("1,5");
    expect(formatEditableDecimal(0)).toBe("0");
  });

  it("converts cm/m to integer mm with decimal comma", () => {
    expect(cmToMm("145,5")).toBe(1455);
    expect(mmToCm(1455)).toBe("145,5");
    expect(metersToMm("1,5")).toBe(1500);
    expect(cmToMm("0")).toBeNull();
  });

  it("formats comma-decimal strings cleanly in format helpers", () => {
    expect(num("1,5")).toBe("1,5");
    expect(num(null)).toBe("—");
    expect(money("1500,5", "KZT")).toBe("1\u00A0500,5\u00A0₸");
    expect(unitFor("1,5", "m")).toBe("м");
    expect(unitFor("2", "spool")).toBe("катушки");
  });
});
