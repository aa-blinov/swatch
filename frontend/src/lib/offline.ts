import { api, ApiError, normalizeDecimals, once } from "./api";
import { toast } from "./hooks";
import i18n from "./i18n";
import { holdKey, needsKey, releaseKey, signature } from "./idempotency";
import { queryClient } from "./query-client";
import type { TimerSnapshot } from "./timer";

interface OutboxRow {
  id: string;
  type: "timer_start" | "timer_pause" | "timer_resume" | "timer_complete";
  payload: Record<string, unknown>;
  created_at: number;
  /** Чья запись: на одном телефоне могут входить в разные мастерские */
  owner?: string;
}

export interface QueuedMutation {
  id: string;
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  label: string;
  created_at: number;
  status: "pending" | "conflict";
  owner?: string;
  /** Ключ первой попытки: она могла дойти до сервера */
  idempotencyKey?: string;
  errorMessage?: string;
}

export interface SyncQueueResult {
  synced: number;
  conflicts: number;
  remaining: number;
}

const DB_NAME = "swatch";
const DB_VERSION = 2;
const STORE_OUTBOX = "outbox";
const STORE_TIMER = "localTimer";
const STORE_MUTATIONS = "mutationQueue";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("indexedDB unavailable"));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE_OUTBOX)) {
        const store = database.createObjectStore(STORE_OUTBOX, { keyPath: "id" });
        store.createIndex("created_at", "created_at", { unique: false });
      }
      if (!database.objectStoreNames.contains(STORE_TIMER)) {
        database.createObjectStore(STORE_TIMER, { keyPath: "key" });
      }
      if (!database.objectStoreNames.contains(STORE_MUTATIONS)) {
        const store = database.createObjectStore(STORE_MUTATIONS, { keyPath: "id" });
        store.createIndex("created_at", "created_at", { unique: false });
      }
    };
    req.onsuccess = () => {
      // iOS может закрыть базу у свёрнутого приложения: в следующий раз откроем заново
      req.result.onclose = () => (dbPromise = null);
      resolve(req.result);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error("indexedDB open failed"));
    };
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("indexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("indexedDB tx failed"));
    tx.onabort = () => reject(tx.error || new Error("indexedDB tx aborted"));
  });
}

const currentOwner = () => queryClient.getQueryData<{ id?: string }>(["me"])?.id;
const isMine = (row: { owner?: string }) => !row.owner || row.owner === currentOwner();

/** Перед отправкой спрашиваем сервер, кто вошёл: в соседней вкладке могли войти в другую мастерскую. */
async function ownerConfirmed(): Promise<boolean> {
  const me = await api<{ id: string }>("/api/v1/auth/me").catch(() => null);
  return !!me && me.id === currentOwner();
}

/** Запись ещё может пройти: нет связи, сессия кончилась, сервер занят. Из очереди не убираем. */
const isTemporary = (e: unknown) =>
  !(e instanceof ApiError) ||
  e.status === 0 ||
  e.status >= 500 ||
  [401, 408, 425, 429].includes(e.status) ||
  e.code === "csrf_failed";

let lastStamp = 0;
/** Время записи в очереди. Всегда растёт, иначе две записи одной миллисекунды поменялись бы местами. */
const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));

function emitQueueChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("swatch-offline-queue-change"));
  }
}

export async function saveLocalTimer(s: TimerSnapshot | null) {
  const database = await openDb();
  const tx = database.transaction(STORE_TIMER, "readwrite");
  const store = tx.objectStore(STORE_TIMER);
  const key = currentOwner() ?? "active";
  if (s) store.put({ key, value: s });
  else store.delete(key);
  await txDone(tx);
}

export async function loadLocalTimer(): Promise<TimerSnapshot | null> {
  const database = await openDb();
  const tx = database.transaction(STORE_TIMER, "readonly");
  const row = await reqToPromise<{ key: string; value: TimerSnapshot } | undefined>(
    tx.objectStore(STORE_TIMER).get(currentOwner() ?? "active"),
  );
  return row?.value ?? null;
}

export async function pendingOutboxCount(): Promise<number> {
  try {
    return (await listOutboxRows()).length;
  } catch {
    return 0;
  }
}

export async function queueTimerAction(type: OutboxRow["type"], payload: Record<string, unknown>) {
  const database = await openDb();
  const tx = database.transaction(STORE_OUTBOX, "readwrite");
  tx.objectStore(STORE_OUTBOX).add({
    id: crypto.randomUUID(),
    type,
    payload,
    created_at: stamp(),
    owner: currentOwner(),
  } satisfies OutboxRow);
  await txDone(tx);
}

let inFlight: Promise<boolean> | null = null;

/** Строго как нажимали: вторая офлайн-сессия стартует только после завершения первой. */
export const orderRows = (rows: OutboxRow[]): OutboxRow[] => [...rows].sort((a, b) => a.created_at - b.created_at);

