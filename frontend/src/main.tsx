import "@fontsource/roboto/cyrillic-400.css";
import "@fontsource/roboto/cyrillic-500.css";
import "@fontsource/roboto/cyrillic-700.css";
import "@fontsource/roboto/latin-400.css";
import "@fontsource/roboto/latin-500.css";
import "@fontsource/roboto/latin-700.css";
import "@fontsource/noto-sans/latin-ext-400.css";
import "@fontsource/noto-sans/latin-ext-500.css";
import "@fontsource/noto-sans/latin-ext-700.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import { router } from "./app/router";
import i18n from "./lib/i18n";
import { queryClient } from "./lib/query-client";
import "./styles/base.css";
import { AppThemeProvider } from "./theme/ThemeProvider";

// Непойманые ошибки мутаций показываем пользователю, но игнорируем технические AbortError.
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  if (reason && typeof reason === "object" && "name" in reason && reason.name === "AbortError") {
    event.preventDefault();
    return;
  }
  const message = reason instanceof Error ? reason.message : "";
  if (!message || /ViewTransition|Transition was skipped/i.test(message)) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: { message, kind: "error" } }));
});

window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  try {
    if (sessionStorage.getItem("swatch-chunk-reload")) return;
    sessionStorage.setItem("swatch-chunk-reload", "1");
    window.setTimeout(() => sessionStorage.removeItem("swatch-chunk-reload"), 15000);
  } catch {
    /* noop */
  }
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppThemeProvider>
  </StrictMode>,
);

if ("serviceWorker" in navigator) {
  const safeToReload = () => {
    const el = document.activeElement;
    const typing = el instanceof HTMLElement && el.matches("input, textarea, select, [contenteditable]");
    return !typing && !document.querySelector("[role=dialog]");
  };
  let pending = false;
  const updateSW = registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      const check = () => {
        reg?.update().catch(() => {});
      };
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") check();
      });
      window.setInterval(check, 60 * 60 * 1000);
    },
    onNeedRefresh() {
      pending = true;
      const apply = () => {
        if (pending && (document.hidden || safeToReload())) {
          pending = false;
          void updateSW(true);
        }
      };
      apply();
      if (pending) {
        document.addEventListener("visibilitychange", apply);
        document.addEventListener("focusout", () => window.setTimeout(apply, 400));
        window.dispatchEvent(
          new CustomEvent("swatch-toast", {
            detail: { message: i18n.t("Доступно обновление. Применится, когда закончите ввод"), kind: "info" },
          }),
        );
      }
    },
    onOfflineReady() {
      window.dispatchEvent(
        new CustomEvent("swatch-toast", {
          detail: { message: i18n.t("Приложение готово к работе офлайн"), kind: "success" },
        }),
      );
    },
  });
}
