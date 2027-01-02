import { apiUrl, downloadBlob } from "../platform";
import i18n, { translateServer } from "./i18n";
import { holdKey, needsKey, releaseKey, signature } from "./idempotency";
import { shrinkImage } from "./shrinkImage";
import { beginUpload, finishUpload, updateUpload } from "./uploadProgress";

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface ApiRequestInit extends RequestInit {
  silent?: boolean;
  idempotencyKey?: string;
}

function csrfToken(): string {
  const m = document.cookie.match(/(?:^|;\s*)swatch_csrf=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

function notifyError(message: string) {
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: { message, kind: "error" } }));
}

const inFlight = new Map<string, Promise<unknown>>();

/**
 * Повторное нажатие, пока первый запрос ещё идёт, получает его же ответ: на медленной сети второй тап
 * по «Сохранить» иначе создал бы вторую запись. idempotency_key у каждого нажатия свой, поэтому не сравниваем.
 */
export function once<T>(method: string, path: string, body: string | undefined, run: () => Promise<T>): Promise<T> {
  const key = `${method} ${path} ${(body ?? "").replace(/"idempotency_key":"[^"]*"/, "")}`;
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  // «Вкл, выкл, вкл» подряд: третье нажатие не повтор первого, между ними было другое
  if (method.includes("PATCH")) {
    for (const k of inFlight.keys()) if (k.startsWith(`${method} ${path} `)) inFlight.delete(k);
  }
  const started: Promise<T> = run().finally(() => {
    if (inFlight.get(key) === started) inFlight.delete(key);
  });
  inFlight.set(key, started);
  return started;
}

export function api<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const method = (init.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || (init.body && typeof init.body !== "string")) return request<T>(path, init);
  const body = init.body as string | undefined;
  return once(method, path, body, async () => {
    if (init.idempotencyKey || !needsKey(method, path)) return request<T>(path, init);
    const sig = signature(path, body);
    try {
      const data = await request<T>(path, { ...init, idempotencyKey: holdKey(sig) });
      releaseKey(sig);
      return data;
    } catch (e) {
      if (isRejected(e)) releaseKey(sig);
      throw e;
    }
  });
}

/** Сервер точно отказал. При обрыве связи и 5xx неизвестно, сохранилась ли запись. */
const isRejected = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500;

async function request<T>(path: string, init: ApiRequestInit): Promise<T> {
  const { silent = false, idempotencyKey, ...fetchInit } = init;
  const headers = new Headers(fetchInit.headers);
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  if (fetchInit.body && typeof fetchInit.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  const method = (fetchInit.method || "GET").toUpperCase();
  const mutating = !["GET", "HEAD"].includes(method);
  if (mutating) {
    const token = csrfToken();
    if (token) headers.set("X-CSRF-Token", token);
  }
  let res: Response;
  let text = "";
  try {
    res = await fetch(apiUrl(path), { ...fetchInit, headers, credentials: "same-origin" });
    // Связь может пропасть и посреди ответа
    if (res.ok && res.status !== 204) text = await res.text();
  } catch {
    const error = new ApiError(0, "offline", i18n.t("Нет соединения с сервером"));
    if (mutating && !silent) notifyError(error.message);
    throw error;
  }
  if (!res.ok) {
    let code = "http_error";
    let message = i18n.t("Ошибка {{status}}", { status: res.status });
    try {
      const data = await res.json();
      code = data?.error?.code || code;
      message = data?.error?.message ? translateServer(data.error.message) : message;
    } catch {
      /* не JSON */
    }
    if (res.status === 401 && !path.startsWith("/api/v1/auth/")) {
      window.dispatchEvent(new Event("swatch-unauthorized"));
    }
    if (mutating && !silent) notifyError(message);
    throw new ApiError(res.status, code, message);
  }
  if (res.status === 204) return undefined as T;
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Здесь живёт текст: размер «42,44» или пароль «12,5» не число, менять в них запятую нельзя. */
const TEXT_KEYS = new Set(
  ("address care client_name collection_name colors comment composition contact current_password cutting_notes description " +
    "display_name email fabric_type instructions label manufacturer name new_name new_password note notes password product_url " +
    "project_type project_types recommended_materials recommended_usage requisites season size sizes sku store stretch " +
    "stretch_direction supplier tags temp_name text title token transparency url username").split(" "),
);

/** Пользователь может вводить десятичную запятую («1,5») — backend ждёт точку. */
export function normalizeDecimals(value: unknown): unknown {
  if (typeof value === "string" && /^-?\d+,\d+$/.test(value.trim())) {
    return value.trim().replace(",", ".");
  }
  if (Array.isArray(value)) return value.map(normalizeDecimals);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, TEXT_KEYS.has(k) ? v : normalizeDecimals(v)]));
  }
  return value;
}

export const get = <T>(path: string, init?: ApiRequestInit) => api<T>(path, init);
export const post = <T>(path: string, body: unknown, init?: ApiRequestInit) =>
  api<T>(path, { ...init, method: "POST", body: JSON.stringify(normalizeDecimals(body)) });
export const patch = <T>(path: string, body: unknown, init?: ApiRequestInit) =>
  api<T>(path, { ...init, method: "PATCH", body: JSON.stringify(normalizeDecimals(body)) });
export const del = <T>(path: string, init?: ApiRequestInit) =>
  api<T>(path, { keepalive: true, ...init, method: "DELETE" });

export type UploadProgressInfo = {
  percent: number;
  phase: "uploading" | "processing";
};

// Повтор загрузки того же файла после обрыва не должен прикрепить его дважды
const uploadKeys = new WeakMap<File, { path: string; key: string }>();

