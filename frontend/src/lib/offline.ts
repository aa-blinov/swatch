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

// StrictMode монтирует хуки дважды: без общего замка два слушателя 'online'
// отправляли одну и ту же очередь параллельно (тройные complete и 409 на start).
let inFlight: Promise<boolean> | null = null;

type SortedRow = { row: OutboxRow; phase: number; order: number };

/**
 * Порядок фаз зависит от того, какой id несёт complete:
 * - complete реальной сессии должен уйти до start, иначе start получит 409;
 * - complete локальной сессии — после start, чтобы locals id успел стать реальным.
 */
export function orderRows(rows: OutboxRow[]): OutboxRow[] {
  const localIds = new Set(rows.filter((r) => r.type === "timer_start")
    .map((r) => String(r.payload.__local_id || "")).filter(Boolean));
  const sorted: SortedRow[] = rows.map((row, order) => {
    const referencesLocal = localIds.has(String(row.payload.session_id || ""));
    let phase: number;
    if (row.type === "timer_start") phase = 1;
    else if (referencesLocal) phase = 2;
    else phase = 0; // действия над реальной сессией до запуска новой
    return { row, phase, order };
  });
  return sorted
    .sort((a, b) => a.phase - b.phase || a.row.created_at - b.row.created_at || a.order - b.order)
    .map((s) => s.row);
}

/**
 * Синхронизация офлайн-действий таймера при появлении сети.
 * Действия над реальной сессией уходят до start, а действия над локальной —
 * после, с подстановкой серверного id из `__local_id`. Idempotent: серверные
 * ошибки валидации не останавливают остальные действия.
 */
export function syncOutbox(): Promise<boolean> {
  if (inFlight) return inFlight;
  inFlight = runSyncOutbox().finally(() => { inFlight = null; });
  return inFlight;
}

async function runSyncOutbox(): Promise<boolean> {
  const rows = orderRows(await db.outbox.orderBy("created_at").toArray());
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
        // Время действия фиксируется в момент офлайн-нажатия, а не в момент синхронизации.
        const at = String(row.payload.at || new Date(row.created_at).toISOString());
        await api(`/api/v1/work-sessions/${realId}/${action}`, {
          method: "POST", body: JSON.stringify({ at }),
        });
      }
      await db.outbox.delete(row.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return false; // ещё офлайн
      // 400/404/409: сессия уже завершена/заменена или активна — не блокируем очередь.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        await db.outbox.delete(row.id);
        continue;
      }
      return false;
    }
  }
  await saveLocalTimer(null);
  return true;
}
