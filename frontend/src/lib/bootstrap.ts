import type { QueryClient } from "@tanstack/react-query";

import { get, type AnyRec } from "./api";
import { preloadImageBatch } from "./imagePreload";

export interface OnboardingProgress {
  has_materials: boolean;
  has_projects: boolean;
  has_collections: boolean;
  has_hourly_rate: boolean;
}

export interface BootstrapPayload {
  me: AnyRec;
  active_session: AnyRec | null;
  orders_summary: { active: number; overdue: number };
  shopping_summary: { count: number };
  categories: AnyRec[];
  materials: {
    items?: { primary_media_url?: string }[];
    total?: number;
    page?: number;
    page_size?: number;
  } | null;
  onboarding_progress?: OnboardingProgress;
}

const DEFAULT_MATERIALS_KEY = ["materials", "page_size=48&sort=created_desc"] as const;

let inflight: Promise<BootstrapPayload> | null = null;
let inflightIncludesMaterials = false;

export function startBootstrap(qc: QueryClient, includeMaterials: boolean): Promise<BootstrapPayload> {
  if (inflight && (!includeMaterials || inflightIncludesMaterials)) {
    return inflight;
  }
  inflightIncludesMaterials = includeMaterials;
  const url = `/api/v1/bootstrap?include_materials=${includeMaterials ? "1" : "0"}`;
  const promise = get<BootstrapPayload>(url)
    .then((data) => {
      qc.setQueryData(["me"], data.me);
      qc.setQueryData(["active-session"], data.active_session ?? null);
      qc.setQueryData(["orders", "summary"], data.orders_summary);
      qc.setQueryData(["shopping", "summary"], data.shopping_summary);
      qc.setQueryData(["categories"], data.categories);
      if (data.onboarding_progress) {
        qc.setQueryData(["onboarding-progress"], data.onboarding_progress);
      }
      if (data.materials) {
        qc.setQueryData(DEFAULT_MATERIALS_KEY, {
          pages: [data.materials],
          pageParams: [1],
        });
        const urls = (data.materials.items || []).slice(0, 4).map((it) => it.primary_media_url);
        if (urls.length) void preloadImageBatch(urls, { priority: "low", concurrency: 2 });
      }
      return data;
    })
    .finally(() => {
      if (inflight === promise) {
        inflight = null;
        inflightIncludesMaterials = false;
      }
    });
  inflight = promise;
  return promise;
}

export async function coalesceBootstrap<T>(
  pick: (data: BootstrapPayload) => T | undefined,
  fallback: () => Promise<T>,
  requireMaterials = false,
): Promise<T> {
  if (inflight && (!requireMaterials || inflightIncludesMaterials)) {
    const data = await inflight;
    const picked = pick(data);
    if (picked !== undefined) return picked;
  }
  return fallback();
}
