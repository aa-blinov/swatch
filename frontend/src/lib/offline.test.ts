import { describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import { isSuperseded, orderRows, processMutationQueue, type QueuedMutation } from "./offline";

type Row = Parameters<typeof orderRows>[0][number];

function row(type: Row["type"], created_at: number, payload: Record<string, unknown> = {}): Row {
  return { id: String(created_at), type, payload, created_at };
}

function mut(id: string, created_at: number, status: QueuedMutation["status"] = "pending"): QueuedMutation {
  return { id, method: "POST", path: `/api/v1/shopping`, body: { name: id }, label: id, created_at, status };
}

describe("orderRows", () => {
  it("две офлайн-сессии подряд уходят так, как их нажимали", () => {
    const rows = [
      row("timer_start", 30, { __local_id: "b" }),
      row("timer_complete", 20, { session_id: "a" }),
      row("timer_complete", 40, { session_id: "b" }),
      row("timer_start", 10, { __local_id: "a" }),
    ];
    expect(orderRows(rows).map((r) => `${r.type}:${r.payload.session_id || r.payload.__local_id}`)).toEqual([
      "timer_start:a",
      "timer_complete:a",
      "timer_start:b",
      "timer_complete:b",
    ]);
  });
});

describe("isSuperseded", () => {
  it("старая правка тех же полей не ляжет поверх новой", () => {
    const old = { ...mut("old", 10), method: "PATCH" as const, path: "/o/1", body: { status: "sewing" } };
    expect(isSuperseded(old, "/o/1", { status: "ready", notes: "x" })).toBe(true);
    expect(isSuperseded(old, "/o/1", { notes: "x" })).toBe(false);
    expect(isSuperseded(old, "/o/2", { status: "ready" })).toBe(false);
  });
});

describe("processMutationQueue", () => {
  it("синхронизирует операции строго FIFO и удаляет успешные", async () => {
    const sent: string[] = [];
    const removed: string[] = [];
    const result = await processMutationQueue([mut("second", 20), mut("first", 10)], {
      send: async (r) => { sent.push(r.id); },
      remove: async (id) => { removed.push(id); },
      markConflict: vi.fn(),
    });
    expect(sent).toEqual(["first", "second"]);
    expect(removed).toEqual(["first", "second"]);
    expect(result).toEqual({ synced: 2, conflicts: 0, remaining: 0 });
  });

  it("сохраняет 409 Conflict и продолжает синхронизацию остальных", async () => {
    const conflicts: string[] = [];
    const removed: string[] = [];
    const result = await processMutationQueue([mut("bad", 10), mut("ok", 20)], {
      send: async (r) => {
        if (r.id === "bad") throw new ApiError(409, "conflict", "Недостаточно остатка");
      },
      remove: async (id) => { removed.push(id); },
      markConflict: async (r, msg) => { conflicts.push(`${r.id}:${msg}`); },
    });
    expect(conflicts).toEqual(["bad:Недостаточно остатка"]);
    expect(removed).toEqual(["ok"]);
    expect(result).toEqual({ synced: 1, conflicts: 1, remaining: 1 });
  });

  it("останавливается при отсутствии сети и не теряет очередь", async () => {
    const removed: string[] = [];
    const result = await processMutationQueue([mut("a", 10), mut("b", 20)], {
      send: async (r) => {
        if (r.id === "b") throw new ApiError(0, "offline", "Нет соединения");
      },
      remove: async (id) => { removed.push(id); },
      markConflict: vi.fn(),
    });
    expect(removed).toEqual(["a"]);
    expect(result).toEqual({ synced: 1, conflicts: 0, remaining: 1 });
  });

  it.each([401, 429, 503])("ошибка %i временная: очередь цела и не помечена отказом", async (status) => {
    const markConflict = vi.fn();
    const remove = vi.fn();
    const result = await processMutationQueue([mut("a", 10), mut("b", 20)], {
      send: async () => { throw new ApiError(status, "x", "x"); },
      remove,
      markConflict,
    });
    expect(remove).not.toHaveBeenCalled();
    expect(markConflict).not.toHaveBeenCalled();
    expect(result.remaining).toBe(2);
  });
});
