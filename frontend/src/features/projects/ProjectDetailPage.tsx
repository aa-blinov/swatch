import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Camera, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Clock3, Copy, List, MoreHorizontal, Pause, Play, Plus, Search, Square, Star, Trash2, TrendingDown, TrendingUp,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  ConfirmDialog, Field, GhostButton, ImgWithFallback, Lightbox, Pill, PrimaryButton, Select, Sheet, SkeletonGrid, inputCls,
} from "../../components/ui";
import { useActiveSession, useNowTicking } from "../timer/useTimer";
import { del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { ORDER_STATUSES, PROJECT_STATUSES, UNITS, clock, dateRu, durationRu, money, num } from "../../lib/format";
import { useStages, toast } from "../../lib/hooks";
import { useTranslation } from "react-i18next";

const SESSION_STATUS: Record<string, string> = {
  completed: "Завершено",
  running: "В работе",
  paused: "Пауза",
};

/* ---------------- таймер ---------------- */
function TimerPanel({ project, sessions, confirmDelete }: { project: AnyRec; sessions: AnyRec[]; confirmDelete: (sessionId: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { session, act } = useActiveSession();
  const stages = useStages();
  const [stageId, setStageId] = useState("");
  const [manH, setManH] = useState("");
  const [manM, setManM] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualError, setManualError] = useState("");
  const [editSid, setEditSid] = useState<string | null>(null);
  const [editMin, setEditMin] = useState("");
  const [rateInput, setRateInput] = useState(project.hourly_rate != null ? String(project.hourly_rate) : "");
  const [rateError, setRateError] = useState("");
  const [rateSaving, setRateSaving] = useState(false);
  useEffect(() => {
    setRateInput(project.hourly_rate != null ? String(project.hourly_rate) : "");
  }, [project.hourly_rate]);

  const mine = session && session.project_id === project.id ? session : null;
  const now = useNowTicking(mine?.status === "running");
  const elapsedNow = mine
    ? mine.status === "running" && mine.started_at
      ? mine.accumulated_seconds + Math.max(0, Math.floor((now - new Date(mine.started_at).getTime()) / 1000))
      : mine.accumulated_seconds
    : 0;
  const totalSeconds = (project.total_work_seconds || 0) + (mine && mine.status !== "completed" ? elapsedNow - (sessions.find((s) => s.id === mine.id)?.elapsed_seconds || 0) : 0);
  const rate = mine?.hourly_rate ?? project.hourly_rate;
  const runningCost = rate ? (elapsedNow / 3600) * Number(rate) : null;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["project", project.id] });
    qc.invalidateQueries({ queryKey: ["active-session"] });
    qc.invalidateQueries({ queryKey: ["work-sessions"] });
  };

  const startChanging = useRef(false);
  const [startPending, setStartPending] = useState(false);
  const [finishPending, setFinishPending] = useState(false);
  const startOrChange = async () => {
    if (startChanging.current) return;
    startChanging.current = true;
    setStartPending(true);
    try {
      const changing = !!mine && (mine.status === "running" || mine.status === "paused");
      if (mine) await act("complete", { session_id: mine.id }, null);
      const localId = crypto.randomUUID();
      await act("start", { project_id: project.id, stage_id: stageId || null, __local_id: localId }, {
        id: localId, project_id: project.id, project_name: project.name,
        status: "running", accumulated_seconds: 0, started_at: new Date().toISOString(),
        stage_name: (stages.data || []).find((s: AnyRec) => s.id === stageId)?.name || "",
        hourly_rate: mine?.hourly_rate ?? project.hourly_rate ?? null,
      });
      invalidate();
      toast(t(changing ? "Этап изменён" : "Сессия запущена"));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Не удалось запустить таймер"), "error");
    } finally {
      startChanging.current = false;
      setStartPending(false);
    }
  };

  return (
    <section id="project-timer" className="order-3 scroll-mt-24 rounded-md bg-[var(--color-surface)] p-4" aria-label={t("Таймер работы")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-2xl">{t("Рабочее время")}</h2>
        <span className="rounded-full bg-[var(--color-bg)] px-3 py-1 text-sm font-medium">
          {rate ? `${num(rate)} ₸/ч` : t("ставка не задана")}
        </span>
      </div>
      <form
        className="mt-3 space-y-2"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (rateSaving) return;
          const value = rateInput.trim() ? Number(rateInput.replace(",", ".")) : null;
          if (value !== null && Number.isNaN(value)) { setRateError(t("Ставка должна быть числом")); return; }
          setRateError("");
          setRateSaving(true);
          try {
            await patch(`/api/v1/projects/${project.id}`, { name: project.name, hourly_rate: value });
            invalidate();
            toast(t("Ставка изделия сохранена"));
          } catch (err) {
            toast(err instanceof Error ? err.message : t("Не удалось сохранить ставку"), "error");
          } finally {
            setRateSaving(false);
          }
        }}
      >
        <label className="block text-sm font-medium text-[var(--color-muted)]" htmlFor="project-rate">{t("Ставка изделия, ₸/ч")}</label>
        <input
          id="project-rate"
          className={inputCls}
          inputMode="decimal" placeholder={t("не задана")} value={rateInput}
          onChange={(e) => { setRateInput(e.target.value); setRateError(""); }} aria-label={t("Почасовая ставка изделия")}
          aria-invalid={!!rateError}
        />
        {rateError && <p className="text-xs text-[var(--color-error)]" role="alert">{rateError}</p>}
        <PrimaryButton type="submit" className="w-full" disabled={rateSaving}>
          {rateSaving ? t("Сохранение…") : t("Сохранить ставку")}
        </PrimaryButton>
        <p className="text-xs leading-snug text-[var(--color-muted)]">
          {t("Новые сессии возьмут эту ставку. Уже записанное время и завершённые изделия не изменятся.")}
        </p>
      </form>
      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-sm bg-[var(--color-bg)] p-3">
          <div className="font-mono text-2xl font-bold tabular-nums">{clock(elapsedNow)}</div>
          <div className="text-xs text-[var(--color-muted)]">{t("Текущая сессия")}{mine?.stage_name ? `, ${mine.stage_name}` : ""}</div>
        </div>
        <div className="rounded-sm bg-[var(--color-bg)] p-3">
          <div className="text-2xl font-bold">{durationRu(totalSeconds)}</div>
          <div className="text-xs text-[var(--color-muted)]">{t("Всего над изделием")}{runningCost !== null ? t(", работа {{cost}}", { cost: money(runningCost) }) : ""}</div>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <Select className={inputCls} value={stageId} onChange={(e) => setStageId(e.target.value)} aria-label={t("Этап работы")}>
          <option value="">{t("Без этапа")}</option>
          {(stages.data || []).map((s: AnyRec) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        {!mine ? (
          <PrimaryButton className="w-full" disabled={startPending} onClick={startOrChange}><Play size={18} /> {t("Начать работу")}</PrimaryButton>
        ) : (
          <>
            {mine.status === "running" ? (
              <GhostButton className="w-full" onClick={async () => { await act("pause", { session_id: mine.id }, { ...mine, status: "paused", started_at: null, accumulated_seconds: elapsedNow }); invalidate(); }}>
                <Pause size={18} /> {t("Пауза")}
              </GhostButton>
            ) : (
              <PrimaryButton className="w-full" onClick={async () => { await act("resume", { session_id: mine.id }, { ...mine, status: "running", started_at: new Date().toISOString() }); invalidate(); }}>
                <Play size={18} /> {t("Продолжить")}
              </PrimaryButton>
            )}
            <div className="grid grid-cols-2 gap-2">
              <GhostButton disabled={finishPending || startPending} onClick={async () => {
                if (finishPending) return;
                setFinishPending(true);
                try {
                  await act("complete", { session_id: mine.id }, null);
                  invalidate(); toast(t("Сессия завершена"));
                } finally {
                  setFinishPending(false);
                }
              }}>
                <Square size={16} /> {t("Завершить")}
              </GhostButton>
              <GhostButton disabled={startPending} onClick={startOrChange}>{t("Сменить этап")}</GhostButton>
            </div>
          </>
        )}
      </div>
      {session && session.project_id !== project.id && (
        <div className="mt-3 space-y-2 rounded-sm bg-[var(--color-tertiary-container)] px-4 py-3 text-sm text-[var(--color-on-tertiary-container)]">
          <p>{t("Идёт сессия по другому изделию. Можно завершить её и сразу переключить таймер сюда.")}</p>
          <PrimaryButton className="w-full" disabled={startPending} onClick={async () => {
            if (startChanging.current) return;
            startChanging.current = true;
            setStartPending(true);
            try {
              await act("complete", { session_id: session.id }, null);
              const localId = crypto.randomUUID();
              await act("start", { project_id: project.id, stage_id: stageId || null, __local_id: localId }, {
                id: localId, project_id: project.id, project_name: project.name,
                status: "running", accumulated_seconds: 0, started_at: new Date().toISOString(),
                stage_name: (stages.data || []).find((s: AnyRec) => s.id === stageId)?.name || "",
                hourly_rate: project.hourly_rate ?? null,
              });
              invalidate();
              toast(t("Таймер переключён на это изделие"));
            } catch (e) {
              toast(e instanceof Error ? e.message : t("Не удалось переключить таймер"), "error");
            } finally {
              startChanging.current = false;
              setStartPending(false);
            }
          }}>
            <Play size={16} /> {t("Переключить таймер")}
          </PrimaryButton>
        </div>
      )}

      <div className="mt-4 space-y-2">
        <GhostButton className="w-full justify-start" onClick={() => setManualOpen((v) => !v)} aria-expanded={manualOpen}>
          <Plus size={18} /> {t("Добавить время вручную")}
        </GhostButton>
        {manualOpen && (
          <form className="space-y-2" noValidate onSubmit={async (e) => {
            e.preventDefault();
            const secs = (Number(manH || 0) * 60 + Number(manM || 0)) * 60;
            if (!secs) { setManualError(t("Укажите продолжительность")); return; }
            setManualError("");
            await post("/api/v1/work-sessions/manual", { project_id: project.id, duration_seconds: secs, stage_id: stageId || null });
            invalidate(); setManH(""); setManM(""); setManualOpen(false); toast(t("Время добавлено"));
          }}>
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} inputMode="numeric" placeholder={t("Часы")} value={manH}
                onChange={(e) => { setManH(e.target.value); setManualError(""); }} aria-label={t("Часы вручную")} />
              <input className={inputCls} inputMode="numeric" placeholder={t("Минуты")} value={manM}
                onChange={(e) => { setManM(e.target.value); setManualError(""); }} aria-label={t("Минуты вручную")} />
            </div>
            {manualError && <p className="text-xs text-[var(--color-error)]" role="alert">{manualError}</p>}
            <PrimaryButton type="submit" className="w-full">{t("Добавить")}</PrimaryButton>
          </form>
        )}
      </div>

      {sessions.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm">
          {sessions.map((s: AnyRec) => (
            <li key={s.id} className="rounded-sm bg-[var(--color-bg)] px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">{dateRu(s.created_at)}</span>
                <span className="text-[var(--color-muted)]">
                  {s.stage_name || t("Без этапа")}, {durationRu(s.elapsed_seconds || s.duration_seconds || 0)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[var(--color-primary-container)] px-3 py-1 text-xs font-medium text-[var(--color-on-primary-container)]">
                  {t(SESSION_STATUS[s.status] || s.status)}
                </span>
                <span className="rounded-full bg-[var(--color-surface)] px-3 py-1 text-xs text-[var(--color-muted)]">
                  {s.source === "manual" ? t("вручную") : t("таймер")}
                </span>
                {s.hourly_rate && <span className="ml-auto font-semibold">{money(s.labor_cost)}</span>}
              </div>
              {s.status === "completed" && editSid !== s.id && (
                <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                  <GhostButton onClick={() => { setEditSid(s.id); setEditMin(String(Math.round((s.duration_seconds || 0) / 60))); }}>{t("Исправить время")}</GhostButton>
                  <button type="button" onClick={() => confirmDelete(s.id)}
                    aria-label={t("Удалить запись рабочего времени?")} title={t("Удалить запись рабочего времени?")}
                    className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-[var(--color-line)] px-4 text-sm font-medium">
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
              {editSid === s.id && (
                <form className="mt-2 flex gap-2" onSubmit={async (e) => {
                  e.preventDefault();
                  await patch(`/api/v1/work-sessions/${s.id}`, { duration_seconds: Math.round(Number(editMin) * 60) });
                  setEditSid(null); invalidate(); toast(t("Время исправлено"));
                }}>
                  <input className={inputCls} inputMode="numeric" value={editMin} onChange={(e) => setEditMin(e.target.value)} aria-label={t("Длительность в минутах")} />
                  <PrimaryButton type="submit">{t("Сохранить")}</PrimaryButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------------- добавление материала в проект ---------------- */
function AddMaterialSheet({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const catalog = useQuery({
    queryKey: ["materials-picker-all"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=200"),
    enabled: open,
  });
  const [mode, setMode] = useState<"catalog" | "temp">("catalog");
  const [selected, setSelected] = useState<AnyRec | null>(null);
  const [pickerQ, setPickerQ] = useState("");
  const [onlyStock, setOnlyStock] = useState(false);
  const [qty, setQty] = useState("");
  const [reserve, setReserve] = useState(true);
  const [tempName, setTempName] = useState("");
  const [tempCost, setTempCost] = useState("");
  const [tempUnit, setTempUnit] = useState("m");

  const reset = () => { setSelected(null); setQty(""); setTempName(""); setTempCost(""); setPickerQ(""); setReserve(true); };
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["project", projectId] });
    qc.invalidateQueries({ queryKey: ["shopping"] });
  };

  const filteredItems = useMemo(() => {
    const list = ((catalog.data?.items || []) as AnyRec[]).slice();
    const needle = pickerQ.trim().toLocaleLowerCase();
    const filtered = list.filter((m) => {
      if (onlyStock && Number(m.free_qty || 0) <= 0) return false;
      if (!needle) return true;
      return [m.name, ...(m.colors || []), ...(m.tags || [])].join(" ").toLocaleLowerCase().includes(needle);
    });
    return filtered.sort((a, b) => {
      const aIn = Number(a.free_qty || 0) > 0 ? 0 : 1;
      const bIn = Number(b.free_qty || 0) > 0 ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  }, [catalog.data, pickerQ, onlyStock]);

  const pickMaterial = (m: AnyRec) => {
    setSelected(m);
    setReserve(Number(m.free_qty || 0) > 0);
  };

  const addCatalog = async () => {
    const normQty = qty.trim().replace(",", ".");
    if (!selected || !normQty) return;
    try {
      const pm = await post<AnyRec>(`/api/v1/projects/${projectId}/materials`, {
        material_id: selected.id, planned_qty: normQty, unit: selected.base_unit,
        planned_unit_cost: selected.unit_cost || null,
      });
      if (reserve && Number(selected.free_qty || 0) > 0 && Number(normQty) > 0) {
        await post("/api/v1/reservations", {
          project_id: projectId, material_id: selected.id, qty: normQty,
          unit: selected.base_unit, project_material_id: pm.id,
        }).catch((e: Error) => toast(e.message));
      }
      reset(); invalidate(); toast(t("Материал добавлен в изделие"));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Ошибка"), "error");
    }
  };

  const noFreeStock = !!selected && Number(selected.free_qty || 0) <= 0;

  return (
    <Sheet open={open} onClose={() => { onClose(); reset(); }} title={t("Добавить материал")}>
      <div className="mb-4 flex gap-2">
        <Pill active={mode === "catalog"} onClick={() => setMode("catalog")}>{t("Из каталога")}</Pill>
        <Pill active={mode === "temp"} onClick={() => setMode("temp")}>{t("Пока нет в каталоге")}</Pill>
      </div>
      {mode === "catalog" ? (
        <div className="space-y-3">
          {!selected ? (
            <>
              <label className="relative block">
                <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
                <input className={`${inputCls} rounded-full! pl-11`} placeholder={t("Поиск материала…")}
                  value={pickerQ} onChange={(e) => setPickerQ(e.target.value)} aria-label={t("Поиск материала…")} />
              </label>
              <div className="flex gap-2">
                <Pill active={onlyStock} onClick={() => setOnlyStock((v) => !v)}>{t("Только в наличии")}</Pill>
              </div>
              <div className="grid max-h-[45dvh] grid-cols-3 gap-2 overflow-y-auto pr-1">
                {filteredItems.map((m: AnyRec) => {
                  const empty = Number(m.free_qty || 0) <= 0;
                  return (
                    <button key={m.id} onClick={() => pickMaterial(m)} className="relative overflow-hidden rounded-sm bg-[var(--color-bg)] text-left">
                      <ImgWithFallback src={m.primary_media_url} alt={m.name} />
                      {empty && (
                        <span className="absolute left-1 top-1 rounded-full bg-[var(--color-error-container)] px-2 py-0.5 text-[10px] font-semibold text-[var(--color-on-error-container)]">
                          {t("нет в наличии")}
                        </span>
                      )}
                      <span className="block p-2 text-xs font-medium leading-tight">{m.name}
                        <span className="block font-normal text-[var(--color-muted)]">{t("своб.")} {num(m.free_qty)} {UNITS[m.base_unit] || m.base_unit}</span>
                      </span>
                    </button>
                  );
                })}
                {filteredItems.length === 0 && <p className="col-span-3 py-4 text-center text-sm text-[var(--color-muted)]">{t("Ничего не найдено")}</p>}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <p className="font-semibold">{selected.name}</p>
              <p className="text-sm text-[var(--color-muted)]">
                {t("Фактически:")} {num(selected.actual_qty)} {UNITS[selected.base_unit]}, {t("свободно:")} {num(selected.free_qty)} {UNITS[selected.base_unit]}
                {selected.unit_cost ? `, ${money(selected.unit_cost)}/${UNITS[selected.base_unit]}` : ""}
              </p>
              {(selected.cuts || []).length > 0 && (
                <p className="text-sm">{t("Отрезы:")} {selected.cuts.map((c: AnyRec) => `${(c.remaining_length_mm / 1000).toFixed(2)} ${t("м, ширина")} ${c.width_mm} ${t("мм")}`).join("; ")}</p>
              )}
              <Field label={t("Нужное количество, {{unit}}", { unit: UNITS[selected.base_unit] })}>
                <input className={inputCls} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={t("Например, 2,2")} />
              </Field>
              {noFreeStock && (
                <p className="rounded-sm bg-[var(--color-tertiary-container)] px-3 py-2 text-xs text-[var(--color-on-tertiary-container)]">
                  {t("Нет свободного остатка — позиция попадёт в список покупок как дефицит")}
                </p>
              )}
              <label className={`flex min-h-11 items-center gap-2 ${noFreeStock ? "opacity-50" : ""}`}>
                <input type="checkbox" checked={reserve && !noFreeStock} disabled={noFreeStock}
                  onChange={(e) => setReserve(e.target.checked)} className="h-5 w-5" />
                {t("Зарезервировать под это изделие")}
              </label>
              <PrimaryButton className="w-full" disabled={!qty} onClick={addCatalog}>{t("Добавить")}</PrimaryButton>
              <GhostButton className="w-full" onClick={() => setSelected(null)}>{t("Выбрать другой")}</GhostButton>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <Field label={t("Название будущей ткани/фурнитуры")}>
            <input className={inputCls} value={tempName} onChange={(e) => setTempName(e.target.value)} placeholder={t("Например, молния потайная 60 см")} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Количество")}><input className={inputCls} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
            <Field label={t("Единица")}>
              <Select className={inputCls} value={tempUnit} onChange={(e) => setTempUnit(e.target.value)} aria-label={t("Единица временной позиции")}>
                {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
          </div>
          <Field label={t("Ожидаемая цена за единицу, ₸")}>
            <input className={inputCls} inputMode="decimal" value={tempCost} onChange={(e) => setTempCost(e.target.value)} />
          </Field>
          <PrimaryButton className="w-full" disabled={!tempName.trim()} onClick={async () => {
            await post(`/api/v1/projects/${projectId}/materials`, {
              temp_name: tempName.trim(), planned_qty: qty.trim().replace(",", ".") || "0", unit: tempUnit,
              planned_unit_cost: tempCost || null,
            });
            reset(); invalidate(); toast(t("Временная позиция добавлена и попадёт в список покупок"));
          }}>{t("Добавить")}</PrimaryButton>
        </div>
      )}
    </Sheet>
  );
}

/* ---------------- страница изделия ---------------- */
export function ProjectDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["project", id], queryFn: () => get<AnyRec>(`/api/v1/projects/${id}`) });
  const p = query.data;
  const [addMatOpen, setAddMatOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [switchingTimer, setSwitchingTimer] = useState(false);
  const [confirm, setConfirm] = useState<null | { title: string; text: string; action: () => Promise<void> }>(null);
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseErrors, setExpenseErrors] = useState<{ name?: string; amount?: string }>({});
  const [journalText, setJournalText] = useState("");
  const [journalError, setJournalError] = useState("");
  const [journalSaving, setJournalSaving] = useState(false);
  const [patternId, setPatternId] = useState("");
  const [patternShare, setPatternShare] = useState("");
  const [patternError, setPatternError] = useState("");
  const [patternSaving, setPatternSaving] = useState(false);
  const [rowAction, setRowAction] = useState<string | null>(null);
  const [rowQty, setRowQty] = useState("");
  const [rowWaste, setRowWaste] = useState("");
  const [completeQtys, setCompleteQtys] = useState<Record<string, string>>({});
  const [completeKeys] = useState<Record<string, string>>({});
  const [completing, setCompleting] = useState(false);

  const patterns = useQuery({ queryKey: ["patterns"], queryFn: () => get<AnyRec[]>("/api/v1/patterns") });
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);
  const [activeSection, setActiveSection] = useState("");
  const [sectionsOpen, setSectionsOpen] = useState(false);
  useEffect(() => {
    if (!p) return;
    const ids = ["project-materials", "project-timer", "project-gallery", "project-cost", "project-journal"];
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((e) => e.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible) setActiveSection(visible.target.id);
    }, { rootMargin: "-20% 0px -65% 0px", threshold: 0 });
    ids.forEach((sid) => { const el = document.getElementById(sid); if (el) observer.observe(el); });
    return () => observer.disconnect();
  }, [p?.id]);
  const mediaQuery = useQuery({
    queryKey: ["project-media", id],
    queryFn: () => get<AnyRec[]>(`/api/v1/media?owner_type=project&owner_id=${id}`),
  });
  const gallery: AnyRec[] = mediaQuery.data || [];
  const { session: activeSession, act: actTimer } = useActiveSession();
  const goToSection = (sectionId: string) => {
    document.getElementById(sectionId)?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  };
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["project", id] });
    qc.invalidateQueries({ queryKey: ["projects"] });
    qc.invalidateQueries({ queryKey: ["materials"] });
  };

  const consumedByPm = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of p?.consumptions || []) {
      if (c.project_material_id) map[c.project_material_id] = (map[c.project_material_id] || 0) + Number(c.actual_qty);
    }
    return map;
  }, [p]);

  const [journalLightbox, setJournalLightbox] = useState<number | null>(null);
  const journalImages = useMemo(
    () => (p?.journal || []).flatMap((j: AnyRec) =>
      (j.media_ids || []).map((mid: string) => ({ src: `/api/v1/media/${mid}/content`, alt: t("Этап пошива") }))),
    [p],
  );

  if (query.isPending) return <SkeletonGrid count={3} />;
  if (query.isError || !p) return <div className="rounded-md bg-[var(--color-surface)] p-8 text-center">{t("Изделие не найдено")}</div>;

  const cost = p.cost;
  const finished = p.status === "completed";

  const doRowAction = async (kind: "reserve" | "consume", pm: AnyRec) => {
    try {
      if (kind === "reserve") {
        await post("/api/v1/reservations", {
          project_id: id, material_id: pm.material_id, qty: rowQty,
          unit: pm.unit, project_material_id: pm.id, cut_id: pm.cut_id || null,
        });
        toast(t("Зарезервировано"));
      } else {
        await post(`/api/v1/projects/${id}/consumptions`, {
          material_id: pm.material_id, project_material_id: pm.id, actual_qty: rowQty,
          waste_qty: rowWaste || "0", unit: pm.unit, cut_id: pm.cut_id || null,
          idempotency_key: crypto.randomUUID(),
        });
        toast(t("Фактический расход записан"));
      }
      setRowAction(null); setRowQty(""); setRowWaste("");
      invalidate();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Ошибка"), "error");
    }
  };

  const openComplete = () => {
    const init: Record<string, string> = {};
    for (const pm of p.materials || []) {
      if (pm.material_id) {
        const done = consumedByPm[pm.id] || 0;
        const rest = Math.max(0, Number(pm.planned_qty) - done);
        init[pm.id] = rest > 0 ? String(rest) : "";
        if (!completeKeys[pm.id]) completeKeys[pm.id] = crypto.randomUUID();
      }
    }
    setCompleteQtys(init);
    setCompleteOpen(true);
  };

  const doComplete = async () => {
    if (completing) return;
    setCompleting(true);
    const consumptions = (p.materials || [])
      .filter((pm: AnyRec) => pm.material_id && Number(completeQtys[pm.id] || 0) > 0)
      .map((pm: AnyRec) => ({
        material_id: pm.material_id, project_material_id: pm.id,
        actual_qty: completeQtys[pm.id], unit: pm.unit,
        idempotency_key: completeKeys[pm.id],
      }));
    try {
      await post(`/api/v1/projects/${id}/complete`, { consumptions });
      setCompleteOpen(false);
      invalidate();
      toast(t("Изделие завершено, себестоимость зафиксирована"));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Не удалось завершить изделие"), "error");
    } finally {
      setCompleting(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col space-y-6">
      <Link to="/projects" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--color-muted)]">
        <ChevronLeft size={18} aria-hidden="true" /> {t("Изделия")}
      </Link>
      <div className="md3-card order-1">
        {p.primary_media_url && (
          <div className="hidden md:block">
            <ImgWithFallback src={p.primary_media_url} alt={p.name} className="max-h-80" />
          </div>
        )}
        <div className="p-4 md:p-6">
          <div className="flex items-start gap-3 md:gap-4">
            <label className="relative h-20 w-20 shrink-0 cursor-pointer overflow-hidden rounded-sm bg-[var(--color-bg)] md:h-28 md:w-28"
              title={t("Добавить фото изделия")}>
              <ImgWithFallback src={p.primary_media_url} alt={p.name}
                className="h-full w-full object-cover [&>span]:line-clamp-2 [&>span]:text-xs" />
              <span className="absolute bottom-1 right-1 flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-bg)]">
                <Camera size={16} aria-hidden="true" />
              </span>
              <input type="file" accept="image/*" capture="environment" className="sr-only"
                aria-label={t("Фото изделия")}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) { await uploadMedia(f, "project", id); invalidate(); }
                }} />
            </label>
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-xl leading-tight md:text-4xl">{p.name}</h1>
              <p className="mt-1 text-xs text-[var(--color-muted)] md:text-sm">
                {p.project_type}{p.size ? t(", размер {{size}}", { size: p.size }) : ""}, {t("создано")} {dateRu(p.created_at)}
              </p>
              <div className="mt-2 flex flex-col items-start gap-1">
                <button type="button" onClick={() => setStatusOpen(true)}
                  className="-ml-3 relative inline-flex h-8 items-center gap-1 rounded-full bg-[var(--color-bg)] px-3 text-xs font-semibold after:absolute after:-inset-2 after:content-[''] md:text-sm"
                  aria-label={t("Статус изделия")}>
                  {PROJECT_STATUSES[p.status] || p.status} <ChevronDown size={14} aria-hidden="true" />
                </button>
                {finished && (
                  <>
                    <span className="relative text-xs font-medium text-[var(--color-success)]">
                      <CheckCircle2 size={14} className="absolute right-full top-0.5 mr-1" aria-hidden="true" />
                      {p.status === "completed" && p.completed_at
                        ? dateRu(p.completed_at)
                        : `${t("Завершено")}${p.completed_at ? `, ${dateRu(p.completed_at)}` : ""}`}
                    </span>
                    {p.cost_snapshot && (
                      <span className="text-xs text-[var(--color-muted)]">
                        {t("Себестоимость")}: <strong className="font-semibold text-[var(--color-ink)]">
                          {money(p.cost_snapshot.total_cost, p.cost_snapshot.currency)}
                        </strong>
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
          {p.order && (
            <Link to="/projects" search={{ tab: "orders" } as any}
              className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2.5 text-sm transition hover:bg-[var(--color-surface)]">
              <ClipboardList size={16} className="shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">
                {t("Заказ")}: {p.order.client_name}
              </span>
              <span className="rounded-full bg-[var(--color-surface)] px-2 py-0.5 text-xs font-semibold">
                {ORDER_STATUSES[p.order.status] || p.order.status}
              </span>
              {p.order.deadline && (() => {
                const d = new Date(p.order.deadline);
                d.setHours(23, 59, 59, 999);
                const overdue = !p.order.archived && !["issued", "cancelled"].includes(p.order.status) && d.getTime() < Date.now();
                return (
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${overdue
                    ? "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]"
                    : "bg-[var(--color-surface)] text-[var(--color-muted)]"}`}>
                    {dateRu(p.order.deadline)}
                  </span>
                );
              })()}
              <ChevronRight size={16} className="shrink-0 text-[var(--color-muted)]" aria-hidden="true" />
            </Link>
          )}
          {!finished ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {!activeSession && (
                <PrimaryButton className="w-full sm:w-auto" onClick={async () => {
                  try {
                    const localId = crypto.randomUUID();
                    await actTimer(
                      "start",
                      { project_id: id, stage_id: null, __local_id: localId },
                      {
                        id: localId, project_id: id, project_name: p.name,
                        status: "running", accumulated_seconds: 0, started_at: new Date().toISOString(),
                        stage_name: "", hourly_rate: p.hourly_rate ?? null,
                      },
                    );
                    invalidate();
                    toast(t("Таймер запущен"));
                  } catch (e) {
                    toast(e instanceof Error ? e.message : t("Не удалось запустить таймер"), "error");
                  }
                }}><Play size={18} /> {t("Начать работу")}</PrimaryButton>
              )}
              {activeSession?.project_id === id && (
                <GhostButton onClick={() => goToSection("project-timer")}><Clock3 size={18} /> {t("К таймеру")}</GhostButton>
              )}
              {activeSession && activeSession.project_id !== id && (
                <PrimaryButton className="w-full sm:w-auto" disabled={switchingTimer} onClick={async () => {
                  if (switchingTimer) return;
                  setSwitchingTimer(true);
                  try {
                    await actTimer("complete", { session_id: activeSession.id }, null);
                    const localId = crypto.randomUUID();
                    await actTimer(
                      "start",
                      { project_id: id, stage_id: null, __local_id: localId },
                      {
                        id: localId, project_id: id, project_name: p.name,
                        status: "running", accumulated_seconds: 0, started_at: new Date().toISOString(),
                        stage_name: "", hourly_rate: p.hourly_rate ?? null,
                      },
                    );
                    invalidate();
                    toast(t("Таймер переключён на это изделие"));
                  } catch (e) {
                    toast(e instanceof Error ? e.message : t("Не удалось переключить таймер"), "error");
                  } finally {
                    setSwitchingTimer(false);
                  }
                }}>
                  <Play size={18} /> {t("Переключить таймер")}
                </PrimaryButton>
              )}
              <div className="flex flex-1 items-center gap-2 sm:flex-none">
                <GhostButton className="flex-1 sm:flex-none" onClick={openComplete}>{t("Завершить изделие")}</GhostButton>
                <button type="button" onClick={() => setActionsOpen(true)}
                  aria-label={t("Действия с изделием")} title={t("Действия с изделием")}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] transition hover:bg-[var(--color-bg)] active:scale-[0.98]">
                  <MoreHorizontal size={20} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex items-center gap-2">
              <GhostButton className="flex-1 sm:flex-none" onClick={async () => {
                const copy = await post<AnyRec>(`/api/v1/projects/${id}/duplicate`, {});
                qc.invalidateQueries({ queryKey: ["projects"] });
                navigate({ to: "/projects/$id", params: { id: copy.id } });
              }}><Copy size={16} /> {t("Повторить изделие")}</GhostButton>
              <button type="button" onClick={() => setActionsOpen(true)}
                aria-label={t("Действия с изделием")} title={t("Действия с изделием")}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] transition hover:bg-[var(--color-bg)] active:scale-[0.98]">
                <MoreHorizontal size={20} aria-hidden="true" />
              </button>
            </div>
          )}
          <div className="mt-3">
            <GhostButton className="justify-start" onClick={() => setSectionsOpen(true)}>
              <List size={18} /> {t("Разделы изделия")}
            </GhostButton>
          </div>
        </div>
      </div>

      <Sheet open={sectionsOpen} onClose={() => setSectionsOpen(false)} title={t("Разделы изделия")}>
        <ul className="space-y-1">
          {([
            ["Материалы", "project-materials"],
            ["Таймер", "project-timer"],
            ["Галерея", "project-gallery"],
            ["Себестоимость", "project-cost"],
            ["Дневник", "project-journal"],
          ] as const).map(([label, target]) => (
            <li key={target}>
              <button type="button" className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-left text-sm font-medium"
                onClick={() => { setSectionsOpen(false); setActiveSection(target); goToSection(target); }}>
                <span className="min-w-0 flex-1">{t(label)}</span>
                <ChevronRight size={18} className="text-[var(--color-muted)]" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
      <Sheet open={statusOpen} onClose={() => setStatusOpen(false)} title={t("Статус изделия")}>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Статус изделия")}>
          {Object.entries(PROJECT_STATUSES).map(([k, v]) => (
            <Pill key={k} active={p.status === k} onClick={async () => {
              try {
                await patch(`/api/v1/projects/${id}`, { name: p.name, status: k });
                invalidate(); setStatusOpen(false); toast(t("Статус изменён"));
              } catch (err) {
                toast(err instanceof Error ? err.message : t("Так сменить статус нельзя"), "error");
              }
            }}>{v}</Pill>
          ))}
        </div>
      </Sheet>
      <Sheet open={actionsOpen} onClose={() => setActionsOpen(false)} title={t("Действия с изделием")}>
        <div className="space-y-2">
          {p.status === "archived" && (
            <GhostButton className="w-full justify-start" onClick={async () => {
              await patch(`/api/v1/projects/${id}`, { name: p.name, status: "in_progress" });
              setActionsOpen(false); invalidate(); toast(t("Изделие восстановлено из архива"));
            }}>{t("Восстановить из архива")}</GhostButton>
          )}
          {!finished && (
            <GhostButton className="w-full justify-start" onClick={async () => {
              await patch(`/api/v1/projects/${id}`, { name: p.name, status: "cancelled" });
              setActionsOpen(false); invalidate(); toast(t("Изделие отменено, резервы освобождены"));
            }}>{t("Отменить проект")}</GhostButton>
          )}
          <GhostButton className="w-full justify-start" onClick={async () => {
            await patch(`/api/v1/projects/${id}`, { name: p.name, status: "archived" });
            setActionsOpen(false); invalidate(); toast(t("Изделие в архиве"));
          }}>{t("Архивировать")}</GhostButton>
        </div>
      </Sheet>
      <ConfirmDialog open={!!confirm}
        title={confirm?.title || ""} text={confirm?.text || ""}
        confirmLabel={t("Удалить")}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => { const action = confirm?.action; setConfirm(null); if (action) await action(); }} />

      <section id="project-gallery" className="order-4 scroll-mt-24 rounded-md bg-[var(--color-surface)] p-4" aria-label={t("Галерея изделия")}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-2xl">{t("Галерея")}{gallery.length ? `, ${gallery.length}` : ""}</h2>
          <label className="flex min-h-12 cursor-pointer shrink-0 items-center gap-2 rounded-full border border-[var(--color-line)] px-4 text-sm font-medium">
            <Camera size={18} /> {t("Добавить фото")}
            <input type="file" accept="image/*" multiple className="sr-only" aria-label={t("Фотографии изделия из галереи или камеры")}
              onChange={async (e) => {
                for (const f of Array.from(e.target.files || [])) {
                  await uploadMedia(f, "project", id);
                }
                e.target.value = "";
                qc.invalidateQueries({ queryKey: ["project-media", id] });
                qc.invalidateQueries({ queryKey: ["project", id] });
                toast(t("Фотографии добавлены в галерею"));
              }} />
          </label>
        </div>
        {gallery.length === 0 ? (
          <p className="mt-3 text-[var(--color-muted)]">
            {t("Фотографий пока нет. Сфотографируйте готовое изделие, фото этапов из дневника тоже появятся здесь.")}
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {gallery.map((x: AnyRec, i: number) => (
              <div key={x.id} className="relative overflow-hidden rounded-sm">
                <button type="button" className="block w-full" onClick={() => setGalleryIndex(i)} aria-label={t("Открыть фотографию изделия")}>
                  <img src={`/api/v1/media/${x.id}/content?variant=thumb`} alt={x.original_name || t("Фото изделия")} className="aspect-square w-full object-cover" loading="lazy" />
                </button>
                {p.primary_media_id === x.id && (
                  <span className="absolute left-1 top-1 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white" title={t("Главное фото")}>
                    <Star size={16} fill="currentColor" />
                  </span>
                )}
                <button type="button" aria-label={t("Удалить фотографию")} title={t("Удалить фотографию")}
                  className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white"
                  onClick={() => setConfirm({
                    title: t("Удалить фотографию из галереи?"), text: t("Фотография будет удалена."),
                    action: async () => {
                      await del(`/api/v1/media/${x.id}`);
                      qc.invalidateQueries({ queryKey: ["project-media", id] });
                      qc.invalidateQueries({ queryKey: ["project", id] });
                    },
                  })}>
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <TimerPanel project={p} sessions={p.sessions || []} confirmDelete={(sid) => setConfirm({
        title: t("Удалить запись рабочего времени?"), text: t("Запись будет удалена без возможности восстановления."),
        action: async () => { await del(`/api/v1/work-sessions/${sid}`); invalidate(); },
      })} />

      <section id="project-materials" className="order-2 scroll-mt-24 rounded-md bg-[var(--color-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl">{t("Материалы изделия")}</h2>
          {!finished && <GhostButton onClick={() => setAddMatOpen(true)}><Plus size={16} /> {t("Добавить материал")}</GhostButton>}
        </div>
        {!finished && (p.materials || []).some((pm: AnyRec) => Number(pm.planned_qty || 0) <= 0) && (
          <p className="mt-3 rounded-sm bg-[var(--color-tertiary-container)] px-4 py-2 text-sm text-[var(--color-on-tertiary-container)]">
            {t("Укажите плановый расход материалов, чтобы рассчитать предварительную себестоимость и список покупок.")}
          </p>
        )}
        {(p.materials || []).length === 0 ? (
          <p className="mt-3 text-[var(--color-muted)]">{t("Материалов пока нет. Добавьте ткань из каталога или временную позицию для списка покупок.")}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {p.materials.map((pm: AnyRec) => {
              const done = consumedByPm[pm.id] || 0;
              return (
                <li key={pm.id} className="rounded-sm bg-[var(--color-bg)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      {pm.primary_media_url && (
                        <img src={pm.primary_media_url} alt="" className="h-12 w-12 rounded-md object-cover" />
                      )}
                      <div>
                        <div className="font-semibold">{pm.material_name || pm.temp_name}</div>
                        <div className="text-sm text-[var(--color-muted)]">
                          {t("План")} {num(pm.planned_qty)} {UNITS[pm.unit] || pm.unit}, {t("отложено")} {num(pm.reserved_qty || 0)}, {t("факт")} {num(done)}
                          {pm.material_id ? `, свободно ${num(pm.free_qty)}` : t(", временная позиция")}
                        </div>
                      </div>
                    </div>
                    {!finished && pm.material_id && (
                      <button aria-label={t("Удалить материал из изделия")} className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--color-error)]"
                        onClick={() => setConfirm({
                          title: t("Убрать материал из изделия? Его резервы будут освобождены."),
                          text: t("Материал останется в каталоге, резервы будут сняты."),
                          action: async () => { await del(`/api/v1/projects/${id}/materials/${pm.id}`); invalidate(); },
                        })}><Trash2 size={18} /></button>
                    )}
                  </div>
                  {!finished && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <GhostButton onClick={() => {
                        setRowAction(rowAction === `plan-${pm.id}` ? null : `plan-${pm.id}`);
                        setRowQty(pm.planned_qty ? String(pm.planned_qty) : "");
                      }}>{t("План")}</GhostButton>
                      {pm.material_id && (
                        <>
                          <GhostButton onClick={() => { setRowAction(rowAction === `res-${pm.id}` ? null : `res-${pm.id}`); setRowQty(String(Math.max(0, Number(pm.planned_qty) - Number(pm.reserved_qty || 0)) || "")); }}>{t("Зарезервировать")}</GhostButton>
                          <GhostButton onClick={() => { setRowAction(rowAction === `con-${pm.id}` ? null : `con-${pm.id}`); setRowQty(""); }}>{t("Списать факт")}</GhostButton>
                        </>
                      )}
                    </div>
                  )}
                  {rowAction === `plan-${pm.id}` && (
                    <div className="mt-3 flex gap-2">
                      <input className={inputCls} inputMode="decimal" value={rowQty}
                        onChange={(e) => setRowQty(e.target.value)} placeholder="2,2"
                        aria-label={t("Плановый расход")} />
                      <PrimaryButton onClick={async () => {
                        const norm = rowQty.trim().replace(",", ".");
                        const val = Number(norm);
                        if (!Number.isFinite(val) || val < 0) {
                          toast(t("Укажите корректное количество"), "error");
                          return;
                        }
                        try {
                          await patch(`/api/v1/projects/${id}/materials/${pm.id}`, {
                            material_id: pm.material_id || null,
                            temp_name: pm.temp_name || "",
                            planned_qty: norm || "0",
                            unit: pm.unit,
                            planned_unit_cost: pm.planned_unit_cost ?? null,
                          });
                          setRowAction(null); setRowQty("");
                          invalidate();
                          qc.invalidateQueries({ queryKey: ["shopping"] });
                          toast(t("План обновлён"));
                        } catch (e) {
                          toast(e instanceof Error ? e.message : t("Ошибка"), "error");
                        }
                      }}>{t("Сохранить")}</PrimaryButton>
                    </div>
                  )}
                  {rowAction === `res-${pm.id}` && (
                    <div className="mt-3 flex gap-2">
                      <input className={inputCls} inputMode="decimal" value={rowQty} onChange={(e) => setRowQty(e.target.value)} aria-label={t("Количество резерва")} />
                      <PrimaryButton onClick={() => doRowAction("reserve", pm)}>{t("Резерв")}</PrimaryButton>
                    </div>
                  )}
                  {rowAction === `con-${pm.id}` && (
                    <div className="mt-3 flex gap-2">
                      <input className={inputCls} inputMode="decimal" placeholder={t("Факт")} value={rowQty} onChange={(e) => setRowQty(e.target.value)} aria-label={t("Фактически израсходовано")} />
                      <input className={inputCls} inputMode="decimal" placeholder={t("Отходы")} value={rowWaste} onChange={(e) => setRowWaste(e.target.value)} aria-label={t("Количество отходов")} />
                      <PrimaryButton onClick={() => doRowAction("consume", pm)}>{t("Списать")}</PrimaryButton>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section id="project-cost" className="order-5 scroll-mt-24 rounded-md bg-[var(--color-surface)] p-4" aria-label={t("Себестоимость")}>
        <h2 className="font-display text-2xl">{t("Себестоимость")}</h2>
        {cost.has_unknown_costs && (
          <p className="mt-2 rounded-sm bg-[var(--color-tertiary-container)] text-[var(--color-on-tertiary-container)] px-4 py-2 text-sm">
            {t("Расчёт неполный: часть цен или почасовой ставки не указана. Неизвестное значение не считается нулём.")}
          </p>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--color-muted)]">
                <th className="py-2 pr-3 font-medium">{t("Позиция")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("План")}</th>
                <th className="py-2 text-right font-medium">{t("Факт")}</th>
              </tr>
            </thead>
            <tbody className="[&>tr]:border-t [&>tr]:border-[var(--color-line)]">
              {(cost.planned_material_lines || []).map((l: AnyRec, i: number) => (
                <tr key={i}><td className="py-2 pr-3">{l.name}, {num(l.qty)} {UNITS[l.unit] || l.unit}</td>
                  <td className="py-2 pr-3 text-right">{l.total !== null ? money(l.total) : "—"}</td><td /></tr>
              ))}
              {(cost.actual_material_lines || []).map((l: AnyRec, i: number) => (
                <tr key={`a${i}`}><td className="py-2 pr-3">{l.name}, {num(l.qty)} {UNITS[l.unit] || l.unit}{l.waste_qty ? t(" (отходы {{qty}})", { qty: num(l.waste_qty) }) : ""}</td>
                  <td /><td className="py-2 text-right">{l.total !== null ? money(l.total) : "—"}</td></tr>
              ))}
              <tr><td className="py-2 pr-3">{t("Работа")}, {t("план")} {durationRu(cost.planned_duration_seconds || 0)} / {t("факт")} {durationRu(cost.actual_duration_seconds || 0)}</td>
                <td className="py-2 pr-3 text-right">{cost.planned_labor !== null && cost.planned_labor !== undefined ? money(cost.planned_labor) : "—"}</td>
                <td className="py-2 text-right">{money(cost.labor_cost)}</td></tr>
              <tr><td className="py-2 pr-3">{t("Дополнительные расходы")}</td><td /><td className="py-2 text-right">{money(cost.expenses_total)}</td></tr>
              {!!cost.pattern_cost_share && (
                <tr><td className="py-2 pr-3">{t("Доля стоимости выкройки")}</td><td /><td className="py-2 text-right">{money(cost.pattern_cost_share)}</td></tr>
              )}
              <tr className="font-bold"><td className="py-2 pr-3">{t("Итого")}</td>
                <td className="py-2 pr-3 text-right">{money(cost.planned_total)}</td>
                <td className="py-2 text-right">{money(cost.actual_total)} <span className="inline-flex items-center gap-1 font-normal text-[var(--color-muted)]">({cost.delta_total >= 0 ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />} {t("разница")} {money(cost.delta_total)})</span></td></tr>
            </tbody>
          </table>
        </div>

        {!finished && (
          <form className="mt-4 space-y-2" noValidate onSubmit={async (e) => {
            e.preventDefault();
            const next: typeof expenseErrors = {};
            if (!expenseName.trim()) next.name = t("Укажите название");
            if (!(Number(expenseAmount.replace(",", ".")) > 0)) next.amount = t("Укажите сумму");
            setExpenseErrors(next);
            if (Object.keys(next).length) return;
            await post(`/api/v1/projects/${id}/expenses`, { name: expenseName, amount: expenseAmount });
            setExpenseName(""); setExpenseAmount(""); setExpenseErrors({}); invalidate(); toast(t("Расход добавлен"));
          }}>
            <div className="flex flex-wrap gap-2">
              <input className={`${inputCls} min-w-40 flex-1`} placeholder={t("Расход: выкройка, доставка…")} value={expenseName}
                onChange={(e) => { setExpenseName(e.target.value); setExpenseErrors((x) => ({ ...x, name: undefined })); }} aria-label={t("Название расхода")} />
              <input className={`${inputCls} w-32`} inputMode="decimal" placeholder={t("Сумма")} value={expenseAmount}
                onChange={(e) => { setExpenseAmount(e.target.value); setExpenseErrors((x) => ({ ...x, amount: undefined })); }} aria-label={t("Сумма расхода")} />
              <PrimaryButton type="submit">{t("Добавить")}</PrimaryButton>
            </div>
            {expenseErrors.name && <p className="text-xs text-[var(--color-error)]" role="alert">{expenseErrors.name}</p>}
            {expenseErrors.amount && <p className="text-xs text-[var(--color-error)]" role="alert">{expenseErrors.amount}</p>}
          </form>
        )}
        {(p.expenses || []).length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {p.expenses.map((e: AnyRec) => (
              <li key={e.id} className="flex justify-between"><span>{e.name}</span><span className="font-medium">{money(e.amount)}</span></li>
            ))}
          </ul>
        )}

        <div className="mt-4 border-t border-[var(--color-line)] pt-4">
          <h3 className="font-semibold">{t("Выкройки")}</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {(p.pattern_links || []).map((l: AnyRec) => (
              <li key={l.id} className="flex justify-between">
                <span>{(patterns.data || []).find((x: AnyRec) => x.id === l.pattern_id)?.name || t("Выкройка")}</span>
                <span>{l.cost_share ? money(l.cost_share) : t("без учёта стоимости")}</span>
              </li>
            ))}
            {(p.pattern_links || []).length === 0 && <li className="text-[var(--color-muted)]">{t("Выкройки не привязаны")}</li>}
          </ul>
          {!finished && (patterns.data || []).length > 0 && (
            <form className="mt-3 space-y-2" noValidate onSubmit={async (e) => {
              e.preventDefault();
              if (patternSaving) return;
              if (!patternId) { setPatternError(t("Выберите выкройку")); return; }
              setPatternError(""); setPatternSaving(true);
              try {
                await post(`/api/v1/projects/${id}/patterns`, { pattern_id: patternId, cost_share: patternShare || null });
                invalidate(); toast(t("Выкройка привязана"));
              } finally {
                setPatternSaving(false);
              }
            }}>
              <div className="flex flex-wrap gap-2">
                <Select className={`${inputCls} w-auto flex-1`} value={patternId}
                  onChange={(e) => { setPatternId(e.target.value); setPatternError(""); }} aria-label={t("Выкройка")}>
                  <option value="">{t("Выбрать выкройку")}</option>
                  {(patterns.data || []).map((x: AnyRec) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
                <input className={`${inputCls} w-36`} inputMode="decimal" placeholder={t("Доля, ₸")} value={patternShare} onChange={(e) => setPatternShare(e.target.value)} aria-label={t("Учитываемая часть стоимости выкройки")} />
                <PrimaryButton type="submit" disabled={patternSaving}>{t("Привязать")}</PrimaryButton>
              </div>
              {patternError && <p className="text-xs text-[var(--color-error)]" role="alert">{patternError}</p>}
            </form>
          )}
        </div>
      </section>

      <section id="project-journal" className="order-6 scroll-mt-24 rounded-md bg-[var(--color-surface)] p-4" aria-label={t("Дневник пошива")}>
        <h2 className="flex items-center gap-2 font-display text-2xl"><Clock3 size={20} /> {t("Дневник пошива")}</h2>
        <form className="mt-3 space-y-2" noValidate onSubmit={async (e) => {
          e.preventDefault();
          if (journalSaving) return;
          if (!journalText.trim()) { setJournalError(t("Введите запись")); return; }
          setJournalError("");
          setJournalSaving(true);
          try {
            await post(`/api/v1/projects/${id}/journal`, { text: journalText, kind: "note" });
            setJournalText(""); invalidate();
          } finally {
            setJournalSaving(false);
          }
        }}>
          <div className="flex flex-wrap gap-2">
            <input className={`${inputCls} min-w-52 flex-1`} placeholder={t("Запись: примерка, проблема, изменение выкройки…")} value={journalText}
              onChange={(e) => { setJournalText(e.target.value); setJournalError(""); }} aria-label={t("Текст записи дневника")} />
            <PrimaryButton type="submit" disabled={journalSaving}>{t("В дневник")}</PrimaryButton>
          </div>
          {journalError && <p className="text-xs text-[var(--color-error)]" role="alert">{journalError}</p>}
        </form>
        <label className="mt-2 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-[var(--color-line)] text-sm font-medium">
          <Camera size={16} /> {t("Фото этапа")}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const media = await uploadMedia(f, "project", id);
            await post(`/api/v1/projects/${id}/journal`, { text: t("Фотография этапа"), kind: "photo", media_ids: [media.id] });
            invalidate();
          }} />
        </label>
        <ol className="mt-4 space-y-3">
          {(p.journal || []).map((j: AnyRec) => (
            <li key={j.id} className="rounded-sm bg-[var(--color-bg)] p-4">
              <div className="text-xs text-[var(--color-muted)]">{dateRu(j.created_at)}</div>
              <p className="mt-1">{j.text}</p>
              {(j.media_ids || []).map((mid: string) => {
                const globalIdx = journalImages.findIndex((im: { src: string }) => im.src.endsWith(mid));
                return (
                  <button key={mid} onClick={() => globalIdx >= 0 && setJournalLightbox(globalIdx)} aria-label={t("Открыть фотографию этапа")}>
                    <img src={`/api/v1/media/${mid}/content?variant=thumb`} alt={t("Этап пошива")} className="mt-2 w-40 rounded-sm object-cover" />
                  </button>
                );
              })}
            </li>
          ))}
          {(p.journal || []).length === 0 && <li className="text-[var(--color-muted)]">{t("Записей пока нет.")}</li>}
        </ol>
      </section>

      {journalLightbox !== null && journalImages.length > 0 && (
        <Lightbox images={journalImages} index={journalLightbox}
          onClose={() => setJournalLightbox(null)} onIndex={setJournalLightbox} />
      )}
      {galleryIndex !== null && gallery.length > 0 && (
        <Lightbox
          images={gallery.map((x: AnyRec) => ({ src: `/api/v1/media/${x.id}/content`, alt: t("Фото изделия") }))}
          index={galleryIndex}
          onClose={() => setGalleryIndex(null)}
          onIndex={setGalleryIndex}
        >
          {gallery[galleryIndex] && p.primary_media_id !== gallery[galleryIndex].id && (
            <PrimaryButton onClick={async () => {
              await patch(`/api/v1/projects/${id}`, { name: p.name, primary_media_id: gallery[galleryIndex].id });
              qc.invalidateQueries({ queryKey: ["project", id] });
              qc.invalidateQueries({ queryKey: ["project-media", id] });
              toast(t("Главное фото изделия обновлено"));
            }}>
              {t("Сделать главным фото")}
            </PrimaryButton>
          )}
        </Lightbox>
      )}
      <AddMaterialSheet projectId={id} open={addMatOpen} onClose={() => setAddMatOpen(false)} />

      <Sheet open={completeOpen} onClose={() => setCompleteOpen(false)} title={t("Завершение изделия")}>
        <div className="space-y-4">
          <p className="text-[var(--color-muted)]">
            {t("Укажите фактический расход. Неиспользованные резервы освободятся, рабочее время зафиксируется, а себестоимость сохранится снимком.")}
          </p>
          {(p.materials || []).filter((pm: AnyRec) => pm.material_id).map((pm: AnyRec) => (
            <Field key={pm.id} label={t("{{name}} (план {{qty}} {{unit}}, уже списано {{used}})", { name: pm.material_name, qty: num(pm.planned_qty), unit: UNITS[pm.unit] || pm.unit, used: num(consumedByPm[pm.id] || 0) })}>
              <input className={inputCls} inputMode="decimal" value={completeQtys[pm.id] || ""}
                onChange={(e) => setCompleteQtys({ ...completeQtys, [pm.id]: e.target.value })} aria-label={t("Фактический расход: {{name}}", { name: pm.material_name })} />
            </Field>
          ))}
          <div className="rounded-sm bg-[var(--color-bg)] p-4 text-sm">
            <div className="flex justify-between"><span>{t("Зафиксированное время")}</span><strong>{durationRu(cost.actual_duration_seconds || 0)}</strong></div>
            <div className="flex justify-between"><span>{t("Стоимость работы")}</span><strong>{money(cost.labor_cost)}</strong></div>
            <div className="flex justify-between"><span>{t("Материалы (факт)")}</span><strong>{money(cost.actual_materials)}</strong></div>
            <div className="flex justify-between"><span>{t("Расходы")}</span><strong>{money(cost.expenses_total)}</strong></div>
            <div className="mt-2 flex justify-between border-t border-[var(--color-line)] pt-2 text-base"><span>{t("Предварительный итог")}</span><strong>{money(cost.actual_total)}</strong></div>
          </div>
          <PrimaryButton className="w-full" onClick={doComplete} disabled={completing}>
            {completing ? t("Сохранение…") : t("Завершить и зафиксировать")}
          </PrimaryButton>
        </div>
      </Sheet>
    </div>
  );
}
