import { Capacitor } from "@capacitor/core";

/**
 * Единая точка доступа к платформенным возможностям (веб PWA + Capacitor).
 * Нативные плагины (@capacitor/haptics, @capacitor/filesystem, @capacitor/share)
 * подключаются здесь без изменений в экранах приложения.
 */
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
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
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openExternal(url: string) {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  window.open(trimmed, "_blank", "noopener,noreferrer");
}
