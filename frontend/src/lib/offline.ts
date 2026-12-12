import Dexie, { type Table } from "dexie";

import { api, ApiError } from "./api";
import type { TimerSnapshot } from "./timer";

interface OutboxRow {
  id: string;
  type: "timer_start" | "timer_pause" | "timer_resume" | "timer_complete";
  payload: Record<string, unknown>;
  created_at: number;
}

interface LocalTimerRow {
  key: string;
  value: TimerSnapshot;
}

class SwatchDb extends Dexie {
  outbox!: Table<OutboxRow, string>;
  localTimer!: Table<LocalTimerRow, string>;
  constructor() {
    super("swatch");
    this.version(1).stores({ outbox: "id,created_at", localTimer: "key" });
  }
}

export const db = new SwatchDb();

export async function saveLocalTimer(s: TimerSnapshot | null) {
  if (s) await db.localTimer.put({ key: "active", value: s });
  else await db.localTimer.delete("active");
}

export async function loadLocalTimer(): Promise<TimerSnapshot | null> {
  const row = await db.localTimer.get("active");
  return row?.value ?? null;
}

export async function queueTimerAction(type: OutboxRow["type"], payload: Record<string, unknown>) {
  await db.outbox.add({
    id: crypto.randomUUID(), type, payload, created_at: Date.now(),
  });
}

/**
 * Синхронизация офлайн-действий таймера при появлении сети.
 * Idempotent: серверные ошибки валидации не останавливают остальные действия,
 * а повторяемая отправка start при уже активной сессии игнорируется.
 */
export async function syncOutbox(): Promise<boolean> {
  const rows = await db.outbox.orderBy("created_at").toArray();
  if (!rows.length) return true;
  const idMap = new Map<string, string>();
  for (const row of rows) {
    try {
      if (row.type === "timer_start") {
        const s = await api<TimerSnapshot>("/api/v1/work-sessions/start", {
          method: "POST", body: JSON.stringify(row.payload),
        });
        const localId = String(row.payload.__local_id || "");
        if (localId) idMap.set(localId, s.id);
      } else {
        const sid = String(row.payload.session_id || "");
        const realId = idMap.get(sid) || sid;
        const action = row.type.replace("timer_", "");
        await api(`/api/v1/work-sessions/${realId}/${action}`, { method: "POST" });
      }
      await db.outbox.delete(row.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return false; // ещё офлайн
      if (e instanceof ApiError && e.code === "active_session_exists") {
        await db.outbox.delete(row.id);
        continue;
      }
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        await db.outbox.delete(row.id); // битое действие не блокирует очередь
        continue;
      }
      return false;
    }
  }
  await saveLocalTimer(null);
  return true;
}
