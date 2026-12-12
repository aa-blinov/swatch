import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { api, ApiError, get } from "../../lib/api";
import { loadLocalTimer, queueTimerAction, saveLocalTimer, syncOutbox } from "../../lib/offline";
import { elapsedSeconds, type TimerSnapshot } from "../../lib/timer";

export function useNowTicking(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function useActiveSession() {
  const qc = useQueryClient();
  const server = useQuery({
    queryKey: ["active-session"],
    queryFn: () => get<TimerSnapshot | null>("/api/v1/work-sessions/active"),
    refetchInterval: 30000,
    retry: false,
  });
  const [local, setLocal] = useState<TimerSnapshot | null>(null);

  useEffect(() => {
    loadLocalTimer().then(setLocal).catch(() => setLocal(null));
  }, []);

  useEffect(() => {
    const onOnline = async () => {
      const ok = await syncOutbox().catch(() => false);
      if (ok) {
        setLocal(null);
        qc.invalidateQueries({ queryKey: ["active-session"] });
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void onOnline();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    void onOnline();
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [qc]);

  const session: TimerSnapshot | null = server.data ?? (server.isError ? local : local);

  const act = useCallback(async (
    type: "start" | "pause" | "resume" | "complete",
    payload: Record<string, unknown>,
    optimistic: TimerSnapshot | null,
  ) => {
    try {
      let result: TimerSnapshot | null = null;
      if (type === "start") {
        result = await api<TimerSnapshot>("/api/v1/work-sessions/start", {
          method: "POST", body: JSON.stringify(payload),
        });
      } else {
        result = await api<TimerSnapshot>(`/api/v1/work-sessions/${payload.session_id}/${type}`, { method: "POST" });
      }
      if (type === "complete") {
        await saveLocalTimer(null);
        setLocal(null);
      } else if (result) {
        await saveLocalTimer(result);
        setLocal(result);
      }
      qc.invalidateQueries({ queryKey: ["active-session"] });
      qc.invalidateQueries({ queryKey: ["project"] });
      return result;
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        // Офлайн: действие в outbox (Dexie), UI продолжает работать локально.
        await queueTimerAction(`timer_${type}` as never, payload);
        if (optimistic) {
          await saveLocalTimer(optimistic);
          setLocal(optimistic);
        } else {
          await saveLocalTimer(null);
          setLocal(null);
        }
        return optimistic;
      }
      throw e;
    }
  }, [qc]);

  return { session, server, act, localPending: !!local && !server.data };
}

export function sessionElapsed(s: TimerSnapshot, nowMs: number): number {
  return elapsedSeconds(s, nowMs);
}
