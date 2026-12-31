import { expect, it, vi } from "vitest";
import { post } from "./api";

it("двойное нажатие шлёт один запрос, следующее после ответа шлёт новый", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 1 }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  await Promise.all([
    post("/x", { qty: "1", idempotency_key: "a" }),
    post("/x", { qty: "1", idempotency_key: "b" }),
    post("/x", { qty: "2", idempotency_key: "c" }),
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await post("/x", { qty: "1", idempotency_key: "d" });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
  await expect(post("/x", {})).rejects.toThrow();
  await expect(post("/x", {})).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(5);
  vi.unstubAllGlobals();
});

it("повтор после обрыва уходит с тем же ключом, после ответа ключ новый", async () => {
  const keys: (string | null)[] = [];
  let reply: () => Promise<Response> = () => Promise.reject(new TypeError("обрыв"));
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get("Idempotency-Key"));
    return reply();
  });
  await expect(post("/projects", { name: "a" })).rejects.toThrow();
  reply = async () => new Response("{}", { status: 502 });
  await expect(post("/projects", { name: "a" })).rejects.toThrow();
  reply = async () => new Response("{}", { status: 200 });
  await post("/projects", { name: "a" });
  await post("/projects", { name: "a" });
  await post("/trash/project/1/restore", {});
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toBe(keys[0]);
  expect(keys[3]).not.toBe(keys[0]);
  expect(keys[4]).toBeNull();
  vi.unstubAllGlobals();
});
