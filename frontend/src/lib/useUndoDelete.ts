import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "./i18n";

import { toast, toastError } from "./hooks";

export interface ScheduleDeleteOptions {
  key: string;
  message: string;
  commit: () => Promise<void>;
  onUndo?: () => void;
  onError?: string;
  durationMs?: number;
}

const DELETED_ON_LEAVE = "swatch.deleted-on-leave";

/** Страница открылась раньше, чем сервер удалил: перечитываем, иначе убранное снова на экране. */
export function refreshAfterLeaveDelete(refresh: () => void) {
  if (!sessionStorage.getItem(DELETED_ON_LEAVE)) return;
  sessionStorage.removeItem(DELETED_ON_LEAVE);
  for (const ms of [1000, 4000]) setTimeout(refresh, ms);
}

/**
 * Единый MD3-паттерн удаления: скрываем элемент сразу и показываем Snackbar
 * с кнопкой «Отменить» (5 секунд). На размонтировании отложенные удаления фиксируются.
 */
export function useUndoDelete() {
  const { t } = useTranslation();
  const [pendingKeys, setPendingKeys] = useState<string[]>([]);
  const pendingMapRef = useRef<Map<string, { run: () => Promise<void>; toast: AbortController }>>(new Map());

  const isPending = useCallback(
    (key: string) => pendingKeys.includes(key),
    [pendingKeys],
  );

  const flushAll = useCallback(() => {
    const runners = Array.from(pendingMapRef.current.values());
    pendingMapRef.current.clear();
    for (const { run, toast } of runners) {
      void run();
      toast.abort(); // удаляем уже сейчас, «Отменить» больше ничего не вернёт
    }
    return runners.length;
  }, []);

  useEffect(() => {
    // Обновили или закрыли страницу раньше пяти секунд: удаление всё равно состоится
    const onHide = () => {
      if (flushAll()) sessionStorage.setItem(DELETED_ON_LEAVE, "1");
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flushAll();
    };
  }, [flushAll]);

  const scheduleDelete = useCallback(
    ({ key, message, commit, onUndo, onError, durationMs = 5000 }: ScheduleDeleteOptions) => {
      if (pendingMapRef.current.has(key)) return;
      setPendingKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));

      const runner = async () => {
        pendingMapRef.current.delete(key);
        try {
          await commit();
          setPendingKeys((prev) => prev.filter((k) => k !== key));
        } catch (e) {
          setPendingKeys((prev) => prev.filter((k) => k !== key));
          toastError(e, onError || t("Не удалось удалить"));
        }
      };

      const shown = new AbortController();
      pendingMapRef.current.set(key, { run: runner, toast: shown });

      toast(message, {
        actionLabel: t("Отменить"),
        durationMs,
        signal: shown.signal,
        onAction: () => {
          pendingMapRef.current.delete(key);
          setPendingKeys((prev) => prev.filter((k) => k !== key));
          onUndo?.();
        },
        onDismiss: () => {
          const fn = pendingMapRef.current.get(key);
          if (fn) void fn.run();
        },
      });
    },
    [t],
  );

  return { pendingKeys, isPending, flushAll, scheduleDelete };
}
