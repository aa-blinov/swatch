import { describe, expect, it } from "vitest";

import { elapsedSeconds } from "./timer";

describe("таймер: источник истины accumulated + now − started_at", () => {
  it("восстанавливает сессию после закрытия приложения", () => {
    const started = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const v = elapsedSeconds({ status: "running", accumulated_seconds: 600, started_at: started });
    expect(v).toBeGreaterThanOrEqual(600 + 7199);
    expect(v).toBeLessThanOrEqual(600 + 7201);
  });

  it("пауза не накапливает время", () => {
    const v = elapsedSeconds({ status: "paused", accumulated_seconds: 1800, started_at: null });
    expect(v).toBe(1800);
  });

  it("скачок системного времени назад не даёт отрицательный прирост", () => {
    const future = new Date(Date.now() + 3600 * 1000).toISOString();
    expect(elapsedSeconds({ status: "running", accumulated_seconds: 10, started_at: future })).toBe(10);
  });

  it("завершённая сессия заморожена", () => {
    expect(elapsedSeconds({ status: "completed", accumulated_seconds: 5, started_at: null, duration_seconds: 3599 })).toBe(3599);
  });
});
