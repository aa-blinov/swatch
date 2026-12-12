import { useQuery } from "@tanstack/react-query";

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

export function toast(message: string) {
  window.dispatchEvent(new CustomEvent("swatch-toast", { detail: message }));
}
