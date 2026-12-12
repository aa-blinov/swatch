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
import i18n, { changeLanguage } from "../../lib/i18n";
import { PROJECT_STATUSES, UNITS, dateRu, durationRu, money, num } from "../../lib/format";
import { useCategories, useMe, useStages, toast } from "../../lib/hooks";
import { useTranslation } from "react-i18next";

const TABS = [
  ["stats", "Статистика"], ["shopping", "Список покупок"], ["history", "История операций"],
  ["patterns", "Выкройки"], ["settings", "Настройки"], ["backup", "Резервная копия"],
] as const;

function StatsTab() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const analyticsUrl = period === "custom" && customFrom && customTo
    ? `/api/v1/analytics?period=custom&from=${customFrom}T00:00:00&to=${customTo}T23:59:59`
    : `/api/v1/analytics?period=${period === "custom" ? "all" : period}`;
  const q = useQuery({ queryKey: ["analytics", analyticsUrl], queryFn: () => get<AnyRec>(analyticsUrl) });
  if (q.isPending) return <p className="text-[var(--color-muted)]">{t("Загрузка статистики…")}</p>;
  if (q.isError || !q.data) return <p>{t("Не удалось загрузить статистику.")}</p>;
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
          <Pill key={k} active={period === k} onClick={() => setPeriod(k)}>{t(v)}</Pill>
        ))}
        {period === "custom" && (
          <span className="flex flex-wrap items-center gap-2">
            <input type="date" className={`${inputCls} w-auto rounded-full`} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label={t("Дата начала периода")} />
            <span className="text-[var(--color-muted)]">—</span>
            <input type="date" className={`${inputCls} w-auto rounded-full`} value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label={t("Дата окончания периода")} />
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {kpis.map(([label, v]) => (
          <div key={t(label)} className="rounded-3xl bg-[var(--color-surface)] p-4">
            <div className="text-[22px] font-bold tabular-nums tracking-tight">{v}</div>
            <div className="text-sm text-[var(--color-muted)]">{t(label)}</div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-xl">{t("Покупки по месяцам, ₸")}</h3>
          {purchases.length ? (
            <div className="mt-3 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={purchases}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="month" />
                  <YAxis width={64} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${num(v / 1000)} ${t("тыс.")}` : String(v))} />
                  <Tooltip formatter={(v: number) => money(v)} />
                  <Bar dataKey="value" fill="#A8B5A2" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="mt-2 text-[var(--color-muted)]">{t("Покупок в периоде пока нет.")}</p>}
          <p className="mt-2 text-xs text-[var(--color-muted)]">{t("Закупки отделены от стоимости списанных материалов и расчётной стоимости труда.")}</p>
        </section>
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-xl">{t("Время по этапам, ч")}</h3>
          <ul className="mt-3 space-y-2">
            {stages.map((s) => (
              <li key={s.name}>
                <div className="flex justify-between text-sm"><span>{s.name}</span><strong>{num(s.hours)}</strong></div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--color-bg)]">
                  <div className="h-full rounded-full bg-[var(--color-powder)]" style={{ width: `${Math.min(100, (s.hours / Math.max(1, ...stages.map((x) => x.hours))) * 100)}%` }} />
                </div>
              </li>
            ))}
            {!stages.length && <li className="text-[var(--color-muted)]">{t("Рабочих сессий в периоде нет.")}</li>}
          </ul>
          <h3 className="mt-5 font-semibold">{t("Материалы по категориям")}</h3>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {Object.entries(a.by_category || {}).map(([k, v]) => `${k}: ${v}`).join(" · ") || "—"}
          </p>
        </section>
      </div>

      {(a.stale_materials || []).length > 0 && (
        <section className="mt-6">
          <h3 className="font-display text-2xl">{t("Давно без использования")}</h3>
          <div className="masonry mt-3">
            {a.stale_materials.map((m: AnyRec) => (
              <div key={m.id} className="overflow-hidden rounded-3xl bg-[var(--color-surface)]">
                <ImgWithFallback src={m.primary_media_url} alt={m.name} />
                <div className="p-3 text-sm">{m.name} · {t("не использовалась")} {num(m.days_unused)} {t("дн.")}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ShoppingTab() {
  const { t } = useTranslation();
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
      toast(t("Материал добавлен на склад"));
      invalidate();
      qc.invalidateQueries({ queryKey: ["materials"] });
    } catch (e) { toast(e instanceof Error ? e.message : t("Ошибка покупки")); }
  };

  if (q.isPending) return <p className="text-[var(--color-muted)]">{t("Загрузка списка покупок…")}</p>;
  return (
    <div className="space-y-6">
      <section>
        <h3 className="font-display text-2xl">{t("Не хватает для проектов")}</h3>
        {(q.data?.deficit || []).length === 0 ? (
          <p className="mt-2 text-[var(--color-muted)]">{t("Дефицита нет: запланированные материалы закрыты запасами.")}</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {q.data.deficit.map((d: AnyRec) => {
              const st = buyState[d.auto_key] || { qty: String(d.qty), cost: "", reserve: true, width: "150" };
              const setSt = (patchState: Partial<typeof st>) => setBuyState({ ...buyState, [d.auto_key]: { ...st, ...patchState } });
              return (
                <li key={d.auto_key} className="rounded-3xl bg-[var(--color-surface)] p-4">
                  <div className="font-semibold">{d.name}</div>
                  <div className="text-sm text-[var(--color-muted)]">{t("Нужно ещё")} {num(d.qty)} {UNITS[d.unit] || d.unit} · {t("проекты:")} {(d.projects || []).join(", ")}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <input className={inputCls} inputMode="decimal" value={st.qty} onChange={(e) => setSt({ qty: e.target.value })} aria-label={t("Купленное количество")} />
                    <input className={inputCls} inputMode="decimal" placeholder={t("Цена за ед. ₸")} value={st.cost} onChange={(e) => setSt({ cost: e.target.value })} aria-label={t("Цена покупки за единицу")} />
                    <input className={inputCls} inputMode="numeric" placeholder={t("Ширина см")} value={st.width} onChange={(e) => setSt({ width: e.target.value })} aria-label={t("Ширина ткани, сантиметры")} />
                    <PrimaryButton onClick={() => buyDeficit(d)}>{t("Купил(а)")}</PrimaryButton>
                  </div>
                  <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" checked={st.reserve} onChange={(e) => setSt({ reserve: e.target.checked })} className="h-5 w-5" />
                    {t("Зарезервировать под проект")}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="font-display text-2xl">{t("Вручную")}</h3>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          await post("/api/v1/shopping", { name, qty: qty || null, unit, estimated_cost: cost || null });
          setName(""); setQty(""); setCost(""); invalidate();
        }}>
          <input className={`${inputCls} min-w-44 flex-1`} placeholder={t("Название")} value={name} onChange={(e) => setName(e.target.value)} required aria-label={t("Название покупки")} />
          <input className={`${inputCls} w-28`} inputMode="decimal" placeholder={t("Кол-во")} value={qty} onChange={(e) => setQty(e.target.value)} aria-label={t("Количество покупки")} />
          <Select className={`${inputCls} w-28`} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label={t("Единица покупки")}>
            {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <input className={`${inputCls} w-32`} inputMode="decimal" placeholder={t("Оценка ₸")} value={cost} onChange={(e) => setCost(e.target.value)} aria-label={t("Ориентировочная стоимость")} />
          <PrimaryButton type="submit">{t("В список")}</PrimaryButton>
        </form>
        <ul className="mt-3 space-y-2">
          {(q.data?.items || []).map((i: AnyRec) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--color-surface)] px-4 py-3">
              <span><strong>{i.name}</strong> {i.qty ? `· ${num(i.qty)} ${UNITS[i.unit] || i.unit}` : ""} {i.estimated_cost ? `· ~${money(i.estimated_cost)}` : ""} <span className="text-[var(--color-muted)]">· {i.status === "purchased" ? t("куплено") : t("нужно купить")}</span></span>
              <span className="flex gap-1">
                {i.status !== "purchased" && (
                  <GhostButton onClick={async () => {
                    await post(`/api/v1/shopping/${i.id}/purchase`, { name: i.name, qty: i.qty || "1", unit: i.unit, unit_cost: i.estimated_cost || null, project_id: i.project_id || null });
                    invalidate(); qc.invalidateQueries({ queryKey: ["materials"] });
                  }}>{t("Купил(а)")}</GhostButton>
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
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["movements"], queryFn: () => get<AnyRec>("/api/v1/stock-movements?page_size=100") });
  const labels: Record<string, string> = {
    receipt: t("Поступление"), consumption: t("Списание на изделие"), reserve: t("Резерв"), release_reserve: t("Освобождение резерва"), adjustment: t("Корректировка"), damage: t("Списание порчи"), waste: t("Отходы"), return: t("Возврат"),
  };
  if (q.isPending) return <p className="text-[var(--color-muted)]">{t("Загрузка истории…")}</p>;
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
  ) : <p className="text-[var(--color-muted)]">{t("Операций пока нет.")}</p>;
}

function PatternsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["patterns"], queryFn: () => get<AnyRec[]>("/api/v1/patterns") });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", project_type: "", author: "", sizes: "", purchase_cost: "", recommended_usage: "", recommended_width_mm: "", recommended_materials: "", url: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["patterns"] });

  return (
    <div>
      <div className="mb-4 flex justify-between">
        <p className="text-[var(--color-muted)]">{t("Купленные и собственные выкройки можно использовать в нескольких изделиях.")}</p>
        <GhostButton onClick={() => setOpen(true)}><Plus size={16} /> {t("Выкройка")}</GhostButton>
      </div>
      {(q.data || []).length === 0 ? <p className="text-[var(--color-muted)]">{t("Выкроек пока нет.")}</p> : (
        <div className="masonry">
          {(q.data || []).map((p: AnyRec) => (
            <div key={p.id} className="overflow-hidden rounded-3xl bg-[var(--color-surface)]">
              <ImgWithFallback src={p.primary_media_url} alt={p.name} />
              <div className="p-3 text-sm">
                <div className="font-semibold text-base">{p.name}</div>
                <div className="text-[var(--color-muted)]">
                  {p.project_type} {p.sizes ? `· ${p.sizes}` : ""} {p.author ? `· ${p.author}` : ""}
                </div>
                {p.recommended_usage && <div>{t("Расход ткани:")} {p.recommended_usage}</div>}
                {p.purchase_cost && <div>{t("Куплена за")} {money(p.purchase_cost)}</div>}
                {p.url && <a className="text-[var(--color-success)] underline" href={p.url} target="_blank" rel="noreferrer">{t("Страница выкройки")}</a>}
                <GhostButton className="mt-2 w-full" onClick={async () => {
                  if (window.confirm(t("Архивировать выкройку?"))) { await del(`/api/v1/patterns/${p.id}`); invalidate(); }
                }}><Trash2 size={16} /> {t("Архивировать")}</GhostButton>
              </div>
            </div>
          ))}
        </div>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={t("Новая выкройка")}>
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          const pat = await post<AnyRec>("/api/v1/patterns", {
            ...form,
            purchase_cost: form.purchase_cost || null,
            recommended_width_mm: form.recommended_width_mm ? Number(form.recommended_width_mm) * 10 : null,
          });
          if (file) await uploadMedia(file, "pattern", pat.id);
          setOpen(false); setForm({ name: "", project_type: "", author: "", sizes: "", purchase_cost: "", recommended_usage: "", recommended_width_mm: "", recommended_materials: "", url: "", notes: "" }); setFile(null);
          invalidate(); toast(t("Выкройка сохранена"));
        }}>
          <Field label={t("Название")}><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Тип изделия")}><input className={inputCls} value={form.project_type} onChange={(e) => setForm({ ...form, project_type: e.target.value })} /></Field>
            <Field label={t("Размеры")}><input className={inputCls} value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} placeholder="42–54" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Автор / производитель")}><input className={inputCls} value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} /></Field>
            <Field label={t("Стоимость покупки, ₸")}><input className={inputCls} inputMode="decimal" value={form.purchase_cost} onChange={(e) => setForm({ ...form, purchase_cost: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Расход ткани")}><input className={inputCls} value={form.recommended_usage} onChange={(e) => setForm({ ...form, recommended_usage: e.target.value })} placeholder={t("2,2 м при ширине 150")} /></Field>
            <Field label={t("Ширина ткани, см")}><input className={inputCls} inputMode="numeric" value={form.recommended_width_mm} onChange={(e) => setForm({ ...form, recommended_width_mm: e.target.value })} /></Field>
          </div>
          <Field label={t("Рекомендуемые материалы")}><textarea className={inputCls} rows={2} value={form.recommended_materials} onChange={(e) => setForm({ ...form, recommended_materials: e.target.value })} /></Field>
          <Field label={t("Внешняя ссылка")}><input className={inputCls} type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>
          <Field label={t("Инструкция и заметки")}><textarea className={inputCls} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-[var(--color-line)] font-medium">
            <Camera size={18} /> {t("Фото или PDF выкройки")}
            <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          {file && <p className="text-sm text-[var(--color-muted)]">{file.name}</p>}
          <PrimaryButton type="submit" className="w-full">{t("Сохранить выкройку")}</PrimaryButton>
        </form>
      </Sheet>
    </div>
  );
}

function SettingsTab() {
  const { t } = useTranslation();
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
        invalidateAll(); toast(t("Настройки сохранены"));
      }}>
        <h3 className="font-display text-2xl">{t("Профиль и деньги")}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("Имя")}><input className={inputCls} value={displayName ?? me.data?.display_name ?? ""} onChange={(e) => setDisplayName(e.target.value)} /></Field>
          <Field label={t("Основная валюта")}>
            <Select className={inputCls} value={currency ?? s.currency ?? "KZT"} onChange={(e) => setCurrency(e.target.value)} aria-label={t("Валюта")}>
              {["KZT", "RUB", "USD", "EUR", "UZS", "KGS"].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label={t("Почасовая ставка по умолчанию, ₸/ч")}>
            <input className={inputCls} inputMode="decimal" value={rate ?? (s.hourly_rate ?? "")} onChange={(e) => setRate(e.target.value)} placeholder={t("Не задана")} />
          </Field>
          <Field label={t("Тема")}>
            <Select className={inputCls} value={theme ?? s.theme ?? "system"} onChange={(e) => setTheme(e.target.value)} aria-label={t("Тема оформления")}>
              <option value="light">{t("Светлая")}</option><option value="dark">{t("Тёмная")}</option><option value="system">{t("Системная")}</option>
            </Select>
          </Field>
          <Field label={t("settings.language")}>
            <Select className={inputCls} value={i18n.language} onChange={(e) => changeLanguage(e.target.value)} aria-label={t("settings.language")}>
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </Select>
          </Field>
          <Field label={t("Часовой пояс")}><input className={inputCls} value={tz ?? s.timezone ?? "Asia/Almaty"} onChange={(e) => setTz(e.target.value)} /></Field>
          <Field label={t("Предупреждать о сессии длиннее, часов")}>
            <input className={inputCls} inputMode="numeric" value={warnH ?? (s.long_session_warn_hours ?? 8)} onChange={(e) => setWarnH(e.target.value)} />
          </Field>
        </div>
        <Field label={t("Типы изделий (каждый с новой строки)")}>
          <textarea className={inputCls} rows={5} value={typesText ?? (s.project_types || []).join("\n")} onChange={(e) => setTypesText(e.target.value)} />
        </Field>
        <p className="text-sm text-[var(--color-muted)]">{t("Длина ткани по умолчанию — метры, ширина — сантиметры. Смена валюты не пересчитывает историю.")}</p>
        <div className="sticky bottom-[calc(9rem+env(safe-area-inset-bottom))] z-10 -mx-5 bg-[var(--color-surface)] px-5 pb-3 pt-3 md:bottom-24">
          <PrimaryButton type="submit" className="w-full">{t("Сохранить настройки")}</PrimaryButton>
        </div>
      </form>

      <div className="mb-6">
        <GhostButton onClick={() => window.dispatchEvent(new Event("swatch-show-onboarding"))}>
          {t("onboarding.showAgain")}
        </GhostButton>
      </div>

      <section className="rounded-3xl bg-[var(--color-surface)] p-5">
        <h3 className="font-display text-2xl">{t("Категории")}</h3>
        <ul className="mt-3 space-y-1 text-sm">
          {(categories.data || []).map((c: AnyRec) => (
            <li key={c.id} className="flex items-center justify-between rounded-xl bg-[var(--color-bg)] px-3 py-2">
              <span>{c.parent_id ? "— " : ""}{c.name}</span>
              <button aria-label={t("Архивировать категорию {{name}}", { name: c.name })} className="flex h-12 w-12 items-center justify-center text-red-600 dark:text-red-300"
                onClick={async () => { await del(`/api/v1/categories/${c.id}`); invalidateAll(); }}><Trash2 size={16} /></button>
            </li>
          ))}
        </ul>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          await post("/api/v1/categories", { name: newCat, parent_id: catParent || null });
          setNewCat(""); setCatParent(""); invalidateAll();
        }}>
          <input className={`${inputCls} min-w-44 flex-1`} placeholder={t("Новая категория")} value={newCat} onChange={(e) => setNewCat(e.target.value)} required aria-label={t("Новая категория")} />
          <Select className={`${inputCls} w-auto`} value={catParent} onChange={(e) => setCatParent(e.target.value)} aria-label={t("Родительская категория")}>
            <option value="">{t("Верхний уровень")}</option>
            {(categories.data || []).filter((c: AnyRec) => !c.parent_id).map((c: AnyRec) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <PrimaryButton type="submit">{t("Добавить")}</PrimaryButton>
        </form>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-2xl">{t("Этапы работы")}</h3>
          <ul className="mt-3 space-y-1 text-sm">
            {(stages.data || []).map((st: AnyRec) => (
              <li key={st.id} className="flex items-center justify-between rounded-xl bg-[var(--color-bg)] px-3 py-2">
                <span>{st.name}</span>
                <button aria-label={t("Удалить этап {{name}}", { name: st.name })} className="flex h-12 w-12 items-center justify-center text-red-600 dark:text-red-300"
                  onClick={async () => { await del(`/api/v1/work-stages/${st.id}`); invalidateAll(); }}><Trash2 size={16} /></button>
              </li>
            ))}
          </ul>
          <form className="mt-3 flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await post("/api/v1/work-stages", { name: newStage });
            setNewStage(""); invalidateAll();
          }}>
            <input className={`${inputCls} flex-1`} placeholder={t("Новый этап")} value={newStage} onChange={(e) => setNewStage(e.target.value)} required aria-label={t("Новый этап работы")} />
            <PrimaryButton type="submit">{t("Добавить")}</PrimaryButton>
          </form>
        </section>
        <section className="rounded-3xl bg-[var(--color-surface)] p-5">
          <h3 className="font-display text-2xl">{t("Места хранения")}</h3>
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
            <input className={`${inputCls} flex-1`} placeholder={t("Например, комод в спальне")} value={newLoc} onChange={(e) => setNewLoc(e.target.value)} required aria-label={t("Новое место хранения")} />
            <PrimaryButton type="submit">{t("Добавить")}</PrimaryButton>
          </form>
        </section>
      </div>
    </div>
  );
}

function BackupTab() {
  const { t } = useTranslation();
  const exportBackup = async () => {
    const res = await fetch("/api/v1/backup/export", { credentials: "same-origin" });
    if (!res.ok) { toast(t("Не удалось создать резервную копию")); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "swatch-backup.zip";
    a.click();
    URL.revokeObjectURL(url);
    toast(t("Резервная копия скачана (данные + фотографии)"));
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
      if (!res.ok) throw new Error(data?.error?.message || t("Ошибка импорта"));
      toast(t("Резервная копия импортирована"));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("Ошибка импорта"));
    }
  };
  const downloadCsv = async (path: string, filename: string) => {
    const res = await fetch(path, { credentials: "same-origin" });
    if (!res.ok) { toast(t("Не удалось сформировать CSV")); return; }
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
        <h3 className="font-display text-2xl">{t("Экспорт таблиц (CSV)")}</h3>
        <p className="mt-2 text-[var(--color-muted)]">
          {t("Материалы с остатками, журнал складских операций и изделия с фактической себестоимостью.")}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <GhostButton onClick={() => downloadCsv("/api/v1/export/materials.csv", "materials.csv")}><Download size={16} /> {t("Материалы")}</GhostButton>
          <GhostButton onClick={() => downloadCsv("/api/v1/export/stock-movements.csv", "stock-movements.csv")}><Download size={16} /> {t("Операции склада")}</GhostButton>
          <GhostButton onClick={() => downloadCsv("/api/v1/export/projects.csv", "projects.csv")}><Download size={16} /> {t("Изделия")}</GhostButton>
        </div>
      </section>
      <section className="rounded-3xl bg-[var(--color-surface)] p-5">
        <h3 className="font-display text-2xl">{t("Полная резервная копия")}</h3>
        <p className="mt-2 text-[var(--color-muted)]">
          {t("Архив содержит данные всех таблиц и фотографии, а также заголовок с контрольной суммой SHA-256. Храните копию отдельно от телефона. Восстановление на отдельной базе описано в README.")}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <PrimaryButton onClick={exportBackup}><Download size={18} /> {t("Скачать архив")}</PrimaryButton>
          <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-full border border-[var(--color-line)] px-5 font-medium">
            <FileUp size={18} /> {t("Импортировать копию")}
            <input type="file" accept=".zip,application/json" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); }} />
          </label>
        </div>
      </section>
      <p className="text-sm text-[var(--color-muted)]">
        {t("Статусы изделий для справки:")} {Object.values(PROJECT_STATUSES).join(", ")}.
      </p>
    </div>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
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
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{t("Профиль")}</h1>
          <p className="truncate text-[13px] leading-snug text-[var(--color-muted)] md:text-base">
            {me.data?.display_name || me.data?.username || t("Владелец мастерской")}
            {me.data?.settings?.hourly_rate ? t("· ставка {{rate}}/ч", { rate: money(me.data.settings.hourly_rate) }) : ""}
          </p>
        </div>
        <GhostButton className="shrink-0" onClick={() => logout.mutate()}><LogOut size={16} /> {t("Выйти")}</GhostButton>
      </div>
      <div className="no-scrollbar mb-6 flex gap-2 overflow-x-auto border-b border-[var(--color-line)] md:gap-6" role="tablist" aria-label={t("Разделы профиля")}>
        {TABS.map(([k, v]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`relative min-h-12 shrink-0 px-3 text-sm font-medium transition ${tab === k ? "text-[var(--color-ink)]" : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"}`}
          >
            {t(v)}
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
