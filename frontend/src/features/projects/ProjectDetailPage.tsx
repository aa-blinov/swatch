import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Camera, CheckCircle2, Clock3, Pause, Play, Plus, Square, Star, Trash2, TrendingDown, TrendingUp,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  Field, GhostButton, ImgWithFallback, Lightbox, Pill, PrimaryButton, Select, Sheet, SkeletonGrid, inputCls,
} from "../../components/ui";
import { useActiveSession } from "../timer/useTimer";
import { del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { PROJECT_STATUSES, UNITS, clock, dateRu, durationRu, money, num } from "../../lib/format";
import { useStages, toast } from "../../lib/hooks";
import { useTranslation } from "react-i18next";

/* ---------------- таймер ---------------- */
function TimerPanel({ project, sessions }: { project: AnyRec; sessions: AnyRec[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { session, act } = useActiveSession();
  const stages = useStages();
  const [stageId, setStageId] = useState("");
  const [manH, setManH] = useState("");
  const [manM, setManM] = useState("");
  const [editSid, setEditSid] = useState<string | null>(null);
  const [editMin, setEditMin] = useState("");
  const [rateInput, setRateInput] = useState(project.hourly_rate != null ? String(project.hourly_rate) : "");
  useEffect(() => {
    setRateInput(project.hourly_rate != null ? String(project.hourly_rate) : "");
  }, [project.hourly_rate]);

  const mine = session && session.project_id === project.id ? session : null;
  const elapsedNow = mine
    ? mine.status === "running" && mine.started_at
      ? mine.accumulated_seconds + Math.max(0, Math.floor((Date.now() - new Date(mine.started_at).getTime()) / 1000))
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

  const startOrChange = async () => {
    try {
      if (mine && (mine.status === "running" || mine.status === "paused")) {
        await act("pause", { session_id: mine.id }, null).catch(() => undefined);
        const done = await post(`/api/v1/work-sessions/${mine.id}/complete`, {});
        void done;
        const s = await post("/api/v1/work-sessions/start", { project_id: project.id, stage_id: stageId || null });
        void s;
      } else {
        await post("/api/v1/work-sessions/start", { project_id: project.id, stage_id: stageId || null });
      }
      invalidate();
      toast(t("Сессия запущена"));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Не удалось запустить таймер"));
    }
  };

  return (
    <section id="project-timer" className="order-3 scroll-mt-24 rounded-3xl bg-[var(--color-surface)] p-5" aria-label={t("Таймер работы")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-2xl">{t("Рабочее время")}</h2>
        <span className="rounded-full bg-[var(--color-bg)] px-3 py-1 text-sm font-medium">
          {rate ? `${num(rate)} ₸/ч` : t("ставка не задана")}
        </span>
      </div>
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const value = rateInput.trim() ? Number(rateInput.replace(",", ".")) : null;
            if (value !== null && Number.isNaN(value)) { toast(t("Ставка должна быть числом")); return; }
            await patch(`/api/v1/projects/${project.id}`, { name: project.name, hourly_rate: value });
            invalidate();
            toast(t("Ставка изделия сохранена"));
          } catch (err) {
            toast(err instanceof Error ? err.message : t("Не удалось сохранить ставку"));
          }
        }}
      >
        <label className="text-sm font-medium text-[var(--color-muted)]" htmlFor="project-rate">{t("Ставка изделия, ₸/ч")}</label>
        <input
          id="project-rate"
          className="min-h-12 w-32 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] px-4"
          inputMode="decimal" placeholder={t("не задана")} value={rateInput}
          onChange={(e) => setRateInput(e.target.value)} aria-label={t("Почасовая ставка изделия")}
        />
        <PrimaryButton type="submit">{t("Сохранить ставку")}</PrimaryButton>
        <p className="w-full text-xs leading-snug text-[var(--color-muted)]">
          {t("Новые сессии возьмут эту ставку. Уже записанное время и завершённые изделия не изменятся.")}
        </p>
      </form>
      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-2xl bg-[var(--color-bg)] p-3">
          <div className="font-mono text-2xl font-bold tabular-nums">{clock(elapsedNow)}</div>
          <div className="text-xs text-[var(--color-muted)]">{t("Текущая сессия")}{mine?.stage_name ? ` · ${mine.stage_name}` : ""}</div>
        </div>
        <div className="rounded-2xl bg-[var(--color-bg)] p-3">
          <div className="text-2xl font-bold">{durationRu(totalSeconds)}</div>
          <div className="text-xs text-[var(--color-muted)]">{t("Всего над изделием")}{runningCost !== null ? t("· работа {{cost}}", { cost: money(runningCost) }) : ""}</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Select className={`${inputCls} w-auto flex-1`} value={stageId} onChange={(e) => setStageId(e.target.value)} aria-label={t("Этап работы")}>
          <option value="">{t("Без этапа")}</option>
          {(stages.data || []).map((s: AnyRec) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        {!mine ? (
          <PrimaryButton onClick={startOrChange}><Play size={18} /> {t("Начать работу")}</PrimaryButton>
        ) : (
          <>
            {mine.status === "running" ? (
              <GhostButton onClick={async () => { await act("pause", { session_id: mine.id }, { ...mine, status: "paused", started_at: null, accumulated_seconds: elapsedNow }); invalidate(); }}>
                <Pause size={18} /> {t("Пауза")}
              </GhostButton>
            ) : (
              <PrimaryButton onClick={async () => { await act("resume", { session_id: mine.id }, { ...mine, status: "running", started_at: new Date().toISOString() }); invalidate(); }}>
                <Play size={18} /> {t("Продолжить")}
              </PrimaryButton>
            )}
            <GhostButton onClick={async () => { await act("complete", { session_id: mine.id }, null); invalidate(); toast(t("Сессия завершена")); }}>
              <Square size={16} /> {t("Завершить")}
            </GhostButton>
            <GhostButton onClick={startOrChange}>{t("Сменить этап")}</GhostButton>
          </>
        )}
      </div>
      {session && session.project_id !== project.id && (
        <p className="mt-3 rounded-2xl bg-[var(--color-powder)] px-4 py-3 text-sm">
          {t("Активна сессия по другому изделию — завершите её в панели внизу экрана, чтобы начать эту.")}
        </p>
      )}

      <details className="mt-4">
        <summary className="cursor-pointer py-2 font-semibold">{t("Добавить время вручную")}</summary>
        <form className="mt-2 flex gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const secs = (Number(manH || 0) * 60 + Number(manM || 0)) * 60;
          if (!secs) { toast(t("Укажите продолжительность")); return; }
          await post("/api/v1/work-sessions/manual", { project_id: project.id, duration_seconds: secs, stage_id: stageId || null });
          invalidate(); setManH(""); setManM(""); toast(t("Время добавлено"));
        }}>
          <input className={inputCls} inputMode="numeric" placeholder={t("Часы")} value={manH} onChange={(e) => setManH(e.target.value)} aria-label={t("Часы вручную")} />
          <input className={inputCls} inputMode="numeric" placeholder={t("Минуты")} value={manM} onChange={(e) => setManM(e.target.value)} aria-label={t("Минуты вручную")} />
          <PrimaryButton type="submit">{t("Добавить")}</PrimaryButton>
        </form>
      </details>

      {sessions.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm">
          {sessions.map((s: AnyRec) => (
            <li key={s.id} className="rounded-2xl bg-[var(--color-bg)] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{dateRu(s.created_at)} · {s.stage_name || t("Без этапа")} · {durationRu(s.elapsed_seconds || s.duration_seconds || 0)}</span>
                <span className="text-[var(--color-muted)]">
                  {s.hourly_rate ? `${money(s.labor_cost)} · ` : t("ставка не задана ·")}
                  {s.source === "manual" ? t("вручную") : t("таймер")} · {s.status}
                </span>
              </div>
              {s.status === "completed" && editSid !== s.id && (
                <div className="mt-2 flex gap-2">
                  <GhostButton onClick={() => { setEditSid(s.id); setEditMin(String(Math.round((s.duration_seconds || 0) / 60))); }}>{t("Исправить время")}</GhostButton>
                  <GhostButton onClick={async () => {
                    if (window.confirm(t("Удалить запись рабочего времени?"))) {
                      await del(`/api/v1/work-sessions/${s.id}`); invalidate();
                    }
                  }}><Trash2 size={16} /></GhostButton>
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
    queryKey: ["materials-picker"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=100&has_stock=true"),
    enabled: open,
  });
  const [mode, setMode] = useState<"catalog" | "temp">("catalog");
  const [selected, setSelected] = useState<AnyRec | null>(null);
  const [qty, setQty] = useState("");
  const [reserve, setReserve] = useState(true);
  const [tempName, setTempName] = useState("");
  const [tempCost, setTempCost] = useState("");
  const [tempUnit, setTempUnit] = useState("m");

  const reset = () => { setSelected(null); setQty(""); setTempName(""); setTempCost(""); };
  const invalidate = () => qc.invalidateQueries({ queryKey: ["project", projectId] });

  const addCatalog = async () => {
    if (!selected || !qty) return;
    try {
      const pm = await post<AnyRec>(`/api/v1/projects/${projectId}/materials`, {
        material_id: selected.id, planned_qty: qty, unit: selected.base_unit,
        planned_unit_cost: selected.unit_cost || null,
      });
      if (reserve && Number(qty) > 0) {
        await post("/api/v1/reservations", {
          project_id: projectId, material_id: selected.id, qty,
          unit: selected.base_unit, project_material_id: pm.id,
        }).catch((e: Error) => toast(e.message));
      }
      reset(); invalidate(); toast(t("Материал добавлен в изделие"));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Ошибка"));
    }
  };

  return (
    <Sheet open={open} onClose={() => { onClose(); reset(); }} title={t("Добавить материал")}>
      <div className="mb-4 flex gap-2">
        <Pill active={mode === "catalog"} onClick={() => setMode("catalog")}>{t("Из каталога")}</Pill>
        <Pill active={mode === "temp"} onClick={() => setMode("temp")}>{t("Пока нет в каталоге")}</Pill>
      </div>
      {mode === "catalog" ? (
        <div className="space-y-4">
          {!selected ? (
            <div className="grid max-h-[50dvh] grid-cols-3 gap-2 overflow-y-auto pr-1">
              {(catalog.data?.items || []).map((m: AnyRec) => (
                <button key={m.id} onClick={() => setSelected(m)} className="overflow-hidden rounded-2xl bg-[var(--color-bg)] text-left">
                  <ImgWithFallback src={m.primary_media_url} alt={m.name} />
                  <span className="block p-2 text-xs font-medium leading-tight">{m.name}
                    <span className="block font-normal text-[var(--color-muted)]">{t("своб.")} {num(m.free_qty)} {UNITS[m.base_unit] || m.base_unit}</span>
                  </span>
                </button>
              ))}
              {(catalog.data?.items || []).length === 0 && <p className="col-span-3 text-[var(--color-muted)]">{t("В каталоге нет материалов с остатком.")}</p>}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="font-semibold">{selected.name}</p>
              <p className="text-sm text-[var(--color-muted)]">
                {t("Фактически:")} {num(selected.actual_qty)} {UNITS[selected.base_unit]} · {t("свободно:")} {num(selected.free_qty)} {UNITS[selected.base_unit]}
                {selected.unit_cost ? ` · ${money(selected.unit_cost)}/${UNITS[selected.base_unit]}` : ""}
              </p>
              {(selected.cuts || []).length > 0 && (
                <p className="text-sm">{t("Отрезы:")} {selected.cuts.map((c: AnyRec) => `${(c.remaining_length_mm / 1000).toFixed(2)} ${t("м, ширина")} ${c.width_mm} ${t("мм")}`).join("; ")}</p>
              )}
              <Field label={t("Нужное количество, {{unit}}", { unit: UNITS[selected.base_unit] })}>
                <input className={inputCls} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={t("Например, 2,2")} />
              </Field>
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={reserve} onChange={(e) => setReserve(e.target.checked)} className="h-5 w-5" />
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
              temp_name: tempName.trim(), planned_qty: qty || "0", unit: tempUnit,
              planned_unit_cost: tempCost || null,
            });
            reset(); invalidate(); toast(t("Временная позиция добавлена — она попадёт в список покупок"));
          }}>{t("Добавить")}</PrimaryButton>
        </div>
      )}
    </Sheet>
  );
}

/* ---------------- страница изделия ---------------- */
export function ProjectDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["project", id], queryFn: () => get<AnyRec>(`/api/v1/projects/${id}`) });
  const p = query.data;
  const [addMatOpen, setAddMatOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [journalText, setJournalText] = useState("");
  const [patternId, setPatternId] = useState("");
  const [patternShare, setPatternShare] = useState("");
  const [rowAction, setRowAction] = useState<string | null>(null);
  const [rowQty, setRowQty] = useState("");
  const [rowWaste, setRowWaste] = useState("");
  const [completeQtys, setCompleteQtys] = useState<Record<string, string>>({});
  const [completeKeys] = useState<Record<string, string>>({});

  const patterns = useQuery({ queryKey: ["patterns"], queryFn: () => get<AnyRec[]>("/api/v1/patterns") });
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);
  const mediaQuery = useQuery({
    queryKey: ["project-media", id],
    queryFn: () => get<AnyRec[]>(`/api/v1/media?owner_type=project&owner_id=${id}`),
  });
  const gallery: AnyRec[] = mediaQuery.data || [];
  const { session: activeSession } = useActiveSession();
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
  if (query.isError || !p) return <div className="rounded-3xl bg-[var(--color-surface)] p-8 text-center">{t("Изделие не найдено")}</div>;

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
      toast(e instanceof Error ? e.message : t("Ошибка"));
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
      toast(e instanceof Error ? e.message : t("Не удалось завершить изделие"));
    }
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col space-y-6">
      <Link to="/projects" className="text-sm font-medium text-[var(--color-muted)]">{t("← Изделия")}</Link>
      <div className="order-1 overflow-hidden rounded-3xl bg-[var(--color-surface)]">
        <ImgWithFallback src={p.primary_media_url} alt={p.name} className="max-h-56 md:max-h-96" />
        <div className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl leading-tight md:text-4xl">{p.name}</h1>
              <p className="text-[var(--color-muted)]">
                {p.project_type}{p.size ? t("· размер {{size}}", { size: p.size }) : ""} · {t("создано")} {dateRu(p.created_at)}
              </p>
              {finished && (
                <p className="mt-2 flex items-center gap-2 font-semibold text-[var(--color-success)]">
                  <CheckCircle2 size={18} /> {t("Завершено")}{p.completed_at ? ` ${dateRu(p.completed_at)}` : ""}
                  {p.cost_snapshot ? t("· себестоимость {{cost}}", { cost: money(p.cost_snapshot.total_cost, p.cost_snapshot.currency) }) : ""}
                </p>
              )}
            </div>
            <label className="text-sm">
              <span className="mb-1 block font-medium text-[var(--color-muted)]">{t("Статус")}</span>
              <Select className={`${inputCls} w-auto`} value={p.status} aria-label={t("Статус изделия")}
                onChange={async (e) => {
                  try {
                    await patch(`/api/v1/projects/${id}`, { name: p.name, status: e.target.value });
                    invalidate();
                  } catch (err) {
                    toast(err instanceof Error ? err.message : t("Переход статуса запрещён"));
                  }
                }}>
                {Object.entries(PROJECT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </label>
          </div>
          <label className="mt-4 flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-[var(--color-line)] font-medium">
            <Camera size={18} /> {t("Добавить фото изделия")}
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) { await uploadMedia(f, "project", id); invalidate(); }
            }} />
          </label>
          {!finished && (
            <div className="mt-3 flex flex-wrap gap-2">
              {!activeSession && (
                <PrimaryButton onClick={async () => {
                  try {
                    await post("/api/v1/work-sessions/start", { project_id: id });
                    qc.invalidateQueries({ queryKey: ["active-session"] });
                    qc.invalidateQueries({ queryKey: ["project", id] });
                    toast(t("Таймер запущен"));
                  } catch (e) {
                    toast(e instanceof Error ? e.message : t("Не удалось запустить таймер"));
                  }
                }}><Play size={18} /> {t("Начать работу")}</PrimaryButton>
              )}
              {activeSession?.project_id === id && (
                <GhostButton onClick={() => goToSection("project-timer")}><Clock3 size={18} /> {t("К таймеру")}</GhostButton>
              )}
              {activeSession && activeSession.project_id !== id && (
                <GhostButton onClick={() => goToSection("project-timer")} title={t("Сначала завершите активную сессию в панели внизу экрана")}>
                  <Clock3 size={18} /> {t("Таймер занят")}
                </GhostButton>
              )}
              <PrimaryButton onClick={openComplete}>{t("Завершить изделие")}</PrimaryButton>
              <GhostButton onClick={async () => {
                await patch(`/api/v1/projects/${id}`, { name: p.name, status: "cancelled" });
                invalidate(); toast(t("Проект отменён, резервы освобождены"));
              }}>{t("Отменить проект")}</GhostButton>
              <GhostButton onClick={async () => {
                await patch(`/api/v1/projects/${id}`, { name: p.name, status: "archived" });
                invalidate();
              }}>{t("Архивировать")}</GhostButton>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2" aria-label={t("Разделы изделия")}>
            {([
              ["Материалы", "project-materials"],
              ["Таймер", "project-timer"],
              ["Галерея", "project-gallery"],
              ["Себестоимость", "project-cost"],
              ["Дневник", "project-journal"],
            ] as const).map(([label, target]) => (
              <Pill key={target} active={false} onClick={() => goToSection(target)}>{t(label)}</Pill>
            ))}
          </div>
        </div>
      </div>

      <section id="project-gallery" className="order-4 scroll-mt-24 rounded-3xl bg-[var(--color-surface)] p-5" aria-label={t("Галерея изделия")}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-2xl">{t("Галерея")}{gallery.length ? ` · ${gallery.length}` : ""}</h2>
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
            {t("Фотографий пока нет. Сфотографируйте готовое изделие — фото этапов из дневника тоже появятся здесь.")}
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {gallery.map((x: AnyRec, i: number) => (
              <div key={x.id} className="relative overflow-hidden rounded-2xl">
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
                  onClick={async () => {
                    if (window.confirm(t("Удалить фотографию из галереи?"))) {
                      await del(`/api/v1/media/${x.id}`);
                      qc.invalidateQueries({ queryKey: ["project-media", id] });
                      qc.invalidateQueries({ queryKey: ["project", id] });
                    }
                  }}>
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <TimerPanel project={p} sessions={p.sessions || []} />

      <section id="project-materials" className="order-2 scroll-mt-24 rounded-3xl bg-[var(--color-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl">{t("Материалы изделия")}</h2>
          {!finished && <GhostButton onClick={() => setAddMatOpen(true)}><Plus size={16} /> {t("Добавить материал")}</GhostButton>}
        </div>
        {(p.materials || []).length === 0 ? (
          <p className="mt-3 text-[var(--color-muted)]">{t("Материалов пока нет. Добавьте ткань из каталога или временную позицию для списка покупок.")}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {p.materials.map((pm: AnyRec) => {
              const done = consumedByPm[pm.id] || 0;
              return (
                <li key={pm.id} className="rounded-2xl bg-[var(--color-bg)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      {pm.primary_media_url && (
                        <img src={pm.primary_media_url} alt="" className="h-12 w-12 rounded-xl object-cover" />
                      )}
                      <div>
                        <div className="font-semibold">{pm.material_name || pm.temp_name}</div>
                        <div className="text-sm text-[var(--color-muted)]">
                          {t("План")} {num(pm.planned_qty)} {UNITS[pm.unit] || pm.unit} · {t("резерв")} {num(pm.reserved_qty || 0)} · {t("факт")} {num(done)}
                          {pm.material_id ? ` · свободно ${num(pm.free_qty)}` : t("· временная позиция")}
                        </div>
                      </div>
                    </div>
                    {!finished && pm.material_id && (
                      <button aria-label={t("Удалить материал из изделия")} className="flex h-12 w-12 items-center justify-center rounded-full text-red-600 dark:text-red-300"
                        onClick={async () => {
                          if (window.confirm(t("Убрать материал из изделия? Его резервы будут освобождены."))) {
                            await del(`/api/v1/projects/${id}/materials/${pm.id}`);
                            invalidate();
                          }
                        }}><Trash2 size={18} /></button>
                    )}
                  </div>
                  {!finished && pm.material_id && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <GhostButton onClick={() => { setRowAction(rowAction === `res-${pm.id}` ? null : `res-${pm.id}`); setRowQty(String(Math.max(0, Number(pm.planned_qty) - Number(pm.reserved_qty || 0)) || "")); }}>{t("Зарезервировать")}</GhostButton>
                      <GhostButton onClick={() => { setRowAction(rowAction === `con-${pm.id}` ? null : `con-${pm.id}`); setRowQty(""); }}>{t("Списать факт")}</GhostButton>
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

      <section id="project-cost" className="order-5 scroll-mt-24 rounded-3xl bg-[var(--color-surface)] p-5" aria-label={t("Себестоимость")}>
        <h2 className="font-display text-2xl">{t("Себестоимость")}</h2>
        {cost.has_unknown_costs && (
          <p className="mt-2 rounded-2xl bg-[var(--color-powder)] px-4 py-2 text-sm">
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
                <tr key={i}><td className="py-2 pr-3">{l.name} · {num(l.qty)} {UNITS[l.unit] || l.unit}</td>
                  <td className="py-2 pr-3 text-right">{l.total !== null ? money(l.total) : "—"}</td><td /></tr>
              ))}
              {(cost.actual_material_lines || []).map((l: AnyRec, i: number) => (
                <tr key={`a${i}`}><td className="py-2 pr-3">{l.name} · {num(l.qty)} {UNITS[l.unit] || l.unit}{l.waste_qty ? t(" (отходы {{qty}})", { qty: num(l.waste_qty) }) : ""}</td>
                  <td /><td className="py-2 text-right">{l.total !== null ? money(l.total) : "—"}</td></tr>
              ))}
              <tr><td className="py-2 pr-3">{t("Работа")} · {t("план")} {durationRu(cost.planned_duration_seconds || 0)} / {t("факт")} {durationRu(cost.actual_duration_seconds || 0)}</td>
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
          <form className="mt-4 flex flex-wrap gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await post(`/api/v1/projects/${id}/expenses`, { name: expenseName, amount: expenseAmount });
            setExpenseName(""); setExpenseAmount(""); invalidate(); toast(t("Расход добавлен"));
          }}>
            <input className={`${inputCls} min-w-40 flex-1`} placeholder={t("Расход: выкройка, доставка…")} value={expenseName} onChange={(e) => setExpenseName(e.target.value)} required aria-label={t("Название расхода")} />
            <input className={`${inputCls} w-32`} inputMode="decimal" placeholder={t("Сумма")} value={expenseAmount} onChange={(e) => setExpenseAmount(e.target.value)} required aria-label={t("Сумма расхода")} />
            <PrimaryButton type="submit">{t("Добавить")}</PrimaryButton>
          </form>
        )}
        {(p.expenses || []).length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {p.expenses.map((e: AnyRec) => (
              <li key={e.id} className="flex justify-between"><span>{e.name}</span><span className="font-medium">{money(e.amount)}</span></li>
            ))}
          </ul>
        )}

        <div className="mt-5 border-t border-[var(--color-line)] pt-4">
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
            <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
              e.preventDefault();
              if (!patternId) { toast(t("Выберите выкройку")); return; }
              await post(`/api/v1/projects/${id}/patterns`, { pattern_id: patternId, cost_share: patternShare || null });
              invalidate(); toast(t("Выкройка привязана"));
            }}>
              <Select className={`${inputCls} w-auto flex-1`} value={patternId} onChange={(e) => setPatternId(e.target.value)} required aria-label={t("Выкройка")}>
                <option value="">{t("Выбрать выкройку")}</option>
                {(patterns.data || []).map((x: AnyRec) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
              <input className={`${inputCls} w-36`} inputMode="decimal" placeholder={t("Доля, ₸")} value={patternShare} onChange={(e) => setPatternShare(e.target.value)} aria-label={t("Учитываемая часть стоимости выкройки")} />
              <PrimaryButton type="submit">{t("Привязать")}</PrimaryButton>
            </form>
          )}
        </div>
      </section>

      <section id="project-journal" className="order-6 scroll-mt-24 rounded-3xl bg-[var(--color-surface)] p-5" aria-label={t("Дневник пошива")}>
        <h2 className="flex items-center gap-2 font-display text-2xl"><Clock3 size={20} /> {t("Дневник пошива")}</h2>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          await post(`/api/v1/projects/${id}/journal`, { text: journalText, kind: "note" });
          setJournalText(""); invalidate();
        }}>
          <input className={`${inputCls} min-w-52 flex-1`} placeholder={t("Запись: примерка, проблема, изменение выкройки…")} value={journalText} onChange={(e) => setJournalText(e.target.value)} required aria-label={t("Текст записи дневника")} />
          <PrimaryButton type="submit">{t("В дневник")}</PrimaryButton>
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
            <li key={j.id} className="rounded-2xl bg-[var(--color-bg)] p-4">
              <div className="text-xs text-[var(--color-muted)]">{dateRu(j.created_at)}</div>
              <p className="mt-1">{j.text}</p>
              {(j.media_ids || []).map((mid: string) => {
                const globalIdx = journalImages.findIndex((im: { src: string }) => im.src.endsWith(mid));
                return (
                  <button key={mid} onClick={() => globalIdx >= 0 && setJournalLightbox(globalIdx)} aria-label={t("Открыть фотографию этапа")}>
                    <img src={`/api/v1/media/${mid}/content?variant=thumb`} alt={t("Этап пошива")} className="mt-2 w-40 rounded-2xl object-cover" />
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
            {t("Укажите фактический расход. Неиспользованные резервы будут освобождены, рабочее время зафиксировано, а себестоимость — сохранена снимком.")}
          </p>
          {(p.materials || []).filter((pm: AnyRec) => pm.material_id).map((pm: AnyRec) => (
            <Field key={pm.id} label={t("{{name}} (план {{qty}} {{unit}}, уже списано {{used}})", { name: pm.material_name, qty: num(pm.planned_qty), unit: UNITS[pm.unit] || pm.unit, used: num(consumedByPm[pm.id] || 0) })}>
              <input className={inputCls} inputMode="decimal" value={completeQtys[pm.id] || ""}
                onChange={(e) => setCompleteQtys({ ...completeQtys, [pm.id]: e.target.value })} aria-label={t("Фактический расход: {{name}}", { name: pm.material_name })} />
            </Field>
          ))}
          <div className="rounded-2xl bg-[var(--color-bg)] p-4 text-sm">
            <div className="flex justify-between"><span>{t("Зафиксированное время")}</span><strong>{durationRu(cost.actual_duration_seconds || 0)}</strong></div>
            <div className="flex justify-between"><span>{t("Стоимость работы")}</span><strong>{money(cost.labor_cost)}</strong></div>
            <div className="flex justify-between"><span>{t("Материалы (факт)")}</span><strong>{money(cost.actual_materials)}</strong></div>
            <div className="flex justify-between"><span>{t("Расходы")}</span><strong>{money(cost.expenses_total)}</strong></div>
            <div className="mt-2 flex justify-between border-t border-[var(--color-line)] pt-2 text-base"><span>{t("Предварительный итог")}</span><strong>{money(cost.actual_total)}</strong></div>
          </div>
          <PrimaryButton className="w-full" onClick={doComplete}>{t("Завершить и зафиксировать")}</PrimaryButton>
        </div>
      </Sheet>
    </div>
  );
}
