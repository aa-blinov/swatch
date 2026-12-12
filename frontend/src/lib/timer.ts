export interface TimerSnapshot {
  id: string;
  project_id: string;
  project_name?: string;
  status: "running" | "paused" | "completed";
  accumulated_seconds: number;
  started_at: string | null;
  stage_name?: string;
  hourly_rate?: number | null;
  elapsed_seconds?: number;
  is_long_running?: boolean;
}

/**
 * Источник истины — accumulated + (now − started_at).
 * Интервал на фронте только перерисовывает, значение не хранит.
 */
export function elapsedSeconds(
  s: Pick<TimerSnapshot, "status" | "accumulated_seconds" | "started_at"> & { duration_seconds?: number },
  nowMs: number = Date.now(),
): number {
  if (s.status === "completed") return s.duration_seconds ?? s.accumulated_seconds ?? 0;
  let total = s.accumulated_seconds || 0;
  if (s.status === "running" && s.started_at) {
    const delta = Math.floor((nowMs - new Date(s.started_at).getTime()) / 1000);
    total += Math.max(0, delta); // скачок часов назад не даёт минус
  }
  return total;
}