export function syncOutbox(): Promise<boolean> {
  if (inFlight) return inFlight;
  inFlight = runSyncOutbox().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function listOutboxRows(): Promise<OutboxRow[]> {
  const database = await openDb();
  const tx = database.transaction(STORE_OUTBOX, "readonly");
  const idx = tx.objectStore(STORE_OUTBOX).index("created_at");
  return (await reqToPromise<OutboxRow[]>(idx.getAll())).filter(isMine);
}

async function deleteOutboxRow(id: string): Promise<void> {
  const database = await openDb();
  const tx = database.transaction(STORE_OUTBOX, "readwrite");
  tx.objectStore(STORE_OUTBOX).delete(id);
  await txDone(tx);
}

// Номер сессии, выданный телефоном, и настоящий с сервера. Экран может ещё держать временный после отправки старта
const realSessionIds = new Map<string, string>();
export const resolveSessionId = (id: string) => realSessionIds.get(id) || id;

/** Старт дошёл: оставшиеся в очереди действия переводим на настоящий номер, иначе после перезапуска они его не найдут. */
async function adoptSessionId(localId: string, realId: string): Promise<void> {
  realSessionIds.set(localId, realId);
  const rows = (await listOutboxRows()).filter((r) => r.payload.session_id === localId);
  if (!rows.length) return;
  const database = await openDb();
  const tx = database.transaction(STORE_OUTBOX, "readwrite");
  for (const r of rows) tx.objectStore(STORE_OUTBOX).put({ ...r, payload: { ...r.payload, session_id: realId } });
  await txDone(tx);
}

async function runSyncOutbox(): Promise<boolean> {
  if ((await pendingOutboxCount()) > 0 && !(await ownerConfirmed())) return false;
  // Пока шла отправка, в очередь могли добавить ещё действие
  for (;;) {
    const rows = orderRows(await listOutboxRows());
    if (!rows.length) break;
    for (const row of rows) {
      try {
        if (row.type === "timer_start") {
          const s = await api<TimerSnapshot>("/api/v1/work-sessions/start", {
            method: "POST",
            body: JSON.stringify(row.payload),
            silent: true,
            idempotencyKey: String(row.payload.__local_id || row.id),
          });
          const localId = String(row.payload.__local_id || "");
          if (localId) await adoptSessionId(localId, s.id);
        } else {
          const realId = resolveSessionId(String(row.payload.session_id || ""));
          const action = row.type.replace("timer_", "");
          const at = String(row.payload.at || new Date(row.created_at).toISOString());
          await api(`/api/v1/work-sessions/${realId}/${action}`, {
            method: "POST",
            body: JSON.stringify({ at }),
            silent: true,
          });
        }
        await deleteOutboxRow(row.id);
      } catch (e) {
        if (isTemporary(e)) return false;
        await deleteOutboxRow(row.id);
        // Отказ на паузу и завершение обычно значит, что они уже дошли. Непринятый старт это потерянная работа
        if (row.type === "timer_start") {
          toast(i18n.t("Таймер, запущенный без сети, не сохранился: {{reason}}", { reason: (e as Error).message }), "error");
        }
      }
    }
  }
  await saveLocalTimer(null);
  return true;
}

/* ---------------- Офлайн-очередь мутаций (покупки, резервы, списания, оплаты) ---------------- */

export async function enqueueMutation(
  entry: Omit<QueuedMutation, "id" | "created_at" | "status">,
): Promise<QueuedMutation> {
  const row: QueuedMutation = {
    id: crypto.randomUUID(),
    method: entry.method,
    path: entry.path,
    body: entry.body,
    label: entry.label,
    idempotencyKey: entry.idempotencyKey,
    created_at: stamp(),
    owner: currentOwner(),
    status: "pending",
  };
  const database = await openDb();
  const tx = database.transaction(STORE_MUTATIONS, "readwrite");
  tx.objectStore(STORE_MUTATIONS).add(row);
  await txDone(tx);
  emitQueueChange();
  return row;
}

export async function listQueuedMutations(): Promise<QueuedMutation[]> {
  try {
    const database = await openDb();
    const tx = database.transaction(STORE_MUTATIONS, "readonly");
    const idx = tx.objectStore(STORE_MUTATIONS).index("created_at");
    const rows = await reqToPromise<QueuedMutation[]>(idx.getAll());
    return rows.filter(isMine).sort((a, b) => a.created_at - b.created_at);
  } catch {
    return [];
  }
}

export async function pendingMutationsCount(): Promise<{ total: number; conflicts: number }> {
  const rows = await listQueuedMutations();
  return {
    total: rows.length,
    conflicts: rows.filter((r) => r.status === "conflict").length,
  };
}

export async function removeQueuedMutation(id: string): Promise<void> {
  const database = await openDb();
  const tx = database.transaction(STORE_MUTATIONS, "readwrite");
  tx.objectStore(STORE_MUTATIONS).delete(id);
  await txDone(tx);
  emitQueueChange();
}

async function putQueuedMutation(row: QueuedMutation): Promise<void> {
  const database = await openDb();
  const tx = database.transaction(STORE_MUTATIONS, "readwrite");
  tx.objectStore(STORE_MUTATIONS).put(row);
  await txDone(tx);
}

/** Чистая функция для обработки FIFO-очереди (тестируется в Vitest без браузерного IndexedDB). */
export async function processMutationQueue(
  rows: QueuedMutation[],
  deps: {
    send: (row: QueuedMutation) => Promise<unknown>;
    remove: (id: string) => Promise<void>;
    markConflict: (row: QueuedMutation, message: string) => Promise<void>;
  },
): Promise<SyncQueueResult> {
  const sorted = [...rows].sort((a, b) => a.created_at - b.created_at);
  let synced = 0;
  let conflicts = 0;
  let stopped = false;

  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    if (row.status === "conflict") {
      conflicts += 1;
      continue;
    }
    try {
      await deps.send(row);
      await deps.remove(row.id);
      synced += 1;
    } catch (e) {
      if (isTemporary(e)) {
        stopped = true;
        break;
      }
      await deps.markConflict(row, (e as Error).message);
      conflicts += 1;
    }
  }
  const remaining = stopped ? sorted.length - synced : conflicts;
  return { synced, conflicts, remaining };
}

