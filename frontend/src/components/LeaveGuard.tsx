import { useBlocker, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { guardReload } from "../lib/draftGuard";
import { useTranslation } from "../lib/i18n";
import { ConfirmDialog } from "./ConfirmDialog";

/** Несохранённое прямо на странице, не в окне: спрашивает перед любым уходом с неё. */
export function LeaveGuard({ dirty, onLeave }: { dirty: boolean; onLeave: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const leaving = useRef(false);

  useEffect(() => (dirty ? guardReload(() => true) : undefined), [dirty]);

  useBlocker({
    disabled: !dirty,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action, current, next }) => {
      if (leaving.current || current.pathname === next.pathname) return false;
      const go = () => {
        if (action === "BACK") router.history.back();
        else void router.navigate({ to: next.pathname, search: next.search } as never);
      };
      setLeave(() => go);
      return true;
    },
  });

  return (
    <ConfirmDialog
      open={dirty && !!leave}
      title={t("Уйти без сохранения?")}
      text={t("Запись дневника не сохранена.")}
      cancelLabel={t("Вернуться")}
      confirmLabel={t("Уйти")}
      onCancel={() => setLeave(null)}
      onConfirm={() => {
        // Состояние очистится только со следующим рендером, а уходим сейчас
        leaving.current = true;
        window.setTimeout(() => (leaving.current = false), 500);
        setLeave(null);
        onLeave();
        leave?.();
      }}
    />
  );
}
