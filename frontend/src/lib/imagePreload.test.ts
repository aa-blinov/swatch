import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MEDIA_IMAGE_CACHE_NAME,
  clearMediaCaches,
  deriveThumbUrl,
  isImageReady,
  preloadImage,
} from "./imagePreload";

class MockImage {
  static instances: MockImage[] = [];
  decoding = "";
  fetchPriority = "";
  complete = false;
  naturalWidth = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decode = vi.fn(() => Promise.resolve());
  private _src = "";

  constructor() {
    MockImage.instances.push(this);
  }

  get src() {
    return this._src;
  }

  set src(val: string) {
    this._src = val;
  }

  triggerLoad() {
    this.complete = true;
    this.naturalWidth = 1000;
    this.onload?.();
  }

  triggerError() {
    this.complete = true;
    this.naturalWidth = 0;
    this.onerror?.();
  }
}

describe("imagePreload", () => {
  const originalImage = globalThis.Image;
  const originalCaches = (globalThis as { caches?: CacheStorage }).caches;
  const originalConnection = (navigator as Navigator & { connection?: unknown }).connection;

  beforeEach(async () => {
    MockImage.instances = [];
    globalThis.Image = MockImage as unknown as typeof Image;
    await clearMediaCaches();
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    if (originalCaches === undefined) {
      delete (globalThis as { caches?: CacheStorage }).caches;
    } else {
      Object.defineProperty(globalThis, "caches", { value: originalCaches, configurable: true });
    }
    if (originalConnection === undefined) {
      delete (navigator as Navigator & { connection?: unknown }).connection;
    } else {
      Object.defineProperty(navigator, "connection", { value: originalConnection, configurable: true });
    }
    vi.restoreAllMocks();
  });

  it("derives thumb URLs only for raw media content paths", () => {
    expect(deriveThumbUrl("/api/v1/media/abc-123/content")).toBe(
      "/api/v1/media/abc-123/content?v=2&variant=thumb",
    );
    expect(deriveThumbUrl("/api/v1/media/abc-123/content?v=2&variant=thumb")).toBeUndefined();
    expect(deriveThumbUrl("https://example.com/photo.jpg")).toBeUndefined();
    expect(deriveThumbUrl("/assets/logo.svg")).toBeUndefined();
    expect(deriveThumbUrl(null)).toBeUndefined();
  });

  it("deduplicates concurrent loads and marks image ready after decode", async () => {
    const p1 = preloadImage("/api/v1/media/111/content", { priority: "high" });
    const p2 = preloadImage("/api/v1/media/111/content", { priority: "high" });
    expect(MockImage.instances).toHaveLength(1);
    expect(MockImage.instances[0].fetchPriority).toBe("high");
    expect(MockImage.instances[0].decoding).toBe("async");

    MockImage.instances[0].triggerLoad();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(true);
    expect(r2).toBe(true);
    expect(MockImage.instances[0].decode).toHaveBeenCalledTimes(1);
    expect(isImageReady("/api/v1/media/111/content")).toBe(true);

    // Cached hit skips creating another Image
    const r3 = await preloadImage("/api/v1/media/111/content");
    expect(r3).toBe(true);
    expect(MockImage.instances).toHaveLength(1);
  });

  it("respects saveData for low priority but allows high priority", async () => {
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
      configurable: true,
    });
    const low = await preloadImage("/api/v1/media/222/content", { priority: "low" });
    expect(low).toBe(false);
    expect(MockImage.instances).toHaveLength(0);

    const highPromise = preloadImage("/api/v1/media/222/content", { priority: "high" });
    expect(MockImage.instances).toHaveLength(1);
    MockImage.instances[0].triggerLoad();
    expect(await highPromise).toBe(true);
  });

  it("does not poison ready cache when an image fails to load", async () => {
    const p = preloadImage("/api/v1/media/bad/content", { priority: "high" });
    MockImage.instances[0].triggerError();
    expect(await p).toBe(false);
    expect(isImageReady("/api/v1/media/bad/content")).toBe(false);
  });

  it("clears in-memory readiness and deletes CacheStorage bucket", async () => {
    const deleteSpy = vi.fn(() => Promise.resolve(true));
    Object.defineProperty(globalThis, "caches", {
      value: { delete: deleteSpy },
      configurable: true,
    });

    const p = preloadImage("/api/v1/media/333/content", { priority: "high" });
    MockImage.instances[0].triggerLoad();
    await p;
    expect(isImageReady("/api/v1/media/333/content")).toBe(true);

    await clearMediaCaches();
    expect(isImageReady("/api/v1/media/333/content")).toBe(false);
    expect(deleteSpy).toHaveBeenCalledWith(MEDIA_IMAGE_CACHE_NAME);
  });
});
