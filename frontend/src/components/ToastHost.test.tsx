import { act, render, screen } from "@testing-library/react";
import { beforeAll, expect, it } from "vitest";

import { toast } from "../lib/hooks";
import { AppThemeProvider } from "../theme/ThemeProvider";
import { ToastHost } from "./ToastHost";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

it("новое сообщение сменяет прошлое «сохранено» сразу, а ошибку не вытесняет", () => {
  render(
    <AppThemeProvider>
      <ToastHost />
    </AppThemeProvider>,
  );
  act(() => toast("Сохранено"));
  act(() => toast("Не удалось сохранить", "error"));
  expect(screen.getByRole("alert").textContent).toContain("Не удалось сохранить");
  act(() => toast("Готово"));
  expect(screen.getByRole("alert").textContent).toContain("Не удалось сохранить");
});
