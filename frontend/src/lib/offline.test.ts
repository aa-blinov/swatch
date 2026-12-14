import { describe, expect, it } from "vitest";

import { orderRows } from "./offline";

type Row = Parameters<typeof orderRows>[0][number];

function row(type: Row["type"], created_at: number, payload: Record<string, unknown> = {}): Row {
  return { id: String(created_at), type, payload, created_at };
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
