import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { hasDraft } from "../lib/draftGuard";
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
// Сам переход «назад» живёт в роутере, здесь проверяем только решение
type BlockFn = (args: { action: string }) => boolean;
const router = vi.hoisted(() => ({ block: null as unknown }));
vi.mock("@tanstack/react-router", () => ({
  useBlocker: (opts: { shouldBlockFn: unknown }) => {
    router.block = opts.shouldBlockFn;
  },
}));
const navigate = (action: string) => {
  let blocked = false;
  act(() => {
    blocked = (router.block as BlockFn)({ action });
  });
  return blocked;
};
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

  it("замечает значение, выставленное кнопкой без фокуса в поле", () => {
    function Minutes() {
      const [min, setMin] = useState("");
      return (
        <>
          <input aria-label="Минуты" value={min} onChange={(e) => setMin(e.target.value)} />
          <button onClick={() => setMin("15")}>+15</button>
        </>
      );
    }
    render(
      <AppThemeProvider><ResponsiveSheet open onClose={() => {}} title="Время"><Minutes /></ResponsiveSheet></AppThemeProvider>,
    );
    expect(hasDraft()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "+15" }));
    expect(hasDraft()).toBe(true);
    cleanup();
    expect(hasDraft()).toBe(false);
  });

  it("«назад» держит только при несохранённом, переходы из кода не держит", () => {
    const { type } = setup();
    expect(navigate("BACK")).toBe(false);
    type("Имя", "Анна П");
    expect(navigate("PUSH")).toBe(false);
    expect(asked()).toBe(false);
    expect(navigate("BACK")).toBe(true);
    expect(asked()).toBe(true);
  });
});
