import { dehydrate, hydrate, type Query, type QueryClient } from "@tanstack/react-query";

/**
 * Последние увиденные списки между запусками: экран открывается сразу с ними, свежее приходит следом.
 * Таймер сюда не входит: старое время показывать нельзя.
 */
const KEY = "swatch.query-cache";
const MAX_AGE = 7 * 24 * 3600_000;
// В сборке адрес модуля содержит хэш: после обновления приложения старый формат данных не прочитается
const BUILD = import.meta.url;
const KEEP = new Set([
  '["me"]',
  '["categories"]',
  '["materials","page_size=48&sort=created_desc"]',
  '["projects","","",false]',
  '["orders","","","","deadline"]',
  '["orders","summary"]',
  '["shopping","summary"]',
  '["collections"]',
  '["collections-feed","",""]',
  '["analytics","/api/v1/analytics?period=month"]',
]);

const kept = (query: Query) => query.state.data !== undefined && KEEP.has(JSON.stringify(query.queryKey));

export function saveQueryCache(qc: QueryClient) {
  try {
    if (!qc.getQueryData(["me"])) {
      localStorage.removeItem(KEY);
      return;
    }
    const state = dehydrate(qc, { shouldDehydrateQuery: kept, shouldDehydrateMutation: () => false });
    const queries = state.queries.map((q) => {
      const data = q.state.data as { pages?: unknown[]; pageParams?: unknown[] } | undefined;
      // У бесконечных лент храним только первую страницу
      const trimmed = data?.pages
        ? { ...data, pages: data.pages.slice(0, 1), pageParams: data.pageParams?.slice(0, 1) }
        : data;
      return {
        queryKey: q.queryKey,
        queryHash: q.queryHash,
        state: { ...q.state, data: trimmed, status: "success", error: null, fetchStatus: "idle", isInvalidated: false },
      };
    });
    localStorage.setItem(KEY, JSON.stringify({ build: BUILD, queries }));
  } catch {
    // Не хватило места или хранилище закрыто: просто откроемся с пустого экрана
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* noop */
    }
  }
}

export function restoreQueryCache(qc: QueryClient) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!saved || saved.build !== BUILD) return;
    const fresh = saved.queries
      .filter((q: { state: { dataUpdatedAt: number } }) => Date.now() - q.state.dataUpdatedAt < MAX_AGE)
      .map((q: { state: Record<string, unknown> }) => ({
        ...q,
        // Показываем сразу кэш с диска, но на свежем запуске всегда подтягиваем актуальное с сервера
        state: { ...q.state, isInvalidated: true },
      }));
    hydrate(qc, { queries: fresh, mutations: [] });
  } catch {
    /* повреждённую запись перезапишет следующее сохранение */
  }
}

export function keepQueryCache(qc: QueryClient) {
  let timer = 0;
  const flush = () => {
    window.clearTimeout(timer);
    timer = 0;
    saveQueryCache(qc);
  };
  qc.getQueryCache().subscribe((event) => {
    if (event.type === "removed" && event.query.queryKey[0] === "me") flush();
    else if (event.type === "updated" && event.action.type === "success" && !timer && kept(event.query)) {
      timer = window.setTimeout(flush, 1500);
    }
  });
  // iOS выгружает приложение без предупреждения, поэтому дописываем при сворачивании
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && timer) flush();
  });
}
