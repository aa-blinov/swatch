/**
 * Черновики форм на устройстве. Поля лежат отдельными записями [форма, поле]:
 * иначе каждая буква переписывала бы и приложенные фото.
 */
const STORE = "fields";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("indexedDB unavailable"));
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("swatch-drafts", 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      // iOS может закрыть базу у свёрнутого приложения: в следующий раз откроем заново
      req.result.onclose = () => (dbPromise = null);
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

const range = (key: string) => IDBKeyRange.bound([key], [key, []]);

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/**
 * Файлы храним байтами. Safari отдаёт из базы File, который ссылается на файл внутри неё:
 * стоит перезаписать или удалить черновик, и загрузка такого фото падает.
 */
interface PackedFile {
  packedFile: ArrayBuffer;
  name: string;
  type: string;
}

const mapValues = (o: object, fn: (v: unknown) => unknown) => Object.entries(o).map(([k, v]) => [k, fn(v)] as const);

export async function pack(v: unknown): Promise<unknown> {
  if (v instanceof File) return { packedFile: await v.arrayBuffer(), name: v.name, type: v.type } satisfies PackedFile;
  if (Array.isArray(v)) return Promise.all(v.map(pack));
  if (v && typeof v === "object") {
    return Object.fromEntries(await Promise.all(mapValues(v, pack).map(async ([k, p]) => [k, await p])));
  }
  return v;
}

export function unpack(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unpack);
  if (v && typeof v === "object") {
    if ("packedFile" in v) {
      const f = v as PackedFile;
      return new File([f.packedFile], f.name, { type: f.type });
    }
    return Object.fromEntries(mapValues(v, unpack));
  }
  return v;
}

// Строго по очереди: файл читается не сразу, и его запись не должна обогнать удаление черновика
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const next = queue.then(op);
  queue = next.catch(() => undefined);
  return next;
}

export const loadDraft = (key: string): Promise<Record<string, unknown> | null> =>
  enqueue(async () => {
    const rows = await run<{ field: string; value: unknown; at: number }[]>("readonly", (s) => s.getAll(range(key)));
    if (!rows.length) return null;
    if (Date.now() - Math.max(...rows.map((r) => r.at)) > MAX_AGE_MS) {
      await run("readwrite", (s) => s.delete(range(key)));
      return null;
    }
    return Object.fromEntries(rows.map((r) => [r.field, unpack(r.value)]));
  });

export const saveDraftField = (key: string, field: string, value: unknown) =>
  enqueue(async () => {
    const packed = await pack(value);
    await run("readwrite", (s) => s.put({ field, value: packed, at: Date.now() }, [key, field]));
  });

export const removeDraft = (key: string) => enqueue(() => run("readwrite", (s) => s.delete(range(key))));

export const clearDrafts = () => enqueue(() => run("readwrite", (s) => s.clear()));
