import { apiUrl } from "../platform";

export const MEDIA_IMAGE_CACHE_NAME = "swatch-images";

const MAX_READY_URLS = 300;
const readyUrls = new Set<string>();
const inflight = new Map<string, Promise<boolean>>();

const MEDIA_CONTENT_RE = /^\/api\/v1\/media\/[^/?#]+\/content$/;

export function deriveThumbUrl(src?: string | null): string | undefined {
  if (!src) return undefined;
  if (!MEDIA_CONTENT_RE.test(src)) return undefined;
  return `${src}?v=2&variant=thumb`;
}

function resolveUrl(url: string): string {
  return apiUrl(url);
}

export function isImageReady(url?: string | null): boolean {
  if (!url) return false;
  return readyUrls.has(resolveUrl(url));
}

export function markImageReady(url?: string | null): void {
  if (!url) return;
  const resolved = resolveUrl(url);
  if (readyUrls.has(resolved)) {
    readyUrls.delete(resolved);
  }
  readyUrls.add(resolved);
  while (readyUrls.size > MAX_READY_URLS) {
    const oldest = readyUrls.values().next().value;
    if (oldest === undefined) break;
    readyUrls.delete(oldest);
  }
}

export function preloadImage(
  url?: string | null,
  opts?: { priority?: "high" | "low"; decode?: boolean },
): Promise<boolean> {
  if (!url || typeof Image === "undefined") {
    return Promise.resolve(false);
  }
  const resolved = resolveUrl(url);
  if (readyUrls.has(resolved)) {
    return Promise.resolve(true);
  }
  const priority = opts?.priority ?? "low";
  const saveData =
    typeof navigator !== "undefined" &&
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  if (priority === "low" && saveData) {
    return Promise.resolve(false);
  }
  const existing = inflight.get(resolved);
  if (existing) {
    return existing;
  }

  const shouldDecode = opts?.decode !== false;
  const promise = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    try {
      (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = priority;
    } catch {
      /* ignore unsupported property */
    }

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      inflight.delete(resolved);
      if (ok) {
        markImageReady(resolved);
      }
      resolve(ok);
    };

    const handleLoaded = () => {
      if (shouldDecode && typeof img.decode === "function") {
        void img.decode().catch(() => {}).finally(() => finish(true));
      } else {
        finish(true);
      }
    };

    img.onload = handleLoaded;
    img.onerror = () => finish(false);
    img.src = resolved;
    if (img.complete && img.naturalWidth > 0) {
      handleLoaded();
    }
  });

  inflight.set(resolved, promise);
  return promise;
}

export async function preloadImageBatch(
  urls: (string | null | undefined)[],
  opts?: { concurrency?: number; priority?: "high" | "low"; decode?: boolean },
): Promise<void> {
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const u of urls) {
    if (!u) continue;
    const resolved = resolveUrl(u);
    if (seen.has(resolved) || readyUrls.has(resolved)) continue;
    seen.add(resolved);
    queue.push(u);
  }
  if (!queue.length) return;
  const concurrency = Math.max(1, opts?.concurrency ?? 3);
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const next = queue[cursor++];
      await preloadImage(next, { priority: opts?.priority, decode: opts?.decode });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
}

export async function clearMediaCaches(): Promise<void> {
  readyUrls.clear();
  inflight.clear();
  if (typeof caches !== "undefined") {
    try {
      await caches.delete(MEDIA_IMAGE_CACHE_NAME);
    } catch {
      /* ignore cache storage errors */
    }
  }
}
