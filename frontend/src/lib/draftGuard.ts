import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef, type ChangeEvent, type SyntheticEvent } from "react";

type Field = HTMLInputElement | HTMLTextAreaElement;

const read = (el: Field) =>
  el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) ? String(el.checked) : el.value;

const guards = new Set<() => boolean>();

/** Есть ли на экране несохранённое: при нём нельзя перезагружать страницу. */
export const hasDraft = () => [...guards].some((isDirty) => isDirty());

export function guardReload(isDirty: () => boolean) {
  guards.add(isDirty);
  return () => void guards.delete(isDirty);
}

/**
 * Помнит, какими были поля окна до правки, и отвечает, есть ли в нём несохранённое.
 * Жест и кнопка «назад» при несохранённом остаются на странице и вызывают onBack.
 * Поиск и фильтры не черновик: их помечаем data-draft="off".
 */
export function useDraftGuard(open: boolean, onBack: () => void, restored = false, saved?: unknown) {
  const before = useRef(new Map<Field, string | null>());
  const isDirty = () => [...before.current].some(([el, was]) => was === null || read(el) !== was);

  useEffect(() => {
    if (!open) return;
    const fields = before.current;
    const release = guardReload(isDirty);
    return () => {
      release();
      fields.clear();
    };
    // isDirty читает только ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Сохранили, но окно осталось открытым: с этого места поля снова считаются нетронутыми
  useEffect(() => before.current.clear(), [saved]);

  useBlocker({
    disabled: !open,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => {
      // Переходы из кода (сохранили и открыли карточку) не держим
      if (action === "PUSH" || action === "REPLACE" || !(restored || isDirty())) return false;
      onBack();
      return true;
    },
  });

  const remember = (el: Field, value: string | null) => {
    if (!before.current.has(el) && !el.closest('[data-draft="off"]')) before.current.set(el, value);
  };
  // Запоминаем все поля разом, до обработчика: кнопка вроде «+15 мин» меняет поле, в котором не было фокуса
  const snapshot = (e: SyntheticEvent<HTMLElement>) =>
    e.currentTarget
      .querySelectorAll<Field>('input:not([type="file"]), textarea')
      .forEach((el) => remember(el, read(el)));

  return {
    isDirty,
    handlers: {
      onFocusCapture: snapshot,
      onClickCapture: snapshot,
      onChangeCapture: (e: ChangeEvent) => {
        const el = e.target;
        // Файл: само поле обычно сразу очищают, поэтому сравнивать не с чем
        if (el instanceof HTMLInputElement && el.type === "file" && el.files?.length) remember(el, null);
      },
    },
  };
}
