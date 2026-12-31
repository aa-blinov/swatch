import { startTransition, useEffect, useState } from "react";

// Записи истории, где список уже построен целиком. После «назад» он нужен сразу весь,
// иначе браузеру некуда вернуть прокрутку.
const built = new Set<string>();
const entryKey = () => String((window.history.state as { __TSR_key?: string } | null)?.__TSR_key ?? "");
const STEP = 8;

/**
 * Длинный список строится порциями: сначала то, что видно на экране, остальное без спешки следом.
 * Иначе вкладка замирает, пока не построит все карточки разом.
 */
export function useStaged<T>(items: T[], all = false, onPhone = 6): T[] {
  const [count, setCount] = useState(() =>
    built.has(entryKey()) ? Infinity : window.innerWidth < 900 ? onPhone : 24,
  );
  const total = items.length;
  useEffect(() => {
    if (!total || count === Infinity) return;
    if (count < total) startTransition(() => setCount(count + STEP));
    else {
      built.add(entryKey());
      setCount(Infinity);
    }
  }, [total, count]);
  return all || count >= total ? items : items.slice(0, count);
}
