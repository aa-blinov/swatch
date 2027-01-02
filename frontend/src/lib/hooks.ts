import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { get, type AnyRec } from "./api";
import { parseDecimal } from "./decimal";
import i18n from "./i18n";
import { coalesceBootstrap } from "./bootstrap";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => coalesceBootstrap((d) => d.me, () => get<AnyRec>("/api/v1/auth/me")),
    retry: false,
  });
}

/** Помощник: принимает заказы и оплаты, денег внутри мастерской не видит. Запреты держит сервер, здесь только прячем лишнее. */
export const useIsStaff = () => useMe().data?.role === "staff";

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => coalesceBootstrap((d) => d.categories, () => get<AnyRec[]>("/api/v1/categories")),
  });
}

export function useStages(enabled = true) {
  return useQuery({
    queryKey: ["work-stages"],
    queryFn: () => get<AnyRec[]>("/api/v1/work-stages"),
    enabled,
  });
}

export function useStorageLocations() {
  return useQuery({
    queryKey: ["storage"],
    queryFn: () => get<AnyRec[]>("/api/v1/storage-locations"),
  });
}

export type ToastKind = "success" | "error" | "info";

export interface ToastOptions {
  kind?: ToastKind;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  durationMs?: number;
  /** Убрать сообщение раньше времени, без onDismiss */
  signal?: AbortSignal;
}

export function usePersistentState<T>(key: string, initial: T, storage: Storage = sessionStorage) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = storage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch {
      /* noop */
    }
  }, [key, value, storage]);
  return [value, setValue] as const;
}

export function toast(message: string, kindOrOpts: ToastKind | ToastOptions = "success") {
  const detail =
    typeof kindOrOpts === "string"
      ? { message, kind: kindOrOpts }
      : { message, kind: kindOrOpts.kind ?? "success", ...kindOrOpts };
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail }));
}

/** В поле набрано не число или меньше нуля: говорим об этом, а не сохраняем молча пустое. */
export function badNumber(...fields: (string | number | null | undefined)[]): boolean {
  const bad = fields.find((v) => String(v ?? "").trim() && !((parseDecimal(v) ?? -1) >= 0));
  if (bad === undefined) return false;
  toast(i18n.t("Проверьте число: {{value}}", { value: bad }), "error");
  return true;
}

export function toastError(error: unknown, fallback: string) {
  toast(error instanceof Error && error.message ? error.message : fallback, "error");
}
