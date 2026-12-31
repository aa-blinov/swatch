import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { useWakeLock } from "./wakeLock";

it("держит экран, пока идёт таймер, берёт заново после сворачивания и отпускает на паузе", async () => {
  const locks: { released: boolean; release: () => Promise<void> }[] = [];
  const request = vi.fn(async () => {
    const lock = { released: false, release: async () => void (lock.released = true) };
    locks.push(lock);
    return lock;
  });
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });

  const { rerender } = renderHook(({ on }) => useWakeLock(on), { initialProps: { on: true } });
  await act(async () => {});
  expect(request).toHaveBeenCalledTimes(1);

  locks[0].released = true;
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(request).toHaveBeenCalledTimes(2);

  rerender({ on: false });
  await act(async () => {});
  expect(locks[1].released).toBe(true);
});
