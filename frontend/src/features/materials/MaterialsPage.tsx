import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import { Camera, ChevronLeft, ChevronRight, ImagePlus, List, LayoutGrid, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  ConfirmDialog, EmptyState, ErrorState, Field, FilterButton, GhostButton, ImgWithFallback, Lightbox, Pill, PrimaryButton,
  Select, Sheet, SkeletonGrid, inputCls, SheetActions, IconButton } from "../../components/ui";
import { get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { MATERIAL_TYPES, UNITS, dateRu, money, num } from "../../lib/format";
import { useCategories, toast, usePersistentState } from "../../lib/hooks";
import { useTranslation } from "react-i18next";

/** Размеры ткани хранятся в мм, а в интерфейсе везде показываются в сантиметрах. */
const mmToCm = (mm: unknown) => (mm ? String(Math.round(Number(mm)) / 10).replace(".", ",") : "");
const cmToMm = (cm: unknown, fallbackMm: unknown) => {
  if (cm === undefined) return fallbackMm ? Number(fallbackMm) : null;
  const v = parseFloat(String(cm).replace(",", "."));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 10) : null;
};

/** Две отдельные строки на всю ширину: категория и подкатегория. В value хранится самая глубокая выбранная. */
function CategoryFields({ value, onChange, categories, emptyLabel }: {
  value: string; onChange: (id: string) => void; categories: AnyRec[]; emptyLabel: string;
}) {
  const { t } = useTranslation();
  const cur = categories.find((c) => c.id === value);
  const topId: string = cur ? (cur.parent_id || cur.id) : "";
  const subId: string = cur?.parent_id ? cur.id : "";
  const tops = categories.filter((c) => !c.parent_id);
  const subs = categories.filter((c) => c.parent_id === topId);
  return (
    <>
      <Field label={t("Категория")}>
        <Select className={inputCls} value={topId} onChange={(e) => onChange(e.target.value)} aria-label={t("Категория")}>
          <option value="">{emptyLabel}</option>
          {tops.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <Field label={t("Подкатегория")}>
        <Select className={inputCls} value={subId} disabled={!topId || subs.length === 0}
          onChange={(e) => onChange(e.target.value || topId)} aria-label={t("Подкатегория")}>
          <option value="">{!topId ? t("Сначала выберите категорию") : subs.length === 0 ? t("В этой категории нет подкатегорий") : t("Без подкатегории")}</option>
          {subs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
    </>
  );
}

export function QuickMaterialSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const categories = useCategories();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [type, setType] = useState("fabric");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("m");
  const [priceMode, setPriceMode] = useState<"unit" | "total">("unit");
  const [price, setPrice] = useState("");
  const [widthCm, setWidthCm] = useState("150");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [bulkMode, setBulkMode] = useState(false);
  type BulkRow = { name: string; qty: string; widthCm: string; price: string; file: File | null; preview: string };
  const emptyBulkRow = (): BulkRow => ({ name: "", qty: "", widthCm: "150", price: "", file: null, preview: "" });
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([emptyBulkRow()]);
  useEffect(() => {
    if (open && type === "fabric" && !categoryId) {
      const fab = (categories.data || []).find((c: AnyRec) => c.name === "Ткани");
      if (fab) setCategoryId(fab.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, type, categories.data]);
  const updateBulkRow = (idx: number, patch: Partial<BulkRow>) =>
    setBulkRows((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const handleBulkPhoto = (idx: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) updateBulkRow(idx, { file: f, preview: URL.createObjectURL(f) });
    e.target.value = "";
  };
  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) { setFile(f); setPreview(URL.createObjectURL(f)); }
    e.target.value = "";
  };

  const submit = useMutation({
    mutationFn: async () => {
      if (bulkMode) {
        const filled = bulkRows.filter((r) => r.name.trim());
        for (const row of filled) {
          const m = await post<AnyRec>("/api/v1/materials/quick", {
            name: row.name.trim(), category_id: categoryId || null, material_type: type,
            qty: row.qty || null, unit,
            unit_cost: row.price || null,
            width_mm: type === "fabric" && row.widthCm ? Math.round(Number(row.widthCm) * 10) : null,
          });
          if (row.file) await uploadMedia(row.file, "material", m.id);
        }
        return { count: filled.length };
      }
      const body: AnyRec = {
        name: name.trim(), category_id: categoryId || null, material_type: type,
        qty: qty || null, unit,
      };
      if (price) {
        if (priceMode === "unit") body.unit_cost = price;
        else body.total_cost = price;
      }
      if (type === "fabric" && widthCm) body.width_mm = Math.round(Number(widthCm) * 10);
      const m = await post<AnyRec>("/api/v1/materials/quick", body);
      if (file) await uploadMedia(file, "material", m.id);
      return m;
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["materials"] });
      if (bulkMode) {
        toast(t("Материалы добавлены: {{count}}", { count: (res as AnyRec)?.count ?? 0 }));
        setBulkRows([emptyBulkRow()]);
        setBulkMode(false);
      } else {
        toast(t("Материал добавлен"));
      }
      onClose();
      setName(""); setQty(""); setPrice(""); setFile(null); setPreview("");
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Не удалось сохранить"), "error"),
  });

  return (
    <Sheet open={open} onClose={onClose} title={t("Новый материал")}>
      <form className="space-y-3" noValidate onSubmit={(e) => {
        e.preventDefault();
        if (!bulkMode && !name.trim()) { setNameError(t("Укажите название")); return; }
        setNameError(""); submit.mutate();
      }}>
        <div className="flex gap-2" role="group" aria-label={t("Режим добавления")}>
          <Pill active={!bulkMode} onClick={() => setBulkMode(false)}>{t("Одна ткань")}</Pill>
          <Pill active={bulkMode} onClick={() => setBulkMode(true)}>{t("Несколько тканей")}</Pill>
        </div>
        {!bulkMode && (<>
        <div className="rounded-md border border-dashed border-[var(--color-line)] p-3">
          {preview ? (
            <div className="relative">
              <img src={preview} alt={t("Фото ткани")} className="h-28 w-full rounded-sm object-cover" />
              <button type="button" aria-label={t("Убрать фотографию")} title={t("Убрать фотографию")}
                className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white"
                onClick={() => { setFile(null); setPreview(""); }}>
                <X size={18} />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 py-3 text-center">
              <Camera size={26} className="text-[var(--color-muted)]" />
              <span className="font-medium">{t("Добавьте фотографию ткани")}</span>
              <span className="text-sm text-[var(--color-muted)]">{t("С камеры или из галереи телефона")}</span>
            </div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] text-sm font-medium">
              <Camera size={18} /> {t("Камера")}
              <input type="file" accept="image/*" capture="environment" className="sr-only"
                aria-label={t("Сфотографировать ткань")} onChange={handlePhoto} />
            </label>
            <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] text-sm font-medium">
              <ImagePlus size={18} /> {t("Галерея")}
              <input type="file" accept="image/*" className="sr-only"
                aria-label={t("Выбрать ткань из галереи")} onChange={handlePhoto} />
            </label>
          </div>
        </div>
        <Field label={t("Название")} error={nameError}>
          <input className={inputCls} value={name}
            onChange={(e) => { setName(e.target.value); setNameError(""); }} placeholder={t("Например, лён шалфейный")} />
        </Field>
        </>)}
        {bulkMode && (
          <div className="space-y-3">
            {bulkRows.map((row, idx) => (
              <div key={idx} className="space-y-2 rounded-sm border border-[var(--color-line)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{t("Ткань")} {idx + 1}</span>
                  {bulkRows.length > 1 && (
                    <button type="button" aria-label={t("Убрать строку")} title={t("Убрать строку")}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--color-muted)]"
                      onClick={() => setBulkRows((rows) => rows.filter((_, i) => i !== idx))}>
                      <X size={18} />
                    </button>
                  )}
                </div>
                {row.preview ? (
                  <div className="relative">
                    <img src={row.preview} alt={t("Фото ткани")} className="h-20 w-full rounded-sm object-cover" />
                    <button type="button" aria-label={t("Убрать фотографию")} title={t("Убрать фотографию")}
                      className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white"
                      onClick={() => updateBulkRow(idx, { file: null, preview: "" })}>
                      <X size={18} />
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] text-sm font-medium">
                      <Camera size={16} /> {t("Камера")}
                      <input type="file" accept="image/*" capture="environment" className="sr-only"
                        aria-label={t("Сфотографировать ткань")} onChange={handleBulkPhoto(idx)} />
                    </label>
                    <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] text-sm font-medium">
                      <ImagePlus size={16} /> {t("Галерея")}
                      <input type="file" accept="image/*" className="sr-only"
                        aria-label={t("Выбрать ткань из галереи")} onChange={handleBulkPhoto(idx)} />
                    </label>
                  </div>
                )}
                <input className={inputCls} value={row.name} placeholder={t("Например, лён шалфейный")}
                  aria-label={t("Название")} onChange={(e) => updateBulkRow(idx, { name: e.target.value })} />
                <div className="grid grid-cols-3 gap-2">
                  <Field label={t("Кол-во")}>
            <input className={inputCls} inputMode="decimal" value={batchQty}
              onChange={(e) => { setBatchQty(e.target.value); setBatchError(""); }} aria-label={t("Количество партии")} />
          </Field>
          <Field label={t("Цена за ед.")}>
            <input className={inputCls} inputMode="decimal" value={batchCost} onChange={(e) => setBatchCost(e.target.value)} aria-label={t("Цена за единицу")} />
          </Field>
          <Field label={t("Отрез, м")}>
            <input className={inputCls} inputMode="decimal" value={cutLengthM} onChange={(e) => setCutLengthM(e.target.value)} aria-label={t("Длина отреза в метрах")} />
          </Field>
          {batchError && <p className="col-span-3 text-xs text-[var(--color-error)]" role="alert">{batchError}</p>}
          <PrimaryButton type="submit" disabled={addBatch.isPending} className="col-span-3">{t("Добавить покупку")}</PrimaryButton>
        </form>

        <h3 className="mt-6 font-semibold">{t("Физические отрезы")}</h3>
        <ul className="mt-2 space-y-2">
          {(m.all_cuts || []).map((c: AnyRec) => (
            <li key={c.id} className="rounded-sm bg-[var(--color-bg)] px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{t("Осталось")} {(c.remaining_length_mm / 1000).toFixed(2)} {t("м из")} {(c.length_mm / 1000).toFixed(2)} {t("м, ширина")} {mmToCm(c.width_mm)} {t("см")}{c.is_irregular ? t(", нерегулярный") : ""}</span>
                {c.status === "active" && (
                  <GhostButton onClick={() => setSplitFor(splitFor === c.id ? null : c.id)}>{t("Разделить")}</GhostButton>
                )}
              </div>
              {splitFor === c.id && (
                <div className="mt-2 flex gap-2">
                  <input className={inputCls} inputMode="numeric" placeholder={t("Новая часть, мм")} value={splitMm}
                    onChange={(e) => { setSplitMm(e.target.value); setSplitError(""); }} aria-label={t("Длина новой части отреза, миллиметры")} />
                  <PrimaryButton disabled={splitSaving} onClick={async () => {
                    if (!(Number(splitMm) > 0)) { setSplitError(t("Укажите длину")); return; }
                    setSplitError(""); setSplitSaving(true);
                    try {
                      await post(`/api/v1/fabric-cuts/${c.id}/split`, { new_length_mm: Number(splitMm) });
                      qc.invalidateQueries({ queryKey: ["material", id] });
                      setSplitFor(null); setSplitMm("");
                      toast(t("Отрез разделён"));
                    } finally {
                      setSplitSaving(false);
                    }
                  }}>{t("Готово")}</PrimaryButton>
                  {splitError && <p className="col-span-2 text-xs text-[var(--color-error)]" role="alert">{splitError}</p>}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {dirtyRef.current && (
        <p className="mt-4 rounded-sm bg-[var(--color-error-container)] px-4 py-3 text-sm font-medium text-[var(--color-on-error-container)]" role="status">
          {t("Несохранённые изменения")}
        </p>
      )}
      {edit && (
        <form className="mt-6 space-y-4 rounded-md bg-[var(--color-surface)] p-4" noValidate onSubmit={(e) => {
          e.preventDefault();
          if (!edit.name?.trim()) { setNameError(t("Укажите название")); return; }
          setNameError(""); save.mutate();
        }}>
          <h2 className="font-display text-2xl">{t("Карточка материала")}</h2>
          <Field label={t("Название")} error={nameError}>
            <input className={inputCls} value={edit.name || ""}
              onChange={(e) => { setEdit({ ...edit, name: e.target.value }); setNameError(""); }} />
          </Field>
          <CategoryFields value={edit.category_id || ""} onChange={(id) => setEdit({ ...edit, category_id: id || null })} categories={categories.data || []} emptyLabel={t("Не выбрана")} />
          <Field label={t("Цвета (через запятую)")}>
            <input className={inputCls} value={(edit.colors || []).join(", ")}
              onChange={(e) => setEdit({ ...edit, colors: e.target.value.split(",").map((s: string) => s.trim()).filter(Boolean) })} />
          </Field>
          <details className="rounded-md border border-[var(--color-outline-variant)] px-4 py-1">
            <summary className="flex min-h-12 cursor-pointer items-center font-medium">{t("Подробнее: производитель, теги, характеристики ткани")}</summary>
            <div className="space-y-4 pb-3 pt-2">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Производитель")}><input className={inputCls} value={edit.manufacturer || ""} onChange={(e) => setEdit({ ...edit, manufacturer: e.target.value })} /></Field>
            <Field label={t("Артикул")}><input className={inputCls} value={edit.sku || ""} onChange={(e) => setEdit({ ...edit, sku: e.target.value })} /></Field>
          </div>
          <Field label={t("Теги (через запятую)")}>
            <input className={inputCls} value={(edit.tags || []).join(", ")}
              onChange={(e) => setEdit({ ...edit, tags: e.target.value.split(",").map((s: string) => s.trim()).filter(Boolean) })} />
          </Field>
          <Field label={t("Описание")}>
            <textarea className={inputCls} rows={3} value={edit.description || ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
          </Field>
          <div>
            <h3 className="py-2 font-display text-xl">{t("Характеристики ткани")}</h3>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <Field label={t("Тип ткани")}><input className={inputCls} value={edit.fabric_type || ""} onChange={(e) => setEdit({ ...edit, fabric_type: e.target.value })} /></Field>
              <Field label={t("Состав")}><input className={inputCls} value={edit.composition || ""} onChange={(e) => setEdit({ ...edit, composition: e.target.value })} /></Field>
              <Field label={t("Ширина, см")}><input className={inputCls} inputMode="decimal" value={edit.width_cm ?? mmToCm(edit.width_mm)} onChange={(e) => setEdit({ ...edit, width_cm: e.target.value })} /></Field>
              <Field label={t("Плотность, г/м²")}><input className={inputCls} inputMode="numeric" value={edit.density_gm2 || ""} onChange={(e) => setEdit({ ...edit, density_gm2: e.target.value })} /></Field>
              <Field label={t("Растяжимость")}>
                <Select className={inputCls} value={edit.stretch || ""} onChange={(e) => setEdit({ ...edit, stretch: e.target.value })} aria-label={t("Растяжимость")}>
                  <option value="">{t("Не указано")}</option><option value="none">{t("Нет")}</option><option value="low">{t("Слабая")}</option>
                  <option value="medium">{t("Средняя")}</option><option value="high">{t("Сильная")}</option>
                </Select>
              </Field>
              <Field label={t("Сезонность")}><input className={inputCls} value={edit.season || ""} onChange={(e) => setEdit({ ...edit, season: e.target.value })} /></Field>
              <Field label={t("Усадка, %")}><input className={inputCls} inputMode="decimal" value={edit.shrinkage_percent || ""} onChange={(e) => setEdit({ ...edit, shrinkage_percent: e.target.value })} /></Field>
              <Field label={t("Раппорт, см")}><input className={inputCls} inputMode="decimal" value={edit.repeat_cm ?? mmToCm(edit.repeat_mm)} onChange={(e) => setEdit({ ...edit, repeat_cm: e.target.value })} /></Field>
            </div>
            <label className="mt-3 flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={!!edit.decatized} onChange={(e) => setEdit({ ...edit, decatized: e.target.checked })} className="h-5 w-5" />
              {t("Проведена предварительная декатировка")}
            </label>
            <Field label={t("Уход")}><textarea className={inputCls} rows={2} value={edit.care || ""} onChange={(e) => setEdit({ ...edit, care: e.target.value })} /></Field>
            <Field label={t("Особенности раскроя")}><textarea className={inputCls} rows={2} value={edit.cutting_notes || ""} onChange={(e) => setEdit({ ...edit, cutting_notes: e.target.value })} /></Field>
          </div>
            </div>
          </details>
          <PrimaryButton type="submit" disabled={save.isPending} className="w-full">{save.isPending ? t("Сохранение…") : t("Сохранить")}</PrimaryButton>
          {edit.archived ? (
            <GhostButton className="w-full"
              onClick={async () => {
                await patch(`/api/v1/materials/${id}`, { ...edit, name: edit.name, archived: false });
                toast(t("Материал восстановлен из архива"));
                qc.invalidateQueries({ queryKey: ["materials"] });
                qc.invalidateQueries({ queryKey: ["material", id] });
              }}>
              <RotateCcw size={16} /> {t("Восстановить из архива")}
            </GhostButton>
          ) : (
            <GhostButton className="w-full text-[var(--color-error)]" onClick={() => setConfirmArchive(true)}>
              <Trash2 size={16} /> {t("Архивировать материал")}
            </GhostButton>
          )}
        </form>
      )}


      <section className="mt-6 rounded-md bg-[var(--color-surface)] p-4">
        <h2 className="font-display text-2xl">{t("История использования")}</h2>
        {(m.usage || []).length === 0 ? (
          <p className="mt-2 text-[var(--color-muted)]">{t("Этот материал ещё не расходовался на изделия.")}</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {m.usage.map((u: AnyRec) => (
              <li key={u.id} className="flex justify-between rounded-sm bg-[var(--color-bg)] px-4 py-3">
                <span>{dateRu(u.created_at)} {t(", списание")}</span>
                <span className="font-medium">{num(u.qty)} {UNITS[u.unit] || u.unit}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog open={confirmArchive}
        title={t("Архивировать материал")} text={t("Материал исчезнет из каталога, история сохранится. Его можно вернуть из архива.")}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={async () => {
          setConfirmArchive(false);
          await patch(`/api/v1/materials/${id}`, { ...edit, name: edit.name, archived: true });
          toast(t("Материал архивирован, история сохранена"));
          qc.invalidateQueries({ queryKey: ["materials"] });
          qc.invalidateQueries({ queryKey: ["material", id] });
        }} />
      <ConfirmDialog open={blocker.status === "blocked"}
        title={t("Несохранённые изменения")} text={t("Правки будут потеряны, если уйти сейчас.")}
        confirmLabel={t("Уйти")} cancelLabel={t("Остаться")}
        onCancel={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()} />
    </div>
  );
}
