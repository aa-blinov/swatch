import { useEffect, useRef, useState } from "react";

import { loadDraft, removeDraft, saveDraftField } from "./draftStore";
import { useMe } from "./hooks";

const SAVE_DELAY_MS = 300;
const quiet = () => {
  /* черновик лишь подстраховка: приватный режим или полный диск не должны мешать форме */
};

/**
 * Автосохранение черновика на устройстве. form: имя формы или null, пока она закрыта.
 * Поля value сравниваются по ссылке. empty: сохранять нечего, черновик удаляем.
 * Записали на сервер или пользователь отказался от введённого: зовём discard().
 */
export function useDraft<T extends Record<string, unknown>>(
  form: string | null,
  value: T,
  empty: boolean,
  restore: (draft: Partial<T>) => void,
) {
  const userId = useMe().data?.id;
  const key = form && userId ? `${userId}:${form}` : null;
  const latest = useRef({ value, empty, restore });
  latest.current = { value, empty, restore };
  const seen = useRef<T | null>(null);
  const flush = useRef(quiet);
  const timer = useRef(0);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    let saved: Partial<T> = {};

    const write = () => {
      window.clearTimeout(timer.current);
      if (!timer.current) return;
      timer.current = 0;
      const now = latest.current;
      if (now.empty) {
        saved = {};
        removeDraft(key).catch(quiet);
        return;
      }
      for (const field of Object.keys(now.value) as (keyof T & string)[]) {
        if (field in saved && saved[field] === now.value[field]) continue;
        saveDraftField(key, field, now.value[field]).catch(quiet);
      }
      saved = now.value;
    };
    const onHide = () => document.hidden && write();

    loadDraft(key)
      .catch(() => null)
      .then((draft) => {
        if (!alive) return;
        // Успели начать вводить раньше, чем прочитали: введённое важнее
        if (draft && latest.current.empty) {
          latest.current.restore(draft as Partial<T>);
          setRestoredKey(key);
        } else if (!latest.current.empty) {
          timer.current = window.setTimeout(write, SAVE_DELAY_MS);
        }
        seen.current = latest.current.value;
        flush.current = write;
      });
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", write);
    return () => {
      alive = false;
      write();
      flush.current = quiet;
      setRestoredKey(null);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", write);
    };
  }, [key]);

  useEffect(() => {
    if (flush.current === quiet) return;
    const prev = seen.current;
    if (prev && Object.keys(value).every((f) => prev[f] === value[f])) return;
    seen.current = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush.current(), SAVE_DELAY_MS);
  });

  return {
    restored: !!key && restoredKey === key && !empty,
    discard: () => {
      window.clearTimeout(timer.current);
      timer.current = 0;
      if (key) removeDraft(key).catch(quiet);
    },
  };
}
