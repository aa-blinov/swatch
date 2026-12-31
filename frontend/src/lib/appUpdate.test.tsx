import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import { ToastHost } from "../components/ToastHost";
import { AppThemeProvider } from "../theme/ThemeProvider";
import { offerUpdate } from "./appUpdate";
import { guardReload } from "./draftGuard";
import { toast } from "./hooks";
import { changeLanguage } from "./i18n";

// jsdom не знает matchMedia, а тема спрашивает про тёмный режим
window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
// jsdom считает страницу скрытой
Object.defineProperty(document, "hidden", { value: false });

const show = () => render(<AppThemeProvider><ToastHost /></AppThemeProvider>);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
beforeAll(() => changeLanguage("ru"));
afterEach(cleanup);

it("кнопка ставит обновление сразу", () => {
  const install = vi.fn();
  show();
  act(() => offerUpdate(install));
  press("Обновить");
  expect(install).toHaveBeenCalledTimes(1);
});

it("при несохранённом сначала предупреждает", () => {
  const install = vi.fn();
  const release = guardReload(() => true);
  show();
  act(() => offerUpdate(install));
  press("Обновить");
  expect(install).not.toHaveBeenCalled();
  press("Всё равно обновить");
  expect(install).toHaveBeenCalledTimes(1);
  release();
});

it("не сбивает «Отменить» после удаления, а ждёт своей очереди", () => {
  const removed = vi.fn();
  show();
  act(() => toast("Удалено", { actionLabel: "Отменить", onDismiss: removed }));
  act(() => offerUpdate(vi.fn()));
  expect(removed).not.toHaveBeenCalled();
  press("Отменить");
  expect(screen.getByText("Вышло обновление")).toBeTruthy();
});
