import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { get } from "./api";
import type { AnyRec } from "./api";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => get<AnyRec>("/api/v1/auth/me"),
    retry: false,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => get<AnyRec[]>("/api/v1/categories"),
  });
}

export function useStages() {
  return useQuery({
    queryKey: ["work-stages"],
    queryFn: () => get<AnyRec[]>("/api/v1/work-stages"),
  });
}

export type ToastKind = "success" | "error" | "info";

/** Состояние списка (поиск/фильтры) переживает переход в карточку и обратно. */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) as T : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* noop */ }
  }, [key, value]);
  return [value, setValue] as const;
}

export function toast(message: string, kind: ToastKind = "success") {
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: { message, kind } }));
}

export function toastError(error: unknown, fallback: string) {
  toast(error instanceof Error && error.message ? error.message : fallback, "error");
}
