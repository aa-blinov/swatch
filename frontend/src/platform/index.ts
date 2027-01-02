/**
 * Единая точка доступа к платформенным возможностям (веб PWA + нативный контейнер).
 */
export function isNative(): boolean {
  try {
    return Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
    );
  } catch {
    return false;
  }
}

export function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim()) {
    return configured.trim().replace(/\/+$/, "");
  }
  return "";
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = apiBaseUrl();
  return base ? `${base}${path.startsWith("/") ? path : `/${path}`}` : path;
}

export function haptic(style: "light" | "medium" = "light") {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(style === "medium" ? 18 : 8);
    }
  } catch {
    /* недоступно */
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari на айфоне сперва спрашивает «Загрузить?» и берёт файл только после ответа: держим его минуту
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function openExternal(url: string) {
  const trimmed = url.trim();
  // Свои файлы (PDF выкройки) приходят относительным путём
  if (!/^(https?:\/\/|\/(?!\/))/i.test(trimmed)) return;
  const target = new URL(trimmed, window.location.href);
  // Приложение с домашнего экрана айфона: новое окно остаётся пустым, если ссылку забрала
  // программа (Pinterest, WhatsApp), см. bugs.webkit.org 199029 и 236253. Чужую ссылку ведём без окна.
  const iosApp = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (iosApp && target.origin !== window.location.origin) {
    window.location.assign(target.href);
    return;
  }
  window.open(target.href, "_blank", "noopener,noreferrer");
}

/** Обычные ссылки target="_blank" открываем по тем же правилам, что и кнопки. */
export function initExternalLinks() {
  document.addEventListener("click", (e) => {
    const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[target="_blank"]') : null;
    if (!link || e.defaultPrevented || !/^https?:$/.test(link.protocol)) return;
    e.preventDefault();
    openExternal(link.href);
  });
}
