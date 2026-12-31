import { useEffect, useRef, type ChangeEvent, type FocusEvent } from "react";

type Field = HTMLInputElement | HTMLTextAreaElement;

const isField = (el: Element | null | undefined): el is Field =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

const read = (el: Field) =>
  el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) ? String(el.checked) : el.value;

/**
 * Помнит, какими были поля окна до правки, и отвечает, есть ли в нём несохранённое.
 * Поиск и фильтры не черновик: их помечаем data-draft="off".
 */
export function useDraftGuard(open: boolean) {
  const before = useRef(new Map<Field, string | null>());

  useEffect(() => {
    if (!open) before.current.clear();
  }, [open]);

  const remember = (el: Element | null | undefined, value?: null) => {
    if (!isField(el) || before.current.has(el) || el.closest('[data-draft="off"]')) return;
    before.current.set(el, value === null ? null : read(el));
  };

  return {
    isDirty: () => [...before.current].some(([el, was]) => was === null || read(el) !== was),
    handlers: {
      onFocusCapture: (e: FocusEvent) => {
        const el = e.target;
        // У MUI Select фокус получает div, а значение лежит в соседнем скрытом input
        if (isField(el)) {
          if (el.type !== "file") remember(el);
        } else if (el.getAttribute("role") === "combobox") remember(el.parentElement?.querySelector("input"));
      },
      onChangeCapture: (e: ChangeEvent) => {
        const el = e.target;
        // Выбран файл: само поле обычно сразу очищают, поэтому сравнивать не с чем
        if (el instanceof HTMLInputElement && el.type === "file" && !el.files?.length) return;
        remember(el, null);
      },
    },
  };
}
