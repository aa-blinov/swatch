// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, test, vi } from "vitest";

import { keepQueryCache, restoreQueryCache, saveQueryCache } from "./queryCache";

const LIST = ["materials", "page_size=48&sort=created_desc"];

function filled() {
  const qc = new QueryClient();
  qc.setQueryData(["me"], { username: "a" });
  qc.setQueryData(LIST, { pages: [{ items: [1] }, { items: [2] }], pageParams: [1, 2] });
  qc.setQueryData(["active-session"], { id: "t" });
  return qc;
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    get length() {
      return store.size;
    },
  });
});

test("после перезапуска есть списки с первой страницей, таймера нет", () => {
  saveQueryCache(filled());
  const next = new QueryClient();
  restoreQueryCache(next);
  expect(next.getQueryData(["me"])).toEqual({ username: "a" });
  expect(next.getQueryData(LIST)).toEqual({ pages: [{ items: [1] }], pageParams: [1] });
  expect(next.getQueryData(["active-session"])).toBeUndefined();
});

test("после выхода на устройстве ничего не остаётся", () => {
  const qc = filled();
  keepQueryCache(qc);
  saveQueryCache(qc);
  expect(localStorage.length).toBe(1);
  qc.clear();
  expect(localStorage.length).toBe(0);
});

test("недельной давности не показываем", () => {
  const qc = filled();
  qc.setQueryData(["me"], { username: "a" }, { updatedAt: Date.now() - 8 * 24 * 3600_000 });
  saveQueryCache(qc);
  const next = new QueryClient();
  restoreQueryCache(next);
  expect(next.getQueryData(["me"])).toBeUndefined();
});

test("восстановленный кэш сразу помечен устаревшим для фоновой сверки с сервером", () => {
  saveQueryCache(filled());
  const next = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
  restoreQueryCache(next);
  expect(next.getQueryData(LIST)).toEqual({ pages: [{ items: [1] }], pageParams: [1] });
  expect(next.getQueryCache().find({ queryKey: LIST })?.isStale()).toBe(true);
  expect(next.getQueryCache().find({ queryKey: ["me"] })?.isStale()).toBe(true);
});