export async function uploadMedia(
  file: File,
  ownerType?: string,
  ownerId?: string,
  onProgress?: (info: UploadProgressInfo) => void,
): Promise<AnyRec> {
  const qs = new URLSearchParams();
  if (ownerType) qs.set("owner_type", ownerType);
  if (ownerId) qs.set("owner_id", ownerId);
  const path = `/api/v1/media/upload${qs.toString() ? `?${qs}` : ""}`;
  const uploadId = beginUpload(file);
  const form = new FormData();
  form.append("file", await shrinkImage(file));

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiUrl(path), true);
    xhr.withCredentials = true;
    const token = csrfToken();
    if (token) xhr.setRequestHeader("X-CSRF-Token", token);
    const held = uploadKeys.get(file);
    const key = held?.path === path ? held.key : crypto.randomUUID();
    uploadKeys.set(file, { path, key });
    xhr.setRequestHeader("Idempotency-Key", key);

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable || e.total <= 0) return;
      const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
      updateUpload(uploadId, { percent, phase: "uploading" });
      onProgress?.({ percent, phase: "uploading" });
    };

    xhr.upload.onload = () => {
      updateUpload(uploadId, { percent: 100, phase: "processing" });
      onProgress?.({ percent: 100, phase: "processing" });
    };

    xhr.onload = () => {
      if (xhr.status < 500) uploadKeys.delete(file);
      let data: AnyRec = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        finishUpload(uploadId, true);
        resolve(data);
        return;
      }
      const message = translateServer(data?.error?.message || "Не удалось загрузить файл");
      finishUpload(uploadId, false);
      notifyError(message);
      reject(new ApiError(xhr.status, data?.error?.code || "upload_failed", message));
    };

    const handleNetFail = () => {
      const message = i18n.t("Не удалось загрузить файл");
      finishUpload(uploadId, false);
      notifyError(message);
      reject(new ApiError(0, "upload_failed", message));
    };
    xhr.onerror = handleNetFail;
    xhr.onabort = handleNetFail;

    xhr.send(form);
  });
}

const IMPORT_CHUNK = 4 * 1024 * 1024; // успевает за минуту, после которой прокси рвёт запрос, даже на 0,6 Мбит/с

/** Обрыв связи и 5xx повторяем: сервер кладёт кусок на то же место, а разбор защищён ключом от второго раза. */
async function retrying<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (isRejected(e) || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** Отпечаток файла: начало и конец (там оглавление архива с контрольными суммами) плюс размер. */
async function fileKey(file: File): Promise<string> {
  const MB = 1024 * 1024;
  const part = new Blob([`${file.size}:`, file.slice(0, MB), file.slice(-MB)]);
  const hash = await crypto.subtle.digest("SHA-256", await part.arrayBuffer());
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type ImportTodo = { staff: string[]; staff_taken: string[]; mcp: string[]; pinterest: boolean };

/** Тот же файл, выбранный снова, догружается с места обрыва, даже если вкладку закрыли. */
export async function importBackup(file: File): Promise<ImportTodo> {
  const uploadId = beginUpload(file);
  const warn = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener("beforeunload", warn);
  const url = "/api/v1/backup/import";
  const show = (offset: number) => updateUpload(uploadId, { percent: Math.min(99, Math.round((offset / file.size) * 100)) });
  try {
    if (!file.size) throw new Error(i18n.t("Файл повреждён или это не копия из Лапки"));
    const key = await fileKey(file);
    for (let restarts = 0; ; restarts++) {
      try {
        let offset = (await retrying(() => api<{ size: number }>(`${url}/chunk?key=${key}`, { silent: true }))).size;
        if (offset > file.size) offset = 0;
        show(offset);
        while (offset < file.size) {
          const body = file.slice(offset, offset + IMPORT_CHUNK);
          const at = offset;
          await retrying(() => api(`${url}/chunk?key=${key}&offset=${at}`, { method: "PUT", body, silent: true }));
          offset += body.size;
          show(offset);
        }
        updateUpload(uploadId, { percent: 100, phase: "processing" });
        const idempotencyKey = crypto.randomUUID();
        const res = await retrying(() =>
          api<{ todo: ImportTodo }>(`${url}?key=${key}`, { method: "POST", idempotencyKey, silent: true }),
        );
        finishUpload(uploadId, true);
        return res.todo;
      } catch (e) {
        // Сервер обновился посреди загрузки и забыл куски: начинаем заново сами
        if (!(e instanceof ApiError && e.code === "import_restart") || restarts >= 2) throw e;
        updateUpload(uploadId, { percent: 0, phase: "uploading" });
      }
    }
  } catch (e) {
    finishUpload(uploadId, false);
    notifyError(e instanceof Error ? e.message : i18n.t("Ошибка импорта"));
    throw e;
  } finally {
    window.removeEventListener("beforeunload", warn);
  }
}

/** Файл в память. При отказе сервера или обрыве посреди файла говорим об этом сами и отдаём null. */
export async function fetchFile(path: string): Promise<Blob | null> {
  try {
    const res = await fetch(apiUrl(path), { credentials: "same-origin" });
    if (res.ok) return await res.blob();
  } catch {
    /* нет сети: ниже то же сообщение */
  }
  notifyError(i18n.t("Не удалось скачать файл"));
  return null;
}

/** direct: браузер качает сам, мимо памяти страницы. Сотни мегабайт в памяти вкладку на телефоне убивают. */
export async function downloadWithAuth(path: string, filename: string, direct = false): Promise<boolean> {
  if (direct) {
    const a = document.createElement("a");
    a.href = apiUrl(path);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  }
  const blob = await fetchFile(path);
  if (!blob) return false;
  downloadBlob(blob, filename);
  return true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRec = any;
