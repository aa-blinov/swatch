import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { AppThemeProvider } from "../theme/ThemeProvider";
import { ResponsiveSheet } from "./ResponsiveSheet";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function setup() {
  const onClose = vi.fn();
  render(
    <AppThemeProvider><ResponsiveSheet open onClose={onClose} title="Форма">
      <input aria-label="Имя" defaultValue="Анна" />
      <input aria-label="Поиск" data-draft="off" />
      <input aria-label="Фото" type="file" onChange={(e) => (e.target.value = "")} />
    </ResponsiveSheet></AppThemeProvider>,
  );
  const type = (label: string, value: string) => {
    fireEvent.focus(screen.getByLabelText(label));
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  };
  const close = () => fireEvent.click(screen.getByRole("button", { name: /^(Закрыть|Close)$/ }));
  return { onClose, type, close };
}

const asked = () => screen.queryByRole("alertdialog") !== null;

describe("закрытие окна с несохранённым", () => {
  it("без правок закрывает сразу", () => {
    const { onClose, close } = setup();
    fireEvent.focus(screen.getByLabelText("Имя"));
    close();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("после правки спрашивает и закрывает только с согласия", () => {
    const { onClose, type, close } = setup();
    type("Имя", "Анна П");
    close();
    expect(asked()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^(Закрыть|Close)$/ }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("поиск и возврат к прежнему значению не считаются черновиком", () => {
    const { onClose, type, close } = setup();
    type("Поиск", "лён");
    type("Имя", "Б");
    type("Имя", "Анна");
    close();
    expect(asked()).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("выбранный файл считается черновиком, даже если поле очистили", () => {
    const { onClose, close } = setup();
    fireEvent.change(screen.getByLabelText("Фото"), { target: { files: [new File(["x"], "a.png")] } });
    close();
    expect(asked()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});
