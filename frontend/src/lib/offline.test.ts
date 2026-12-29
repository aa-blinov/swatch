import { describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import { orderRows, processMutationQueue, type QueuedMutation } from "./offline";

type Row = Parameters<typeof orderRows>[0][number];

function row(type: Row["type"], created_at: number, payload: Record<string, unknown> = {}): Row {
  return { id: String(created_at), type, payload, created_at };
}

function mut(id: string, created_at: number, status: QueuedMutation["status"] = "pending"): QueuedMutation {
  return { id, method: "POST", path: `/api/v1/shopping`, body: { name: id }, label: id, created_at, status };
}

describe("orderRows", () => {
  it("complete реальной сессии идёт до start, чтобы не было 409", () => {
    const rows = [
      row("timer_complete", 2, { session_id: "real-id" }),
      row("timer_start", 1, { __local_id: "local-id" }),
    ];
    expect(orderRows(rows).map((r) => r.type)).toEqual(["timer_complete", "timer_start"]);
  });

  it("complete локальной сессии идёт после start и получает реальный id", () => {
    const rows = [
      row("timer_complete", 1, { session_id: "local-id" }),
      row("timer_start", 2, { __local_id: "local-id" }),
    ];
    const ordered = orderRows(rows);
    expect(ordered.map((r) => r.type)).toEqual(["timer_start", "timer_complete"]);
    expect(ordered[1].payload.session_id).toBe("local-id");
  });

  it("пауза реальной сессии не смешивается с локальной очередью", () => {
    const rows = [
      row("timer_pause", 3, { session_id: "local-id" }),
      row("timer_pause", 1, { session_id: "real-id" }),
      row("timer_start", 2, { __local_id: "local-id" }),
      row("timer_resume", 4, { session_id: "local-id" }),
    ];
    expect(orderRows(rows).map((r) => `${r.type}:${r.payload.session_id || r.payload.__local_id}`)).toEqual([
      "timer_pause:real-id",
      "timer_start:local-id",
      "timer_pause:local-id",
      "timer_resume:local-id",
    ]);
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
});
