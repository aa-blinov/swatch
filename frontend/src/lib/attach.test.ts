import { afterEach, expect, it, vi } from "vitest";

const uploadMedia = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ uploadMedia }));

import { attachFiles } from "./attach";

const item = (name: string) => ({ file: new File(["x"], name), ownerType: "project", ownerId: "1" });

afterEach(() => uploadMedia.mockReset());

it("не бросает ошибку и повторяет только незагруженное", async () => {
  const toasts: { actionLabel?: string; onAction?: () => void }[] = [];
  const listen = (e: Event) => toasts.push((e as CustomEvent).detail);
  window.addEventListener("swatch-toast", listen);
  const retried = vi.fn();
  uploadMedia.mockImplementation((f: File) => (f.name === "b" ? Promise.reject(new Error("сеть")) : Promise.resolve({})));

  expect(await attachFiles([item("a"), item("b")], retried)).toBe(false);
  expect(toasts).toHaveLength(1);

  uploadMedia.mockReset().mockResolvedValue({});
  toasts[0].onAction?.();
  await vi.waitFor(() => expect(retried).toHaveBeenCalledOnce());
  expect(uploadMedia.mock.calls.map(([f]) => f.name)).toEqual(["b"]);
  window.removeEventListener("swatch-toast", listen);
});
