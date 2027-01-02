import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiError, get } from "../../lib/api";
import { coalesceBootstrap } from "../../lib/bootstrap";
import {
  loadLocalTimer,
  pendingOutboxCount,
  queueTimerAction,
  resolveSessionId,
  saveLocalTimer,
  syncOutbox,
} from "../../lib/offline";
import { useMe } from "../../lib/hooks";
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

type Act = "start" | "pause" | "resume" | "complete";
// Кнопки таймера есть и в шапке, и на изделии: второе нажатие, пока идёт первое, получает его же ответ
let running: { type: Act; result: Promise<TimerSnapshot | null> } | null = null;

export function useActiveSession() {
  const qc = useQueryClient();
  const me = useMe().data;
  const staff = me?.role === "staff";
  const server = useQuery({
    queryKey: ["active-session"],
    queryFn: () =>
      coalesceBootstrap(
        (d) => (d.active_session ?? null) as TimerSnapshot | null,
        () => get<TimerSnapshot | null>("/api/v1/work-sessions/active"),
      ),
    enabled: !staff,
    refetchInterval: 30000,
    retry: false,
  });
  const [local, setLocal] = useState<TimerSnapshot | null>(null);
  const [hasPending, setHasPending] = useState(false);

  const refreshLocalState = useCallback(async () => {
    const [loc, count] = await Promise.all([
      loadLocalTimer().catch(() => null),
      pendingOutboxCount().catch(() => 0),
    ]);
    setLocal(loc);
    setHasPending(count > 0);
  }, []);

  useEffect(() => {
    void refreshLocalState();
  }, [refreshLocalState, me?.id]);

  const flushOutbox = useCallback(async () => {
    let ok = await syncOutbox().catch(() => false);
    // Действие могло встать в очередь, когда предыдущая отправка уже заканчивалась
    if (ok && (await pendingOutboxCount()) > 0) ok = await syncOutbox().catch(() => false);
    if (ok) {
      // Сначала свежее состояние с сервера, потом сброс локального, чтобы таймер не мигал старым
      await qc.refetchQueries({ queryKey: ["active-session"] });
      qc.invalidateQueries({ queryKey: ["project"] });
    }
    window.dispatchEvent(new Event("swatch-timer-local"));
  }, [qc]);

  const syncing = useRef(false);
  useEffect(() => {
    const onOnline = async () => {
      if (syncing.current) return;
      syncing.current = true;
      try {
        if ((await pendingOutboxCount()) > 0) await flushOutbox();
      } finally {
        syncing.current = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void onOnline();
    };
    const onLocalChange = () => {
      void refreshLocalState();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("swatch-timer-local", onLocalChange);
    void onOnline();
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("swatch-timer-local", onLocalChange);
    };
    // Удачный ответ сервера раз в 30 секунд тоже повод отправить очередь: событие online бывает не всегда
  }, [flushOutbox, refreshLocalState, server.dataUpdatedAt, me?.id]);

  // Если есть неподтверждённые офлайн-действия в очереди — локальное состояние приоритетнее
  // закешированного ответа сервера, чтобы пауза/продолжение/стоп обновляли UI мгновенно.
  const session: TimerSnapshot | null = hasPending
    ? local
    : server.isSuccess
      ? server.data ?? null
      : local;

  const perform = useCallback(
    async (
      type: Act,
      payload: Record<string, unknown>,
      optimistic: TimerSnapshot | null,
    ): Promise<TimerSnapshot | null> => {
      const stamped = { ...payload, at: String(payload.at || new Date().toISOString()) };
      const enqueue = async () => {
        await queueTimerAction(`timer_${type}` as never, stamped);
        await saveLocalTimer(optimistic);
        setLocal(optimistic);
        setHasPending(true);
        window.dispatchEvent(new Event("swatch-timer-local"));
      };
      // Впереди есть неотправленное: встаём за ним, иначе сервер получит паузу раньше старта
      if ((await pendingOutboxCount()) > 0) {
        await enqueue();
        await flushOutbox();
        return optimistic;
      }
      try {
        let result: TimerSnapshot | null = null;
        if (type === "start") {
          result = await api<TimerSnapshot>("/api/v1/work-sessions/start", {
            method: "POST",
            body: JSON.stringify(stamped),
            silent: true,
            // Тот же ключ уйдёт из офлайн-очереди, если ответ не дойдёт
            idempotencyKey: payload.__local_id ? String(payload.__local_id) : undefined,
          });
        } else {
          result = await api<TimerSnapshot>(`/api/v1/work-sessions/${resolveSessionId(String(payload.session_id))}/${type}`, {
            method: "POST",
            body: JSON.stringify({ at: stamped.at }),
            silent: true,
          });
        }
        if (type === "complete") {
          await saveLocalTimer(null);
          setLocal(null);
        } else if (result) {
          await saveLocalTimer(result);
          setLocal(result);
        }
        setHasPending(false);
        window.dispatchEvent(new Event("swatch-timer-local"));
        qc.invalidateQueries({ queryKey: ["active-session"] });
        qc.invalidateQueries({ queryKey: ["project"] });
        qc.invalidateQueries({ queryKey: ["projects"] });
        return result;
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) {
          await enqueue();
          return optimistic;
        }
        throw e;
      }
    },
    [qc, flushOutbox],
  );

  const act = useCallback<typeof perform>(
    async (type, payload, optimistic) => {
      if (running?.type === type) return running.result;
      await running?.result.catch(() => null);
      const mine = { type, result: perform(type, payload, optimistic) };
      running = mine;
      return mine.result.finally(() => {
        if (running === mine) running = null;
      });
    },
    [perform],
  );

  return { session, server, act, localPending: hasPending };
}

export function sessionElapsed(s: TimerSnapshot, nowMs: number): number {
  return elapsedSeconds(s, nowMs);
}
