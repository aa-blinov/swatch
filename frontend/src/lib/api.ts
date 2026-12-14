import i18n from "./i18n";

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function csrfToken(): string {
  const m = document.cookie.match(/(?:^|;\s*)swatch_csrf=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

/** Ошибки мутаций показываются централизованно, даже если вызывающий код не ловит Promise. */
function notifyError(message: string) {
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: { message, kind: "error" } }));
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === "string") headers.set("Content-Type", "application/json");
  const method = (init.method || "GET").toUpperCase();
  if (!["GET", "HEAD"].includes(method)) {
    const token = csrfToken();
    if (token) headers.set("X-CSRF-Token", token);
  }
  const mutating = !["GET", "HEAD"].includes(method);
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    const error = new ApiError(0, "offline", i18n.t("Нет соединения с сервером"));
    if (mutating) notifyError(error.message);
    throw error;
  }
  if (!res.ok) {
    let code = "http_error";
    let message = i18n.t("Ошибка {{status}}", { status: res.status });
    try {
      const data = await res.json();
      code = data?.error?.code || code;
      message = data?.error?.message || message;
    } catch { /* не JSON */ }
    if (res.status === 401 && !path.startsWith("/api/v1/auth/")) window.dispatchEvent(new Event("swatch-unauthorized"));
    if (mutating) notifyError(message);
    throw new ApiError(res.status, code, message);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Пользователь вводит десятичную запятую («1,5») — backend ждёт точку. */
function normalizeDecimals(value: unknown): unknown {
  if (typeof value === "string" && /^-?\d+,\d+$/.test(value.trim())) {
    return value.trim().replace(",", ".");
  }
  if (Array.isArray(value)) return value.map(normalizeDecimals);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalizeDecimals(v)]));
  }
  return value;
}

export const get = <T>(path: string) => api<T>(path);
export const post = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(normalizeDecimals(body)) });
export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(normalizeDecimals(body)) });
export const del = <T>(path: string) => api<T>(path, { method: "DELETE" });

export async function uploadMedia(file: File, ownerType?: string, ownerId?: string) {
  const form = new FormData();
  form.append("file", file);
  const qs = new URLSearchParams();
  if (ownerType) qs.set("owner_type", ownerType);
  if (ownerId) qs.set("owner_id", ownerId);
  const path = `/api/v1/media/upload${qs.toString() ? `?${qs}` : ""}`;
  const headers = new Headers();
  const token = csrfToken();
  if (token) headers.set("X-CSRF-Token", token);
  const res = await fetch(path, { method: "POST", body: form, headers, credentials: "same-origin" });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const message = data?.error?.message || i18n.t("Не удалось загрузить файл");
    notifyError(message);
    throw new ApiError(res.status, data?.error?.code || "upload_failed", message);
  }
  return res.json();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRec = any;
