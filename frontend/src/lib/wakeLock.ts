import { useEffect, useSyncExternalStore } from "react";

const KEY = "swatch-keep-awake";
const EVENT = "swatch-keep-awake-change";

export const wakeLockSupported = () => "wakeLock" in navigator;

const read = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

export function setKeepAwake(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* noop */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useKeepAwake() {
  return useSyncExternalStore((cb) => {
    window.addEventListener(EVENT, cb);
    return () => window.removeEventListener(EVENT, cb);
  }, read);
}

/** Пока active, экран не гаснет. Свёрнутому приложению система блокировку снимает, поэтому берём её заново. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !wakeLockSupported()) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const take = async () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      // Отказывает, например, при низком заряде: тогда экран просто гаснет как обычно
      const next = await navigator.wakeLock.request("screen").catch(() => null);
      if (stopped) void next?.release();
      else lock = next;
    };
    void take();
    document.addEventListener("visibilitychange", take);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release();
    };
  }, [active]);
}
