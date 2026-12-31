import { startTransition, useEffect, useState } from "react";

// Записи истории, где список уже построен целиком. После «назад» он нужен сразу весь,
// иначе браузеру некуда вернуть прокрутку.
const built = new Set<string>();
const entryKey = () => String((window.history.state as { __TSR_key?: string } | null)?.__TSR_key ?? "");

/**
 * Длинный список строится в два приёма: сначала то, что видно на экране, остальное без спешки следом.
 * Иначе вкладка замирает, пока не построит все карточки разом.
 */
export function useStaged<T>(items: T[], all = false, onPhone = 6): T[] {
  const [full, setFull] = useState(() => built.has(entryKey()));
  const ready = items.length > 0;
  useEffect(() => {
    if (!ready) return;
    built.add(entryKey());
    startTransition(() => setFull(true));
  }, [ready]);
  if (full || all) return items;
  return items.slice(0, window.innerWidth < 900 ? onPhone : 24);
}
