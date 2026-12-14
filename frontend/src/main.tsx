import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import i18n from "./lib/i18n";

import { router } from "./app/router";
import "./styles/index.css";
import { installRipple } from "./lib/ripple";

installRipple();

// Любой непойманный промис мутации получает error-toast, а не тихий сбой в консоли.
window.addEventListener("unhandledrejection", (event) => {
  const message = event.reason instanceof Error ? event.reason.message : "";
  if (!message) return;
  event.preventDefault();
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: { message, kind: "error" } }));
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30000, refetchOnWindowFocus: true } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);

if ("serviceWorker" in navigator) {
  registerSW({
    immediate: true,
    onNeedRefresh() {
      // Prompt-режим: пользователь обновит страницу сам, когда закончит работу.
      window.dispatchEvent(new CustomEvent("swatch-toast", {
        detail: { message: i18n.t("Доступно обновление. Перезагрузите страницу"), kind: "info" },
      }));
    },
    onOfflineReady() {
      window.dispatchEvent(new CustomEvent("swatch-toast", {
        detail: { message: i18n.t("Приложение готово к работе офлайн"), kind: "success" },
      }));
    },
  });
}