let mutationSyncInFlight: Promise<SyncQueueResult> | null = null;

export function syncMutationQueue(includeConflicts = false): Promise<SyncQueueResult> {
  if (mutationSyncInFlight) return mutationSyncInFlight;
  mutationSyncInFlight = (async () => {
    const rows = await listQueuedMutations();
    if (!rows.length) return { synced: 0, conflicts: 0, remaining: 0 };
    if (!(await ownerConfirmed())) return { synced: 0, conflicts: 0, remaining: rows.length };
    const runnable = includeConflicts
      ? rows.map((r) => ({ ...r, status: "pending" as const, errorMessage: undefined }))
      : rows;
    const result = await processMutationQueue(runnable, {
      send: (row) =>
        api(row.path, {
          method: row.method,
          body: row.body !== undefined ? JSON.stringify(row.body) : undefined,
          silent: true,
          idempotencyKey: row.idempotencyKey ?? row.id,
        }),
      remove: async (id) => {
        const database = await openDb();
        const tx = database.transaction(STORE_MUTATIONS, "readwrite");
        tx.objectStore(STORE_MUTATIONS).delete(id);
        await txDone(tx);
      },
      markConflict: async (row, message) => {
        await putQueuedMutation({ ...row, status: "conflict", errorMessage: message });
      },
    });
    if (result.synced > 0 || result.conflicts > 0) emitQueueChange();
    return result;
  })().finally(() => {
    mutationSyncInFlight = null;
  });
  return mutationSyncInFlight;
}

/** Новая правка тех же полей отменяет прежнюю, которая ещё ждёт в очереди: иначе старая ляжет поверх новой. */
export const isSuperseded = (row: QueuedMutation, path: string, body: unknown) =>
  row.method === "PATCH" &&
  row.path === path &&
  Object.keys((row.body as object) ?? {}).every((k) => k in ((body as object) ?? {}));

async function dropSuperseded(path: string, body: unknown) {
  for (const row of await listQueuedMutations()) {
    if (isSuperseded(row, path, body)) await removeQueuedMutation(row.id);
  }
}

/** Выполняет мутацию; при отсутствии сети (ApiError status=0) кладёт в офлайн-очередь и не теряет данные. */
export async function mutateOfflineSafe<T = unknown>(
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  label: string,
): Promise<{ queued: true; data: null } | { queued: false; data: T }> {
  const normalized = body !== undefined ? normalizeDecimals(body) : undefined;
  const json = normalized !== undefined ? JSON.stringify(normalized) : undefined;
  // Отдельный ключ: двойное нажатие без сети не должно дважды попасть в очередь
  return once(`offline-safe ${method}`, path, json, async () => {
    // Сначала то, что накопилось без сети: новое действие может на него опираться
    if ((await listQueuedMutations()).some((r) => r.status === "pending")) await syncMutationQueue().catch(() => null);
    try {
      const data = await api<T>(path, { method, body: json, silent: true });
      if (method === "PATCH") await dropSuperseded(path, normalized);
      return { queued: false as const, data };
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        const sig = signature(path, json);
        const idempotencyKey = needsKey(method, path) ? holdKey(sig) : undefined;
        if (method === "PATCH") await dropSuperseded(path, normalized);
        await enqueueMutation({ method, path, body: normalized, label, idempotencyKey });
        releaseKey(sig);
        return { queued: true as const, data: null };
      }
      throw e;
    }
  });
}
