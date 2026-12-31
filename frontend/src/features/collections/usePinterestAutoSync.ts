import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { get, post } from "../../lib/api";
import type { PinterestStatusResponse } from "./PinterestIntegrationPanel";

const CHECK_EVERY_MS = 3 * 60_000;
// Чуть меньше шага проверки, чтобы не пропускать каждую вторую
const STALE_MS = 2.5 * 60_000;
let lastRequestMs = 0;

/** Пока «Идеи» на экране, сверяет доски раз в 3 минуты и показывает новые пины. В свёрнутом приложении молчит. */
export function usePinterestAutoSync() {
  const qc = useQueryClient();
  const { data, dataUpdatedAt } = useQuery({
    queryKey: ["pinterest-status"],
    queryFn: () => get<PinterestStatusResponse>("/api/v1/pinterest/status"),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: (q) => (q.state.data?.links?.some((lk) => lk.sync_in_progress) ? 3000 : CHECK_EVERY_MS),
  });
  const links = data?.links || [];

  // Меняется, только когда сверка принесла новые пины, поэтому впустую ленту не перечитываем
  const newPins = data && links.filter((lk) => lk.last_sync_count > 0).map((lk) => lk.id + lk.last_synced_at).join();
  const seenRef = useRef(newPins);
  useEffect(() => {
    if (seenRef.current !== undefined && newPins && seenRef.current !== newPins) {
      for (const key of ["collections", "collections-feed", "collection"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    }
    seenRef.current = newPins;
  }, [newPins, qc]);

  useEffect(() => {
    const now = Date.now();
    const stale = data?.links?.some(
      (lk) =>
        lk.auto_sync &&
        !lk.collection_archived &&
        (!lk.last_synced_at || now - Date.parse(lk.last_synced_at) > STALE_MS),
    );
    if (!stale || document.hidden || now - lastRequestMs < STALE_MS) return;
    lastRequestMs = now;
    void post<{ queued?: number; added?: number }>("/api/v1/pinterest/sync-all", { force: false, background: true })
      .then((res) => {
        if (res?.queued || res?.added) void qc.invalidateQueries({ queryKey: ["pinterest-status"] });
      })
      .catch(() => {});
  }, [data, dataUpdatedAt, qc]);

  return {
    linkedBoardsCount: links.length,
    syncingBoardsCount: links.filter((lk) => lk.sync_in_progress).length,
    // Обычная сверка идёт молча, полосу загрузки показываем только при первой загрузке доски
    firstImport: links.some((lk) => lk.sync_in_progress && !lk.last_synced_at),
  };
}
