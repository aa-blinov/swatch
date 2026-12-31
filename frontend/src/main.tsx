import "./styles/fonts.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import { prefetchRoute, router } from "./app/router";
import { get } from "./lib/api";
import { offerUpdate } from "./lib/appUpdate";
import i18n from "./lib/i18n";
import { initKeyboard } from "./lib/keyboard";
import { queryClient } from "./lib/query-client";
import { keepQueryCache, restoreQueryCache } from "./lib/queryCache";
import "./styles/base.css";
import { initExternalLinks } from "./platform";
import { AppThemeProvider } from "./theme/ThemeProvider";

// Параллельный старт запросов ещё до первого рендера React (убирает auth -> data waterfall).
const hasSessionHint = /(?:^|;\s*)swatch_csrf=/.test(document.cookie);
const initialPath = window.location.pathname;
if (hasSessionHint) restoreQueryCache(queryClient);
keepQueryCache(queryClient);
if (hasSessionHint && initialPath !== "/login") {
  void queryClient.prefetchQuery({
    queryKey: ["me"],
    queryFn: () => get("/api/v1/auth/me"),
    staleTime: 5 * 60_000,
  });
  if (initialPath === "/") {
    prefetchRoute("/");
    void queryClient.prefetchQuery({
      queryKey: ["categories"],
      queryFn: () => get("/api/v1/categories"),
      staleTime: 60_000,
    });
  } else if (
    initialPath === "/collections" ||
    initialPath === "/projects" ||
    initialPath === "/orders" ||
    initialPath === "/profile"
  ) {
    prefetchRoute(initialPath);
  }
} else if (!hasSessionHint) {
  void queryClient.prefetchQuery({
    queryKey: ["auth-state"],
    queryFn: () => get("/api/v1/auth/state"),
    staleTime: 60_000,
  });
}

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

initKeyboard();
initExternalLinks();
// Незагруженное фото (нет сети) прячем: иначе iPhone рисует значок битой картинки с подписью поверх карточки
for (const type of ["error", "load"]) {
  document.addEventListener(
    type,
    (e) => {
      if (e.target instanceof HTMLImageElement) e.target.style.visibility = type === "error" ? "hidden" : "";
    },
    true,
  );
}

// Ждём шрифт под заставкой, иначе первый кадр рисуется запасным и текст перескакивает. Без сети не дольше 400 мс
const fontsReady = Promise.all([400, 500, 700].map((w) => document.fonts.load(`${w} 16px Roboto`, "Аa")));
const fonts = Promise.race([fontsReady.catch(() => {}), new Promise((done) => setTimeout(done, 400))]);
// Экран готовим до первой отрисовки: иначе между заставкой и им мелькает пустой кадр
void Promise.all([fonts, router.load().catch(() => {})]).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppThemeProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </AppThemeProvider>
    </StrictMode>,
  );
});

if ("serviceWorker" in navigator) {
  let offered = false;
  const offer = () => {
    if (offered) return;
    offered = true;
    offerUpdate(() => {
      navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
      void navigator.serviceWorker.getRegistration().then((reg) => reg?.waiting?.postMessage({ type: "SKIP_WAITING" }));
    });
  };
  // На запуске ждём 3 с: раньше плашку ещё некому показать
  const offerWhenShown = () => window.setTimeout(offer, Math.max(0, 3000 - performance.now()));
  // Берём регистрацию сами: если новая версия скачана до запуска, register() в WebKit не отвечает
  const check = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg?.waiting) offerWhenShown();
    await reg?.update().catch(() => {});
  };
  window.setTimeout(check, 3000);
  window.setInterval(check, 60 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void check();
  });
  registerSW({
    immediate: true,
    onNeedRefresh: offerWhenShown,
    onOfflineReady() {
      window.dispatchEvent(
        new CustomEvent("swatch-toast", {
          detail: { message: i18n.t("Приложение готово к работе офлайн"), kind: "success" },
        }),
      );
    },
  });
}
