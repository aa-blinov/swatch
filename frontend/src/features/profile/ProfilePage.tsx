import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Camera, Download, FileUp, LogOut, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

import {
  Field, GhostButton, ImgWithFallback, Pill, PrimaryButton, Select, Sheet, inputCls,
} from "../../components/ui";
import { api, del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { PROJECT_STATUSES, UNITS, dateRu, durationRu, money, num } from "../../lib/format";
import { useCategories, useMe, useStages, toast } from "../../lib/hooks";

const TABS = [
  ["stats", "Статистика"], ["shopping", "Список покупок"], ["history", "История операций"],
  ["patterns", "Выкройки"], ["settings", "Настройки"], ["backup", "Резервная копия"],
] as const;

function StatsTab() {
  const [period, setPeriod] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const analyticsUrl = period === "custom" && customFrom && customTo
    ? `/api/v1/analytics?period=custom&from=${customFrom}T00:00:00&to=${customTo}T23:59:59`
    : `/api/v1/analytics?period=${period === "custom" ? "all" : period}`;
  const q = useQuery({ queryKey: ["analytics", analyticsUrl], queryFn: () => get<AnyRec>(analyticsUrl) });
  if (q.isPending) return <p className="text-[var(--color-muted)]">Загрузка статистики…</p>;
  if (q.isError || !q.data) return <p>Не удалось загрузить статистику.</p>;
  const a = q.data;
  const purchases = Object.entries(a.purchases_by_month || {}).map(([month, value]) => ({ month, value }));
  const stages = Object.entries(a.by_stage || {}).map(([name, seconds]) => ({ name, hours: Math.round((Number(seconds) / 360) ) / 10 }));
  const kpis: [string, string][] = [
    ["Стоимость запасов", money(a.inventory_value)],
    ["Зарезервировано", money(a.reserved_value)],
    ["Ткани, м", num(a.fabric_metres)],
    ["Материалов", num(a.materials_total)],
    ["Активных проектов", num(a.active_projects)],
    ["Завершено изделий", num(a.completed_projects)],
    ["Средняя себестоимость", a.avg_project_cost ? money(a.avg_project_cost) : "—"],
    ["Рабочее время", durationRu(a.total_work_seconds || 0)],
    ["Среднее время пошива", a.completed_projects ? durationRu(a.avg_project_seconds) : "—"],
    ["Списано материалов", money(a.consumed_material_value)],
    ["Стоимость своего труда", money(a.labor_value)],
  ];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[["month", "Месяц"], ["quarter", "Квартал"], ["year", "Год"], ["all", "Всё время"], ["custom", "Свой период"]].map(([k, v]) => (
          <Pill key={k} active={period === k} onClick={() => setPeriod(k)}>{v}</Pill>
        ))}
        {period === "custom" && (
          <span className="flex flex-wrap items-center gap-2">
            <input type="date" className={`${inputCls} w-auto rounded-full`} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="Дата начала периода" />
            <span className="text-[var(--color-muted)]">—</span>
            <input type="date" className={`${inputCls} w-auto rounded-full`} value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="Дата окончания периода" />
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {kpis.map(([label, v]) => (
          <div key={label} className="rounded-3xl bg-[var(--color-surface)] p-4">
            <div className="text-[22px] font-bold tabular-nums tracking-tight">{v}</div>
            <div className="text-sm text-[var(--color-muted)]">{label}</div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-xl">Покупки по месяцам, ₸</h3>
          {purchases.length ? (
            <div className="mt-3 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={purchases}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="month" />
                  <YAxis width={64} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${num(v / 1000)} тыс.` : String(v))} />
                  <Tooltip formatter={(v: number) => money(v)} />
                  <Bar dataKey="value" fill="#A8B5A2" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="mt-2 text-[var(--color-muted)]">Покупок в периоде пока нет.</p>}
          <p className="mt-2 text-xs text-[var(--color-muted)]">Закупки отделены от стоимости списанных материалов и расчётной стоимости труда.</p>
        </section>
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-xl">Время по этапам, ч</h3>
          <ul className="mt-3 space-y-2">
            {stages.map((s) => (
              <li key={s.name}>
                <div className="flex justify-between text-sm"><span>{s.name}</span><strong>{num(s.hours)}</strong></div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--color-bg)]">
                  <div className="h-full rounded-full bg-[var(--color-powder)]" style={{ width: `${Math.min(100, (s.hours / Math.max(1, ...stages.map((x) => x.hours))) * 100)}%` }} />
                </div>
              </li>
            ))}
            {!stages.length && <li className="text-[var(--color-muted)]">Рабочих сессий в периоде нет.</li>}
          </ul>
          <h3 className="mt-5 font-semibold">Материалы по категориям</h3>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {Object.entries(a.by_category || {}).map(([k, v]) => `${k}: ${v}`).join(" · ") || "—"}
          </p>
        </section>
      </div>

      {(a.stale_materials || []).length > 0 && (
        <section className="mt-6">
          <h3 className="font-display text-2xl">Давно без использования</h3>
          <div className="masonry mt-3">
            {a.stale_materials.map((m: AnyRec) => (
              <div key={m.id} className="overflow-hidden rounded-3xl bg-[var(--color-surface)]">
                <ImgWithFallback src={m.primary_media_url} alt={m.name} />
                <div className="p-3 text-sm">{m.name} · не использовалась {num(m.days_unused)} дн.</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ShoppingTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["shopping"], queryFn: () => get<AnyRec>("/api/v1/shopping") });
  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("m");
  const [cost, setCost] = useState("");
  const [buyState, setBuyState] = useState<Record<string, { qty: string; cost: string; reserve: boolean; width: string }>>({});
  const invalidate = () => qc.invalidateQueries({ queryKey: ["shopping"] });

  const buyDeficit = async (d: AnyRec) => {
    const st = buyState[d.auto_key] || { qty: String(d.qty), cost: "", reserve: true, width: "150" };
    try {
      await post("/api/v1/shopping/purchase-deficit", {
        material_id: d.material_id || null, name: d.name, qty: st.qty, unit: d.unit || unit,
        unit_cost: st.cost || null, project_id: d.project_id || null,
        reserve_for_project: st.reserve, width_mm: st.width ? Math.round(Number(st.width) * 10) : null,
        material_type: "fabric",
      });
      toast("Материал добавлен на склад");
      invalidate();
      qc.invalidateQueries({ queryKey: ["materials"] });
    } catch (e) { toast(e instanceof Error ? e.message : "Ошибка покупки"); }
  };

  if (q.isPending) return <p className="text-[var(--color-muted)]">Загрузка списка покупок…</p>;
  return (
    <div className="space-y-6">
      <section>
        <h3 className="font-display text-2xl">Не хватает для проектов</h3>
        {(q.data?.deficit || []).length === 0 ? (
          <p className="mt-2 text-[var(--color-muted)]">Дефицита нет: запланированные материалы закрыты запасами.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {q.data.deficit.map((d: AnyRec) => {
              const st = buyState[d.auto_key] || { qty: String(d.qty), cost: "", reserve: true, width: "150" };
              const setSt = (patchState: Partial<typeof st>) => setBuyState({ ...buyState, [d.auto_key]: { ...st, ...patchState } });
              return (
                <li key={d.auto_key} className="rounded-3xl bg-[var(--color-surface)] p-4">
                  <div className="font-semibold">{d.name}</div>
                  <div className="text-sm text-[var(--color-muted)]">Нужно ещё {num(d.qty)} {UNITS[d.unit] || d.unit} · проекты: {(d.projects || []).join(", ")}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <input className={inputCls} inputMode="decimal" value={st.qty} onChange={(e) => setSt({ qty: e.target.value })} aria-label="Купленное количество" />
                    <input className={inputCls} inputMode="decimal" placeholder="Цена за ед. ₸" value={st.cost} onChange={(e) => setSt({ cost: e.target.value })} aria-label="Цена покупки за единицу" />
                    <input className={inputCls} inputMode="numeric" placeholder="Ширина см" value={st.width} onChange={(e) => setSt({ width: e.target.value })} aria-label="Ширина ткани, сантиметры" />
                    <PrimaryButton onClick={() => buyDeficit(d)}>Купил(а)</PrimaryButton>
                  </div>
                  <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" checked={st.reserve} onChange={(e) => setSt({ reserve: e.target.checked })} className="h-5 w-5" />
                    Зарезервировать под проект
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="font-display text-2xl">Вручную</h3>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          await post("/api/v1/shopping", { name, qty: qty || null, unit, estimated_cost: cost || null });
          setName(""); setQty(""); setCost(""); invalidate();
        }}>
          <input className={`${inputCls} min-w-44 flex-1`} placeholder="Название" value={name} onChange={(e) => setName(e.target.value)} required aria-label="Название покупки" />
          <input className={`${inputCls} w-28`} inputMode="decimal" placeholder="Кол-во" value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Количество покупки" />
          <Select className={`${inputCls} w-28`} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Единица покупки">
            {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <input className={`${inputCls} w-32`} inputMode="decimal" placeholder="Оценка ₸" value={cost} onChange={(e) => setCost(e.target.value)} aria-label="Ориентировочная стоимость" />
          <PrimaryButton type="submit">В список</PrimaryButton>
        </form>
        <ul className="mt-3 space-y-2">
          {(q.data?.items || []).map((i: AnyRec) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--color-surface)] px-4 py-3">
              <span><strong>{i.name}</strong> {i.qty ? `· ${num(i.qty)} ${UNITS[i.unit] || i.unit}` : ""} {i.estimated_cost ? `· ~${money(i.estimated_cost)}` : ""} <span className="text-[var(--color-muted)]">· {i.status === "purchased" ? "куплено" : "нужно купить"}</span></span>
              <span className="flex gap-1">
                {i.status !== "purchased" && (
                  <GhostButton onClick={async () => {
                    await post(`/api/v1/shopping/${i.id}/purchase`, { name: i.name, qty: i.qty || "1", unit: i.unit, unit_cost: i.estimated_cost || null, project_id: i.project_id || null });
                    invalidate(); qc.invalidateQueries({ queryKey: ["materials"] });
                  }}>Купил(а)</GhostButton>
                )}
                <GhostButton onClick={async () => { await del(`/api/v1/shopping/${i.id}`); invalidate(); }}><Trash2 size={16} /></GhostButton>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function HistoryTab() {
  const q = useQuery({ queryKey: ["movements"], queryFn: () => get<AnyRec>("/api/v1/stock-movements?page_size=100") });
  const labels: Record<string, string> = {
    receipt: "Поступление", consumption: "Списание на изделие", reserve: "Резерв", release_reserve: "Освобождение резерва", adjustment: "Корректировка", damage: "Списание порчи", waste: "Отходы", return: "Возврат",
  };
  if (q.isPending) return <p className="text-[var(--color-muted)]">Загрузка истории…</p>;
  const items = q.data?.items || [];
  return items.length ? (
    <ul className="space-y-2">
      {items.map((mv: AnyRec) => (
        <li key={mv.id} className="flex flex-wrap justify-between gap-2 rounded-2xl bg-[var(--color-surface)] px-4 py-3 text-sm">
          <span><strong>{labels[mv.type] || mv.type}</strong> · {num(mv.qty)} {UNITS[mv.unit] || mv.unit}{mv.unit_cost_snapshot ? ` · ${money(mv.unit_cost_snapshot)}/${UNITS[mv.unit] || mv.unit}` : ""}</span>
          <span className="text-[var(--color-muted)]">{dateRu(mv.created_at)}{mv.comment ? ` · ${mv.comment}` : ""}</span>
        </li>
      ))}
    </ul>
  ) : <p className="text-[var(--color-muted)]">Операций пока нет.</p>;
}

function PatternsTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["patterns"], queryFn: () => get<AnyRec[]>("/api/v1/patterns") });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", project_type: "", author: "", sizes: "", purchase_cost: "", recommended_usage: "", recommended_width_mm: "", recommended_materials: "", url: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["patterns"] });

  return (
    <div>
      <div className="mb-4 flex justify-between">
        <p className="text-[var(--color-muted)]">Купленные и собственные выкройки можно использовать в нескольких изделиях.</p>
        <GhostButton onClick={() => setOpen(true)}><Plus size={16} /> Выкройка</GhostButton>
      </div>
      {(q.data || []).length === 0 ? <p className="text-[var(--color-muted)]">Выкроек пока нет.</p> : (
        <div className="masonry">
          {(q.data || []).map((p: AnyRec) => (
            <div key={p.id} className="overflow-hidden rounded-3xl bg-[var(--color-surface)]">
              <ImgWithFallback src={p.primary_media_url} alt={p.name} />
              <div className="p-3 text-sm">
                <div className="font-semibold text-base">{p.name}</div>
                <div className="text-[var(--color-muted)]">
                  {p.project_type} {p.sizes ? `· ${p.sizes}` : ""} {p.author ? `· ${p.author}` : ""}
                </div>
                {p.recommended_usage && <div>Расход ткани: {p.recommended_usage}</div>}
                {p.purchase_cost && <div>Куплена за {money(p.purchase_cost)}</div>}
                {p.url && <a className="text-[var(--color-success)] underline" href={p.url} target="_blank" rel="noreferrer">Страница выкройки</a>}
                <GhostButton className="mt-2 w-full" onClick={async () => {
                  if (window.confirm("Архивировать выкройку?")) { await del(`/api/v1/patterns/${p.id}`); invalidate(); }
                }}><Trash2 size={16} /> Архивировать</GhostButton>
              </div>
            </div>
          ))}
        </div>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title="Новая выкройка">
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          const pat = await post<AnyRec>("/api/v1/patterns", {
            ...form,
            purchase_cost: form.purchase_cost || null,
            recommended_width_mm: form.recommended_width_mm ? Number(form.recommended_width_mm) * 10 : null,
          });
          if (file) await uploadMedia(file, "pattern", pat.id);
          setOpen(false); setForm({ name: "", project_type: "", author: "", sizes: "", purchase_cost: "", recommended_usage: "", recommended_width_mm: "", recommended_materials: "", url: "", notes: "" }); setFile(null);
          invalidate(); toast("Выкройка сохранена");
        }}>
          <Field label="Название"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Тип изделия"><input className={inputCls} value={form.project_type} onChange={(e) => setForm({ ...form, project_type: e.target.value })} /></Field>
            <Field label="Размеры"><input className={inputCls} value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} placeholder="42–54" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Автор / производитель"><input className={inputCls} value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} /></Field>
            <Field label="Стоимость покупки, ₸"><input className={inputCls} inputMode="decimal" value={form.purchase_cost} onChange={(e) => setForm({ ...form, purchase_cost: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Расход ткани"><input className={inputCls} value={form.recommended_usage} onChange={(e) => setForm({ ...form, recommended_usage: e.target.value })} placeholder="2,2 м при ширине 150" /></Field>
            <Field label="Ширина ткани, см"><input className={inputCls} inputMode="numeric" value={form.recommended_width_mm} onChange={(e) => setForm({ ...form, recommended_width_mm: e.target.value })} /></Field>
          </div>
          <Field label="Рекомендуемые материалы"><textarea className={inputCls} rows={2} value={form.recommended_materials} onChange={(e) => setForm({ ...form, recommended_materials: e.target.value })} /></Field>
          <Field label="Внешняя ссылка"><input className={inputCls} type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>
          <Field label="Инструкция и заметки"><textarea className={inputCls} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-[var(--color-line)] font-medium">
            <Camera size={18} /> Фото или PDF выкройки
            <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          {file && <p className="text-sm text-[var(--color-muted)]">{file.name}</p>}
          <PrimaryButton type="submit" className="w-full">Сохранить выкройку</PrimaryButton>
        </form>
      </Sheet>
    </div>
  );
}

function SettingsTab() {
  const qc = useQueryClient();
  const me = useMe();
  const categories = useCategories();
  const stages = useStages();
  const storage = useQuery({ queryKey: ["storage"], queryFn: () => get<AnyRec[]>("/api/v1/storage-locations") });
  const s = me.data?.settings || {};
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const [rate, setRate] = useState<string | null>(null);
  const [theme, setTheme] = useState<string | null>(null);
  const [tz, setTz] = useState<string | null>(null);
  const [warnH, setWarnH] = useState<string | null>(null);
  const [typesText, setTypesText] = useState<string | null>(null);
  const [newCat, setNewCat] = useState("");
  const [catParent, setCatParent] = useState("");
  const [newStage, setNewStage] = useState("");
  const [newLoc, setNewLoc] = useState("");

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["me"] });
    qc.invalidateQueries({ queryKey: ["categories"] });
    qc.invalidateQueries({ queryKey: ["work-stages"] });
    qc.invalidateQueries({ queryKey: ["storage"] });
  };

  return (
    <div className="space-y-6">
      <form className="space-y-4 rounded-3xl bg-[var(--color-surface)] p-5" onSubmit={async (e) => {
        e.preventDefault();
        await patch("/api/v1/settings", {
          display_name: displayName ?? me.data?.display_name ?? "",
          currency: (currency ?? s.currency ?? "KZT").slice(0, 8),
          timezone: tz ?? s.timezone,
          hourly_rate: rate === null ? s.hourly_rate : (rate === "" ? null : rate),
          theme: theme ?? s.theme,
          long_session_warn_hours: warnH === null ? s.long_session_warn_hours : Number(warnH),
          project_types: typesText === null ? s.project_types : typesText.split("\n").map((x) => x.trim()).filter(Boolean),
          length_unit: s.length_unit, width_unit: s.width_unit,
        });
        invalidateAll(); toast("Настройки сохранены");
      }}>
        <h3 className="font-display text-2xl">Профиль и деньги</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Имя"><input className={inputCls} value={displayName ?? me.data?.display_name ?? ""} onChange={(e) => setDisplayName(e.target.value)} /></Field>
          <Field label="Основная валюта">
            <Select className={inputCls} value={currency ?? s.currency ?? "KZT"} onChange={(e) => setCurrency(e.target.value)} aria-label="Валюта">
              {["KZT", "RUB", "USD", "EUR", "UZS", "KGS"].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Почасовая ставка по умолчанию, ₸/ч">
            <input className={inputCls} inputMode="decimal" value={rate ?? (s.hourly_rate ?? "")} onChange={(e) => setRate(e.target.value)} placeholder="Не задана" />
          </Field>
          <Field label="Тема">
            <Select className={inputCls} value={theme ?? s.theme ?? "system"} onChange={(e) => setTheme(e.target.value)} aria-label="Тема оформления">
              <option value="light">Светлая</option><option value="dark">Тёмная</option><option value="system">Системная</option>
            </Select>
          </Field>
          <Field label="Часовой пояс"><input className={inputCls} value={tz ?? s.timezone ?? "Asia/Almaty"} onChange={(e) => setTz(e.target.value)} /></Field>
          <Field label="Предупреждать о сессии длиннее, часов">
            <input className={inputCls} inputMode="numeric" value={warnH ?? (s.long_session_warn_hours ?? 8)} onChange={(e) => setWarnH(e.target.value)} />
          </Field>
        </div>
        <Field label="Типы изделий (каждый с новой строки)">
          <textarea className={inputCls} rows={5} value={typesText ?? (s.project_types || []).join("\n")} onChange={(e) => setTypesText(e.target.value)} />
        </Field>
        <p className="text-sm text-[var(--color-muted)]">Длина ткани по умолчанию — метры, ширина — сантиметры. Смена валюты не пересчитывает историю.</p>
        <div className="sticky bottom-[calc(9rem+env(safe-area-inset-bottom))] z-10 -mx-5 bg-[var(--color-surface)] px-5 pb-3 pt-3 md:bottom-24">
          <PrimaryButton type="submit" className="w-full">Сохранить настройки</PrimaryButton>
        </div>
      </form>

      <section className="rounded-3xl bg-[var(--color-surface)] p-5">
        <h3 className="font-display text-2xl">Категории</h3>
        <ul className="mt-3 space-y-1 text-sm">
          {(categories.data || []).map((c: AnyRec) => (
            <li key={c.id} className="flex items-center justify-between rounded-xl bg-[var(--color-bg)] px-3 py-2">
              <span>{c.parent_id ? "— " : ""}{c.name}</span>
              <button aria-label={`Архивировать категорию ${c.name}`} className="flex h-12 w-12 items-center justify-center text-red-600 dark:text-red-300"
                onClick={async () => { await del(`/api/v1/categories/${c.id}`); invalidateAll(); }}><Trash2 size={16} /></button>
            </li>
          ))}
        </ul>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          await post("/api/v1/categories", { name: newCat, parent_id: catParent || null });
          setNewCat(""); setCatParent(""); invalidateAll();
        }}>
          <input className={`${inputCls} min-w-44 flex-1`} placeholder="Новая категория" value={newCat} onChange={(e) => setNewCat(e.target.value)} required aria-label="Новая категория" />
          <Select className={`${inputCls} w-auto`} value={catParent} onChange={(e) => setCatParent(e.target.value)} aria-label="Родительская категория">
            <option value="">Верхний уровень</option>
            {(categories.data || []).filter((c: AnyRec) => !c.parent_id).map((c: AnyRec) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <PrimaryButton type="submit">Добавить</PrimaryButton>
        </form>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-2xl">Этапы работы</h3>
          <ul className="mt-3 space-y-1 text-sm">
            {(stages.data || []).map((st: AnyRec) => (
              <li key={st.id} className="flex items-center justify-between rounded-xl bg-[var(--color-bg)] px-3 py-2">
                <span>{st.name}</span>
                <button aria-label={`Удалить этап ${st.name}`} className="flex h-12 w-12 items-center justify-center text-red-600 dark:text-red-300"
                  onClick={async () => { await del(`/api/v1/work-stages/${st.id}`); invalidateAll(); }}><Trash2 size={16} /></button>
              </li>
            ))}
          </ul>
          <form className="mt-3 flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await post("/api/v1/work-stages", { name: newStage });
            setNewStage(""); invalidateAll();
          }}>
            <input className={`${inputCls} flex-1`} placeholder="Новый этап" value={newStage} onChange={(e) => setNewStage(e.target.value)} required aria-label="Новый этап работы" />
            <PrimaryButton type="submit">Добавить</PrimaryButton>
          </form>
        </section>
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-2xl">Места хранения</h3>
          <ul className="mt-3 space-y-1 text-sm">
            {(storage.data || []).map((l: AnyRec) => (
              <li key={l.id} className="rounded-xl bg-[var(--color-bg)] px-3 py-2">{l.name}</li>
            ))}
          </ul>
          <form className="mt-3 flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await post("/api/v1/storage-locations", { name: newLoc });
            setNewLoc(""); invalidateAll();
          }}>
            <input className={`${inputCls} flex-1`} placeholder="Например, комод в спальне" value={newLoc} onChange={(e) => setNewLoc(e.target.value)} required aria-label="Новое место хранения" />
            <PrimaryButton type="submit">Добавить</PrimaryButton>
          </form>
        </section>
      </div>
    </div>
  );
}

function BackupTab() {
  const exportBackup = async () => {
    const res = await fetch("/api/v1/backup/export", { credentials: "same-origin" });
    if (!res.ok) { toast("Не удалось создать резервную копию"); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "swatch-backup.zip";
    a.click();
    URL.revokeObjectURL(url);
    toast("Резервная копия скачана (данные + фотографии)");
  };
  const doImport = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const m = document.cookie.match(/(?:^|;\s*)swatch_csrf=([^;]*)/);
      const res = await fetch("/api/v1/backup/import", {
        method: "POST", body: buf, credentials: "same-origin",
        headers: { "Content-Type": "application/octet-stream", ...(m ? { "X-CSRF-Token": decodeURIComponent(m[1]) } : {}) },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message || "Ошибка импорта");
      toast("Резервная копия импортирована");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Ошибка импорта");
    }
  };
  const downloadCsv = async (path: string, filename: string) => {
    const res = await fetch(path, { credentials: "same-origin" });
    if (!res.ok) { toast("Не удалось сформировать CSV"); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-[var(--color-surface)] p-5">
        <h3 className="font-display text-2xl">Экспорт таблиц (CSV)</h3>
        <p className="mt-2 text-[var(--color-muted)]">
          Материалы с остатками, журнал складских операций и изделия с фактической себестоимостью.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <GhostButton onClick={() => downloadCsv("/api/v1/export/materials.csv", "materials.csv")}><Download size={16} /> Материалы</GhostButton>
          <GhostButton onClick={() => downloadCsv("/api/v1/export/stock-movements.csv", "stock-movements.csv")}><Download size={16} /> Операции склада</GhostButton>
          <GhostButton onClick={() => downloadCsv("/api/v1/export/projects.csv", "projects.csv")}><Download size={16} /> Изделия</GhostButton>
        </div>
      </section>
      <section className="rounded-3xl bg-[var(--color-surface)] p-5">
        <h3 className="font-display text-2xl">Полная резервная копия</h3>
        <p className="mt-2 text-[var(--color-muted)]">
          Архив содержит данные всех таблиц и фотографии, а также заголовок с контрольной суммой SHA-256.
          Храните копию отдельно от телефона. Восстановление на отдельной базе описано в README.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <PrimaryButton onClick={exportBackup}><Download size={18} /> Скачать архив</PrimaryButton>
          <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-full border border-[var(--color-line)] px-5 font-medium">
            <FileUp size={18} /> Импортировать копию
            <input type="file" accept=".zip,application/json" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); }} />
          </label>
        </div>
      </section>
      <p className="text-sm text-[var(--color-muted)]">
        Статусы изделий для справки: {Object.values(PROJECT_STATUSES).join(", ")}.
      </p>
    </div>
  );
}

export function ProfilePage() {
  const navigate = useNavigate();
  const me = useMe();
  const [tab, setTab] = useState<string>("stats");
  const logout = useMutation({
    mutationFn: () => api("/api/v1/auth/logout", { method: "POST" }),
    onSuccess: () => navigate({ to: "/login" }),
  });
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight md:text-4xl">Профиль</h1>
          <p className="truncate text-[13px] leading-snug text-[var(--color-muted)] md:text-base">
            {me.data?.display_name || me.data?.username || "Владелец мастерской"}
            {me.data?.settings?.hourly_rate ? ` · ставка ${money(me.data.settings.hourly_rate)}/ч` : ""}
          </p>
        </div>
        <GhostButton className="shrink-0" onClick={() => logout.mutate()}><LogOut size={16} /> Выйти</GhostButton>
      </div>
      <div className="no-scrollbar mb-6 flex gap-2 overflow-x-auto border-b border-[var(--color-line)] md:gap-6" role="tablist" aria-label="Разделы профиля">
        {TABS.map(([k, v]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`relative min-h-12 shrink-0 px-3 text-sm font-medium transition ${tab === k ? "text-[var(--color-ink)]" : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"}`}
          >
            {v}
            {tab === k && <span className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-[var(--color-ink)]" aria-hidden="true" />}
          </button>
        ))}
      </div>
      {tab === "stats" && <StatsTab />}
      {tab === "shopping" && <ShoppingTab />}
      {tab === "history" && <HistoryTab />}
      {tab === "patterns" && <PatternsTab />}
      {tab === "settings" && <SettingsTab />}
      {tab === "backup" && <BackupTab />}
    </div>
  );
}
