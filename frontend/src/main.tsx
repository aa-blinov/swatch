import "./styles/fonts.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { prefetchRoute, preloadRouteChunk, router } from "./app/router";
import { get } from "./lib/api";
import { offerUpdate } from "./lib/appUpdate";
import { startBootstrap } from "./lib/bootstrap";
import { hasDraft } from "./lib/draftGuard";
import i18n from "./lib/i18n";
import { initKeyboard } from "./lib/keyboard";
import { queryClient } from "./lib/query-client";
import { refreshAfterLeaveDelete } from "./lib/useUndoDelete";
import { keepQueryCache, restoreQueryCache } from "./lib/queryCache";
import "./styles/base.css";
import { initExternalLinks } from "./platform";
import { AppThemeProvider } from "./theme/ThemeProvider";

// Параллельный старт запросов ещё до первого рендера React (убирает auth -> data waterfall).
const hasSessionHint = /(?:^|;\s*)swatch_csrf=/.test(document.cookie);
const initialPath = window.location.pathname;
if (hasSessionHint) restoreQueryCache(queryClient);
keepQueryCache(queryClient);
refreshAfterLeaveDelete(() => void queryClient.invalidateQueries());
if (hasSessionHint && initialPath !== "/login") {
  const initialSearch = new URLSearchParams(window.location.search);
  void startBootstrap(queryClient, initialPath === "/").catch(() => {});
  const matMatch = initialPath.match(/^\/materials\/([^/]+)$/);
  const projMatch = initialPath.match(/^\/projects\/([^/]+)$/);
  const colMatch = initialPath.match(/^\/collections\/([^/]+)$/);
  if (initialPath === "/") {
    preloadRouteChunk("/");
  } else if (matMatch) {
    prefetchRoute("/materials/$id");
    void queryClient.prefetchQuery({
      queryKey: ["material", matMatch[1]],
      queryFn: () => get(`/api/v1/materials/${matMatch[1]}`),
      staleTime: 60_000,
    });
  } else if (projMatch) {
    prefetchRoute("/projects/$id");
    void queryClient.prefetchQuery({
      queryKey: ["project", projMatch[1]],
      queryFn: () => get(`/api/v1/projects/${projMatch[1]}`),
      staleTime: 60_000,
    });
  } else if (colMatch) {
    prefetchRoute("/collections/$id");
    void queryClient.prefetchQuery({
      queryKey: ["collection", colMatch[1]],
      queryFn: () => get(`/api/v1/collections/${colMatch[1]}`),
      staleTime: 60_000,
    });
  } else if (initialPath === "/projects" && initialSearch.get("tab") === "orders") {
    prefetchRoute("/orders");
  } else if (
    initialPath === "/collections" ||
    initialPath === "/projects" ||
    initialPath === "/orders" ||
    initialPath === "/profile"
  ) {
    prefetchRoute(initialPath);
  }
} else if (!hasSessionHint) {
  prefetchRoute("/login");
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
  window.dispatchEvent(new CustomEvent("swatch-toast", {
    // Текст TypeError технический и по-английски («Load failed»), человеку его не показываем
    detail: { message: reason instanceof TypeError ? i18n.t("common.error") : message, kind: "error" },
  }));
});

// Уход со страницы обрывает фоновую догрузку кода. Перезагрузка в этот миг отменила бы сам переход
let leavingAt = -Infinity;
window.addEventListener("beforeunload", () => {
  leavingAt = performance.now();
});
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  // На iPhone beforeunload не приходит, поэтому ещё и ждём: начатый переход за это время уведёт страницу
  window.setTimeout(() => {
    if (performance.now() - leavingAt < 10000) return;
    try {
      if (sessionStorage.getItem("swatch-chunk-reload")) return;
      sessionStorage.setItem("swatch-chunk-reload", "1");
      window.setTimeout(() => sessionStorage.removeItem("swatch-chunk-reload"), 15000);
    } catch {
      /* noop */
    }
    window.location.reload();
  }, 300);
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

// Ждём только базовое начертание активного языка и не дольше 120 мс — остальные подгружаются фоном
const fontSample = i18n.language === "en" ? "A" : "А";
const fontSpec = "400 16px Roboto";
const fonts =
  typeof document.fonts?.check === "function" && document.fonts.check(fontSpec, fontSample)
    ? Promise.resolve()
    : Promise.race([
        document.fonts?.load(fontSpec, fontSample).catch(() => {}) ?? Promise.resolve(),
        new Promise((done) => setTimeout(done, 120)),
      ]);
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
  const sw = navigator.serviceWorker;
  let accepted = false;
  let offered = false;
  const offer = () => {
    if (offered) return;
    offered = true;
    offerUpdate(() => {
      accepted = true;
      void sw.getRegistration().then((reg) => reg?.waiting?.postMessage({ type: "SKIP_WAITING" }));
    });
  };
  // На запуске ждём 3 с: раньше плашку ещё некому показать
  const offerWhenShown = () => window.setTimeout(offer, Math.max(0, 3000 - performance.now()));
  // Берём регистрацию сами: если новая версия скачана до запуска, register() в WebKit не отвечает
  const check = async () => {
    const reg = await sw.getRegistration();
    if (!reg) return;
    if (reg.waiting) offerWhenShown();
    await reg.update().catch(() => {});
    const next = reg.installing;
    next?.addEventListener("statechange", () => {
      if (next.state === "installed" && sw.controller) offerWhenShown();
    });
  };
  if (sw.controller) {
    // Обновить могли и в соседней вкладке: с несохранённым текстом сами не перезагружаемся, а предлагаем
    sw.addEventListener("controllerchange", () => {
      if (accepted || !hasDraft()) window.location.reload();
      else offerUpdate(() => window.location.reload());
    });
  } else {
    void sw.ready.then(() =>
      window.dispatchEvent(
        new CustomEvent("swatch-toast", {
          detail: { message: i18n.t("Приложение готово к работе офлайн"), kind: "success" },
        }),
      ),
    );
  }
  window.setTimeout(check, 3000);
  window.setInterval(check, 60 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void check();
  });
  // Первую установку не начинаем сразу: если уйти со страницы посреди неё, WebKit бросает её навсегда недоделанной
  if (import.meta.env.PROD) window.setTimeout(() => void sw.register("/sw.js").catch(() => {}), sw.controller ? 0 : 2000);
}
