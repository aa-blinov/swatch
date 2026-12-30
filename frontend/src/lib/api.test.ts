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
