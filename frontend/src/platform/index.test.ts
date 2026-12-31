import { afterEach, expect, it, vi } from "vitest";

import { initExternalLinks, openExternal } from ".";

const assign = vi.fn();
const open = vi.fn();
const pin = "https://www.pinterest.com/pin/1/";
const setup = (standalone: boolean) => {
  vi.stubGlobal("open", open);
  vi.stubGlobal("location", { href: "https://app.test/collections", origin: "https://app.test", assign });
  Object.defineProperty(navigator, "standalone", { value: standalone, configurable: true });
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("в приложении с домашнего экрана айфона чужая ссылка не создаёт пустое окно", () => {
  setup(true);
  openExternal(pin);
  expect(assign).toHaveBeenCalledWith(pin);
  expect(open).not.toHaveBeenCalled();
});

it("в браузере открывает новую вкладку", () => {
  setup(false);
  openExternal(pin);
  expect(open).toHaveBeenCalledWith(pin, "_blank", "noopener,noreferrer");
  expect(assign).not.toHaveBeenCalled();
});

it("свой PDF по относительному пути открывается, а не уводит приложение", () => {
  setup(true);
  openExternal("/api/v1/media/1/content");
  expect(open).toHaveBeenCalledWith("https://app.test/api/v1/media/1/content", "_blank", "noopener,noreferrer");
  expect(assign).not.toHaveBeenCalled();
});

it("опасные схемы не открывает", () => {
  setup(false);
  openExternal("javascript:alert(1)");
  openExternal("//evil.test");
  expect(open).not.toHaveBeenCalled();
});

it("ссылки WhatsApp и Telegram идут тем же путём", () => {
  setup(true);
  initExternalLinks();
  document.body.innerHTML = '<a href="https://wa.me/7700" target="_blank"><i>чат</i></a>';
  document.querySelector("i")!.click();
  expect(assign).toHaveBeenCalledWith("https://wa.me/7700");
});
