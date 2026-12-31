import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDraft } from "./useDraft";

const store = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock("./hooks", () => ({ useMe: () => ({ data: { id: "u1" } }) }));
vi.mock("./draftStore", () => ({
  loadDraft: async (key: string) => store.get(key) ?? null,
  saveDraftField: async (key: string, field: string, value: unknown) => {
    store.set(key, { ...store.get(key), [field]: value });
  },
  removeDraft: async (key: string) => void store.delete(key),
}));

const KEY = "u1:order";
const useForm = ({ open }: { open: boolean }) => {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const draft = useDraft(open ? "order" : null, { name, note }, !name && !note, (d) => {
    setName(d.name ?? "");
    setNote(d.note ?? "");
  });
  return { name, note, setName, setNote, draft };
};
const mount = async (open = true) => {
  const h = renderHook(useForm, { initialProps: { open } });
  await act(async () => {});
  return h;
};
const pause = () => act(() => vi.advanceTimersByTimeAsync(400));

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("черновик формы", () => {
  it("сохраняется по ходу ввода и возвращается после перезапуска", async () => {
    const a = await mount();
    act(() => a.result.current.setName("Анна"));
    await pause();
    expect(store.get(KEY)).toEqual({ name: "Анна", note: "" });
    a.unmount();
    const b = await mount();
    expect(b.result.current.name).toBe("Анна");
    expect(b.result.current.draft.restored).toBe(true);
  });

  it("при закрытии приложения дописывает последние буквы, не дожидаясь паузы", async () => {
    const { result } = await mount();
    act(() => result.current.setName("Анна"));
    window.dispatchEvent(new Event("pagehide"));
    expect(store.get(KEY)?.name).toBe("Анна");
  });

  it("после сохранения или отказа не возвращается", async () => {
    const h = await mount();
    act(() => h.result.current.setName("Анна"));
    act(() => h.result.current.draft.discard());
    h.rerender({ open: false });
    await pause();
    expect(store.size).toBe(0);
  });

  it("очистил поля: черновика нет; введённое раньше чтения важнее черновика", async () => {
    store.set(KEY, { name: "Старый", note: "" });
    const { result } = renderHook(useForm, { initialProps: { open: true } });
    act(() => result.current.setName("Новый"));
    await pause();
    expect(result.current.name).toBe("Новый");
    expect(store.get(KEY)?.name).toBe("Новый");
    act(() => result.current.setName(""));
    await pause();
    expect(store.size).toBe(0);
  });
});
