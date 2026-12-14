import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import i18n from "./lib/i18n";

import { router } from "./app/router";
import "./styles/index.css";
import { installRipple } from "./lib/ripple";
import { queryClient } from "./lib/query-client";

installRipple();

// Любой непойманный промис мутации получает error-toast, а не тихий сбой в консоли.
window.addEventListener("unhandledrejection", (event) => {
  const message = event.reason instanceof Error ? event.reason.message : "";
  if (!message) return;
  event.preventDefault();
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: { message, kind: "error" } }));
});

// Во время выкладки новой версии index.html и чанки могут на миг разойтись: один раз перезагружаем страницу.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  try {
    if (sessionStorage.getItem("swatch-chunk-reload")) return;
    sessionStorage.setItem("swatch-chunk-reload", "1");
    window.setTimeout(() => sessionStorage.removeItem("swatch-chunk-reload"), 15000);
  } catch { /* noop */ }
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);

if ("serviceWorker" in navigator) {
  // Новая версия применяется сама, как только это безопасно: нет фокуса в поле и открытых окон.
  // Иначе установленное приложение остаётся на старой версии, пока его не закроют целиком.
  const safeToReload = () => {
    const el = document.activeElement;
    const typing = el instanceof HTMLElement && el.matches("input, textarea, select, [contenteditable]");
    return !typing && !document.querySelector("[role=dialog]");
  };
  let pending = false;
  const updateSW = registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      // Проверяем обновление при возвращении в приложение и раз в час
      const check = () => { reg?.update().catch(() => {}); };
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
      window.setInterval(check, 60 * 60 * 1000);
    },
    onNeedRefresh() {
      pending = true;
      const apply = () => { if (pending && (document.hidden || safeToReload())) { pending = false; void updateSW(true); } };
      apply();
      if (pending) {
        document.addEventListener("visibilitychange", apply);
        document.addEventListener("focusout", () => window.setTimeout(apply, 400));
        window.dispatchEvent(new CustomEvent("swatch-toast", {
          detail: { message: i18n.t("Доступно обновление. Применится, когда закончите ввод"), kind: "info" },
        }));
      }
    },
    onOfflineReady() {
      window.dispatchEvent(new CustomEvent("swatch-toast", {
        detail: { message: i18n.t("Приложение готово к работе офлайн"), kind: "success" },
      }));
    },
  });
}
