import { useSyncExternalStore } from "react";

import { guardReload } from "./draftGuard";

export type UploadPhase = "uploading" | "processing" | "done" | "error";

export interface UploadEntry {
  id: string;
  fileName: string;
  previewUrl: string | null;
  percent: number;
  phase: UploadPhase;
}

let entries: UploadEntry[] = [];
// Перезагрузка посреди загрузки оборвёт её
guardReload(() => entries.some((e) => e.phase === "uploading" || e.phase === "processing"));
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  for (const fn of listeners) fn();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): UploadEntry[] {
  return entries;
}

function safeCreatePreview(file: File): string | null {
  try {
    if (file.type?.startsWith("image/") && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      return URL.createObjectURL(file);
    }
  } catch {
    /* noop */
  }
  return null;
}

function safeRevoke(url: string | null) {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    /* noop */
  }
}

export function beginUpload(file: File): string {
  const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entry: UploadEntry = {
    id,
    fileName: file.name || "image",
    previewUrl: safeCreatePreview(file),
    percent: 0,
    phase: "uploading",
  };
  entries = [...entries, entry];
  emit();
  return id;
}

export function updateUpload(id: string, patch: Partial<Pick<UploadEntry, "percent" | "phase">>) {
  let changed = false;
  entries = entries.map((e) => {
    if (e.id !== id) return e;
    changed = true;
    return { ...e, ...patch };
  });
  if (changed) emit();
}

export function finishUpload(id: string, ok: boolean) {
  updateUpload(id, { percent: ok ? 100 : undefined, phase: ok ? "done" : "error" });
  const prev = timers.get(id);
  if (prev) clearTimeout(prev);
  const delay = ok ? 500 : 1800;
  const timer = setTimeout(() => {
    timers.delete(id);
    const target = entries.find((e) => e.id === id);
    if (target) safeRevoke(target.previewUrl);
    entries = entries.filter((e) => e.id !== id);
    emit();
  }, delay);
  timers.set(id, timer);
}

export function useActiveUploads(): UploadEntry[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
