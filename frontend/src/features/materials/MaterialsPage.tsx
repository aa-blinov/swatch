import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import { Camera, ChevronLeft, ChevronRight, ExternalLink, FolderPlus, ImagePlus, List, LayoutGrid, Plus, RotateCcw, Scissors, Search, ShoppingBag, Trash2, X } from "lucide-react";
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

const QUICK_TYPES: readonly ["fabric" | "accessory" | "thread" | "other", string, string, string][] = [
  ["fabric", "m", "Ткани", "Ткань"],
  ["accessory", "pcs", "Фурнитура", "Фурнитура"],
  ["thread", "spool", "Нитки", "Нитки"],
  ["other", "pcs", "", "Прочее"],
];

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
  const unitTouched = useRef(false);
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
  const selectQuickType = (nextType: string, defaultUnit: string, catName: string) => {
    setType(nextType);
    if (!unitTouched.current) setUnit(defaultUnit);
    if (catName) {
      const match = (categories.data || []).find((c: AnyRec) => !c.parent_id && c.name === catName);
      if (match) setCategoryId(match.id);
    }
  };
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
      setType("fabric"); setUnit("m"); setCategoryId("");
      unitTouched.current = false;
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
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Тип материала")}>
          {QUICK_TYPES.map(([k, defaultUnit, catName, label]) => (
            <Pill key={k} active={type === k} onClick={() => selectQuickType(k, defaultUnit, catName)}>
              {t(label)}
            </Pill>
          ))}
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
                  <input className={inputCls} inputMode="decimal" placeholder={t("Кол-во")} value={row.qty}
                    aria-label={t("Количество")} onChange={(e) => updateBulkRow(idx, { qty: e.target.value })} />
                  {type === "fabric" && (
                    <input className={inputCls} inputMode="numeric" placeholder={t("Ширина, см")} value={row.widthCm}
                      aria-label={t("Ширина ткани, см")} onChange={(e) => updateBulkRow(idx, { widthCm: e.target.value })} />
                  )}
                  <input className={inputCls} inputMode="decimal" placeholder={t("Цена за ед. ₸")} value={row.price}
                    aria-label={t("Цена за единицу")} onChange={(e) => updateBulkRow(idx, { price: e.target.value })} />
                </div>
              </div>
            ))}
            <button type="button"
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-dashed border-[var(--color-line)] text-sm font-medium"
              onClick={() => setBulkRows((rows) => [...rows, emptyBulkRow()])}>
              <Plus size={18} /> {t("Ещё ткань")}
            </button>
          </div>
        )}
        {!bulkMode && (<>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <Field label={t("Количество")}>
            <input className={inputCls} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="2,5" />
          </Field>
          <Field label={t("Единица")}>
            <Select className={inputCls} value={unit} onChange={(e) => { unitTouched.current = true; setUnit(e.target.value); }} aria-label={t("Единица измерения")}>
              {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
        </div>
        {type === "fabric" && (
          <Field label={t("Ширина ткани, см")}>
            <input className={inputCls} inputMode="numeric" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
          </Field>
        )}
        <div>
          <span className="mb-1 block text-sm font-medium text-[var(--color-muted)]">{t("Стоимость")}</span>
          <div className="mb-2 flex gap-2">
            <Pill active={priceMode === "unit"} onClick={() => setPriceMode("unit")}>{t("За единицу")}</Pill>
            <Pill active={priceMode === "total"} onClick={() => setPriceMode("total")}>{t("Общая")}</Pill>
          </div>
          <input className={inputCls} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)}
            placeholder={t("Необязательно, можно указать позже")} />
        </div>
        </>)}
        <details className="rounded-md border border-[var(--color-outline-variant)] px-4 py-1">
          <summary className="flex min-h-12 cursor-pointer items-center font-medium">{t("Ещё: категория и тип")}</summary>
<div className="space-y-4 pb-3">
            <CategoryFields value={categoryId} onChange={setCategoryId} categories={categories.data || []} emptyLabel={t("Не выбрана")} />
            <Field label={t("Тип")}>
              <Select className={inputCls} value={type} onChange={(e) => setType(e.target.value)} aria-label={t("Тип материала")}>
                {Object.entries(MATERIAL_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
          </div>
        </details>
        <SheetActions>
          <PrimaryButton type="submit" disabled={submit.isPending || (bulkMode ? !bulkRows.some((r) => r.name.trim()) : !name.trim())} className="w-full">
            {submit.isPending ? t("Сохранение…") : bulkMode ? t("Добавить все в каталог") : t("Добавить в каталог")}
          </PrimaryButton>
        </SheetActions>
      </form>
    </Sheet>
  );
}

export function MaterialsPage() {
  const { t } = useTranslation();
  const search = useSearch({ strict: false }) as { add?: string };
  const navigate = useNavigate();
  const [q, setQ] = usePersistentState("swatch.materials.q", "");
  const [categoryId, setCategoryId] = usePersistentState("swatch.materials.category", "");
  const [sort, setSort] = usePersistentState("swatch.materials.sort", "created_desc");
  const [onlyStock, setOnlyStock] = usePersistentState("swatch.materials.stock", false);
  const [priceFrom, setPriceFrom] = usePersistentState("swatch.materials.priceFrom", "");
  const [priceTo, setPriceTo] = usePersistentState("swatch.materials.priceTo", "");
  const [archived, setArchived] = usePersistentState("swatch.materials.archived", false);
  const [view, setView] = usePersistentState<"grid" | "list">("swatch.materials.view", "grid");
  const [addOpen, setAddOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftCategory, setDraftCategory] = useState("");
  const [draftSort, setDraftSort] = useState("created_desc");
  const [draftOnlyStock, setDraftOnlyStock] = useState(false);
  const [draftPriceFrom, setDraftPriceFrom] = useState("");
  const [draftPriceTo, setDraftPriceTo] = useState("");
  const [draftArchived, setDraftArchived] = useState(archived);
  const categories = useCategories();

  const activeFilterCount =
    (categoryId ? 1 : 0) + (onlyStock ? 1 : 0) + (priceFrom ? 1 : 0) + (priceTo ? 1 : 0) +
    (sort !== "created_desc" ? 1 : 0) + (archived ? 1 : 0);
  const openFilters = () => {
    setDraftCategory(categoryId);
    setDraftSort(sort);
    setDraftOnlyStock(onlyStock);
    setDraftPriceFrom(priceFrom);
    setDraftPriceTo(priceTo);
    setDraftArchived(archived);
    setFilterOpen(true);
  };
  const applyFilters = () => {
    setCategoryId(draftCategory);
    setSort(draftSort);
    setOnlyStock(draftOnlyStock);
    setPriceFrom(draftPriceFrom);
    setPriceTo(draftPriceTo);
    setArchived(draftArchived);
    setFilterOpen(false);
  };
  const resetFilters = () => {
    setDraftCategory(""); setDraftSort("created_desc"); setDraftOnlyStock(false);
    setDraftPriceFrom(""); setDraftPriceTo(""); setDraftArchived(false);
  };

  useEffect(() => {
    if (search.add === "material") { setAddOpen(true); navigate({ to: "/", search: {} }); }
  }, [search.add, navigate]);

  const params = new URLSearchParams({ page_size: "100", sort });
  if (archived) params.set("archived", "true");
  if (q) params.set("q", q);
  if (categoryId) params.set("category_id", categoryId);
  if (onlyStock) params.set("has_stock", "true");
  if (priceFrom) params.set("min_price", priceFrom);
  if (priceTo) params.set("max_price", priceTo);

  const query = useQuery({
    queryKey: ["materials", params.toString()],
    queryFn: () => get<AnyRec>(`/api/v1/materials?${params}`),
  });
  const items = query.data?.items || [];
  const topCats = useMemo(() => (categories.data || []).filter((c: AnyRec) => !c.parent_id), [categories.data]);
  const shoppingQuery = useQuery({
    queryKey: ["shopping"],
    queryFn: () => get<AnyRec>("/api/v1/shopping"),
  });
  const shoppingCount =
    ((shoppingQuery.data?.deficit || []) as AnyRec[]).length +
    ((shoppingQuery.data?.items || []) as AnyRec[]).filter((i) => i.status !== "purchased").length;

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{t("Материалы")}</h1>
          <p className="truncate text-sm text-[var(--color-muted)] md:text-base">{t("Ваша коллекция тканей и фурнитуры")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link to="/profile" search={{ tab: "shopping" } as any}
            aria-label={t("Список покупок")} title={t("Список покупок")}
            className="relative flex h-12 w-12 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink)] transition hover:bg-[var(--color-bg)]">
            <ShoppingBag size={20} aria-hidden="true" />
            {shoppingCount > 0 && (
              <span className="absolute -right-1 -top-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-[var(--color-primary)] px-1 text-[11px] font-bold leading-none text-[var(--color-on-primary)]">
                {shoppingCount}
              </span>
            )}
          </Link>
          <GhostButton className="shrink-0" onClick={() => setAddOpen(true)}><Plus size={18} /> {t("Добавить")}</GhostButton>
        </div>
      </div>

      <div className="mb-4 flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
          <input className={`${inputCls} rounded-full! pl-11 pr-12`} placeholder={t("Поиск…")} value={q}
            onChange={(e) => setQ(e.target.value)} aria-label={t("Поиск материалов")} />
          {q && (
            <IconButton label={t("Очистить поиск")} onClick={() => setQ("")} className="absolute right-1 top-1/2 -translate-y-1/2"><X size={18} /></IconButton>
          )}
        </label>
        <span className="hidden shrink-0 md:block">
          <Select className={`${inputCls} w-auto rounded-full!`} value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t("Сортировка")}>
            <option value="created_desc">{t("Сначала новые")}</option>
            <option value="name">{t("По названию")}</option>
            <option value="price">{t("По стоимости")}</option>
            <option value="qty">{t("По количеству")}</option>
            <option value="last_used">{t("По последнему использованию")}</option>
          </Select>
        </span>
        <div className="hidden shrink-0 items-center gap-2 md:flex" role="group" aria-label={t("Цена, ₸:")}>
          <span className="text-sm font-medium text-[var(--color-muted)]">{t("Цена, ₸:")}</span>
          <input className="min-h-12 w-24 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] px-4"
            inputMode="decimal" placeholder={t("от")} value={priceFrom} onChange={(e) => setPriceFrom(e.target.value)} aria-label={t("Минимальная цена материала")} />
          <input className="min-h-12 w-24 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] px-4"
            inputMode="decimal" placeholder={t("до")} value={priceTo} onChange={(e) => setPriceTo(e.target.value)} aria-label={t("Максимальная цена материала")} />
          {(priceFrom || priceTo) && <GhostButton onClick={() => { setPriceFrom(""); setPriceTo(""); }}>{t("Сбросить цену")}</GhostButton>}
        </div>
        <FilterButton onClick={openFilters} count={activeFilterCount} className="w-12 px-0 md:hidden" />
        <IconButton label={t("Переключить вид")} variant="outlined" onClick={() => setView(view === "grid" ? "list" : "grid")}>
          {view === "grid" ? <List size={20} /> : <LayoutGrid size={20} />}
        </IconButton>
      </div>

      <div className="no-scrollbar mb-4 hidden gap-2 overflow-x-auto pb-1 md:flex md:flex-wrap md:overflow-visible md:pb-0">
        <Pill active={!categoryId} onClick={() => setCategoryId("")}>{t("Все")}</Pill>
        {topCats.map((c: AnyRec) => (
          <Pill key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(c.id)}>{c.name}</Pill>
        ))}
        <Pill active={onlyStock} onClick={() => setOnlyStock((v) => !v)}>{t("Только в наличии")}</Pill>
      </div>

      {query.isPending ? <SkeletonGrid /> :
        query.isError ? <ErrorState message={query.error instanceof Error ? query.error.message : t("Ошибка загрузки")} onRetry={() => query.refetch()} /> :
        items.length === 0 ? (
          <EmptyState title={t("Здесь будет ваша коллекция тканей")}
            text={t("Добавьте первый материал: сфотографируйте ткань, и она появится здесь.")}
            action={<div className="flex flex-col items-center gap-2">
              <PrimaryButton onClick={() => setAddOpen(true)}>{t("Добавить материал")}</PrimaryButton>
              <GhostButton onClick={() => window.dispatchEvent(new Event("swatch-show-onboarding"))}>{t("Как это работает")}</GhostButton>
            </div>} />
        ) : view === "grid" ? (
          <div className="card-grid">
            {items.map((m: AnyRec) => (
              <Link key={m.id} to="/materials/$id" params={{ id: m.id }}
                className="group md3-card relative block">
                <ImgWithFallback src={m.primary_media_url} alt={m.name}
                  width={m.primary_media_width} height={m.primary_media_height}
                  className="transition-transform duration-300 group-hover:scale-[1.03]" />
                {(m.archived || m.reserved_qty > 0) && (
                  <span className={`absolute left-2 top-2 rounded-full px-2.5 py-1 text-xs font-semibold shadow-sm ${m.archived
                    ? "bg-[var(--color-surface)] text-[var(--color-ink)]"
                    : "bg-[var(--color-tertiary-container)] text-[var(--color-on-tertiary-container)]"}`}>
                    {m.archived ? t("В архиве") : t("отложено")}
                  </span>
                )}
                <div className="p-3">
                  <h3 className="font-semibold leading-snug">{m.name}</h3>
                  <p className="mt-1 text-sm text-[var(--color-muted)]">
                    <span className="block">{t("Остаток:")} {num(m.actual_qty)} {UNITS[m.base_unit] || m.base_unit}</span>
                    {m.unit_cost ? <span className="block">{money(m.unit_cost)}/{UNITS[m.base_unit] || m.base_unit}</span> : null}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <ul className="md3-card divide-y divide-[var(--color-outline-variant)]">
            {items.map((m: AnyRec) => (
              <li key={m.id}>
                <Link to="/materials/$id" params={{ id: m.id }} className="flex items-center gap-3 p-3">
                  <span className="h-14 w-14 shrink-0 overflow-hidden rounded-sm">
                    <ImgWithFallback src={m.primary_media_url} alt={m.name} className="h-full" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{m.name}</span>
                    <span className="block text-sm text-[var(--color-muted)]">
                      {num(m.free_qty)} {UNITS[m.base_unit] || m.base_unit} {t("свободно")}, {num(m.actual_qty)} {t("фактически")}
                    </span>
                  </span>
                  <span className="text-sm font-medium">{m.unit_cost ? money(m.unit_cost) : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title={t("Фильтры")}>
        <div className="space-y-4">
          <CategoryFields value={draftCategory} onChange={setDraftCategory} categories={categories.data || []} emptyLabel={t("Все")} />
          <Field label={t("Сортировка")}>
            <Select className={inputCls} value={draftSort} onChange={(e) => setDraftSort(e.target.value)} aria-label={t("Сортировка")}>
              <option value="created_desc">{t("Сначала новые")}</option>
              <option value="name">{t("По названию")}</option>
              <option value="price">{t("По стоимости")}</option>
              <option value="qty">{t("По количеству")}</option>
              <option value="last_used">{t("По последнему использованию")}</option>
            </Select>
          </Field>
          <div>
            <p className="mb-2 text-sm font-medium text-[var(--color-muted)]">{t("Цена за единицу, ₸")}</p>
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} inputMode="decimal" placeholder={t("от")} value={draftPriceFrom}
                onChange={(e) => setDraftPriceFrom(e.target.value)} aria-label={t("Минимальная цена материала")} />
              <input className={inputCls} inputMode="decimal" placeholder={t("до")} value={draftPriceTo}
                onChange={(e) => setDraftPriceTo(e.target.value)} aria-label={t("Максимальная цена материала")} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Pill active={draftOnlyStock} onClick={() => setDraftOnlyStock((v) => !v)}>{t("Только в наличии")}</Pill>
            <Pill active={draftArchived} onClick={() => setDraftArchived((v) => !v)}>{t("Архив")}</Pill>
          </div>
          <SheetActions className="flex gap-2">
            <GhostButton className="flex-1" onClick={resetFilters}>{t("Сбросить")}</GhostButton>
            <PrimaryButton className="flex-1" onClick={applyFilters}>{t("Показать")}</PrimaryButton>
          </SheetActions>
        </div>
      </Sheet>
      <QuickMaterialSheet open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  );
}

export function MaterialDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const categories = useCategories();
  const storage = useQuery({ queryKey: ["storage"], queryFn: () => get<AnyRec[]>("/api/v1/storage-locations") });
  const query = useQuery({ queryKey: ["material", id], queryFn: () => get<AnyRec>(`/api/v1/materials/${id}`) });
  const m = query.data;
  const [edit, setEdit] = useState<AnyRec | null>(null);
  const [savedEdit, setSavedEdit] = useState<AnyRec | null>(null);
  const [batchQty, setBatchQty] = useState("");
  const [batchCost, setBatchCost] = useState("");
  const [cutLengthM, setCutLengthM] = useState("");
  const [splitFor, setSplitFor] = useState<string | null>(null);
  const [splitCm, setSplitCm] = useState("");
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [nameError, setNameError] = useState("");
  const [batchError, setBatchError] = useState("");
  const [splitError, setSplitError] = useState("");
  const [splitSaving, setSplitSaving] = useState(false);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const [newIdeaName, setNewIdeaName] = useState("");
  const [newIdeaSaving, setNewIdeaSaving] = useState(false);
  const collections = useQuery({
    queryKey: ["collections"],
    queryFn: () => get<AnyRec[]>("/api/v1/collections"),
    enabled: ideaOpen,
  });

  useEffect(() => {
    if (m && !edit) { const copy = { ...m }; setEdit(copy); setSavedEdit(copy); }
  }, [m]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirtyRef = useRef(false);
  dirtyRef.current = !!edit && !!savedEdit && JSON.stringify(edit) !== JSON.stringify(savedEdit);
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current,
    enableBeforeUnload: () => dirtyRef.current,
    withResolver: true,
  });

  const save = useMutation({
    mutationFn: () => patch(`/api/v1/materials/${id}`, {
      name: edit.name, category_id: edit.category_id || null, material_type: edit.material_type,
      base_unit: edit.base_unit, description: edit.description || "",
      colors: edit.colors || [], tags: edit.tags || [],
      manufacturer: edit.manufacturer || "", sku: edit.sku || "",
      supplier: edit.supplier || "", product_url: edit.product_url || "",
      notes: edit.notes || "", fabric_type: edit.fabric_type || "",
      composition: edit.composition || "", width_mm: cmToMm(edit.width_cm, edit.width_mm),
      density_gm2: edit.density_gm2 ? Number(edit.density_gm2) : null,
      stretch: edit.stretch || "", stretch_direction: edit.stretch_direction || "",
      shrinkage_percent: edit.shrinkage_percent || null,
      repeat_mm: cmToMm(edit.repeat_cm, edit.repeat_mm),
      transparency: edit.transparency || "", season: edit.season || "",
      care: edit.care || "", decatized: !!edit.decatized,
      cutting_notes: edit.cutting_notes || "",
      primary_media_id: edit.primary_media_id || null,
      storage_location_id: edit.storage_location_id || null,
    }),
    onSuccess: () => { setSavedEdit({ ...edit }); qc.invalidateQueries({ queryKey: ["material", id] }); qc.invalidateQueries({ queryKey: ["materials"] }); toast(t("Материал сохранён")); },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка сохранения"), "error"),
  });

  const addBatch = useMutation({
    mutationFn: () => post(`/api/v1/materials/${id}/batches`, {
      qty: batchQty, unit: m.base_unit, unit_cost: batchCost || null,
      cuts: cutLengthM ? [{ length_mm: Math.round(Number(cutLengthM) * 1000), width_mm: m.width_mm || 1500 }] : [],
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["material", id] }); setBatchQty(""); setBatchCost(""); setCutLengthM(""); toast(t("Партия добавлена")); },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  if (query.isPending) return <SkeletonGrid count={2} />;
  if (query.isError || !m) return <ErrorState message={t("Материал не найден")} onRetry={() => query.refetch()} />;

  return (
    <div className="mx-auto max-w-3xl">
      <Link to="/" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--color-muted)]">
        <ChevronLeft size={18} aria-hidden="true" /> {t("Каталог материалов")}
      </Link>
      {(() => {
        const cats: AnyRec[] = categories.data || [];
        const c = cats.find((x) => x.id === m.category_id);
        const parent = c?.parent_id ? cats.find((x) => x.id === c.parent_id) : null;
        const parts = [parent?.name, c?.name, (m.colors || []).join(", ")].filter(Boolean);
        return (
          <div className="mt-3">
            <h1 className="font-display text-3xl leading-tight">{m.name}</h1>
            {parts.length > 0 && <p className="mt-1 text-sm text-[var(--color-muted)]">{parts.join(" · ")}</p>}
          </div>
        );
      })()}
      <div className="md3-card mt-3">
        <ImgWithFallback src={m.primary_media_url} alt={m.name} width={m.primary_media_width} height={m.primary_media_height} className="max-h-72 md:max-h-[26rem]" />
      </div>

      {m.media?.length > 0 && (
        <div className="mt-3 flex gap-3 overflow-x-auto pb-1">
          {m.media.map((x: AnyRec, idx: number) => (
            <div key={x.id} className="shrink-0">
              <button className="block overflow-hidden rounded-sm" onClick={() => setLightbox(idx)}
                aria-label={t("Открыть фотографию")}>
                <img src={x.url} alt="" className={`h-24 w-24 object-cover ${edit?.primary_media_id === x.id ? "ring-2 ring-[var(--color-sage)]" : ""}`} />
              </button>
              {m.media.length > 1 && (
                <div className="mt-1 flex justify-between">
                  <button aria-label={t("Сместить фото влево")} disabled={idx === 0}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] disabled:opacity-30"
                    onClick={async () => {
                      const ids = m.media.map((y: AnyRec) => y.id);
                      [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
                      await post("/api/v1/media/reorder", { ids });
                      qc.invalidateQueries({ queryKey: ["material", id] });
                    }}><ChevronLeft size={16} /></button>
                  <button aria-label={t("Сместить фото вправо")} disabled={idx === m.media.length - 1}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] disabled:opacity-30"
                    onClick={async () => {
                      const ids = m.media.map((y: AnyRec) => y.id);
                      [ids[idx + 1], ids[idx]] = [ids[idx], ids[idx + 1]];
                      await post("/api/v1/media/reorder", { ids });
                      qc.invalidateQueries({ queryKey: ["material", id] });
                    }}><ChevronRight size={16} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {lightbox !== null && (m.media || []).length > 0 && (
        <Lightbox
          images={(m.media || []).map((x: AnyRec) => ({ src: `/api/v1/media/${x.id}/content`, alt: m.name }))}
          index={lightbox}
          onClose={() => setLightbox(null)}
          onIndex={setLightbox}
        >
          {(m.media[lightbox] && edit?.primary_media_id !== m.media[lightbox].id) && (
            <PrimaryButton onClick={() => { setEdit({ ...edit, primary_media_id: m.media[lightbox].id }); toast(t("Главное фото выбрано: сохраните карточку")); }}>
              {t("Сделать главным фото")}
            </PrimaryButton>
          )}
        </Lightbox>
      )}

      <label className="mt-3 flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-[var(--color-line)] bg-[var(--color-surface)] font-medium">
        <Camera size={18} /> {t("Добавить фотографии")}
        <input type="file" accept="image/*" multiple className="sr-only" onChange={async (e) => {
          for (const f of Array.from(e.target.files || [])) { await uploadMedia(f, "material", id); }
          qc.invalidateQueries({ queryKey: ["material", id] });
          toast(t("Фотографии добавлены"));
        }} />
      </label>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          [t("Фактически"), `${num(m.actual_qty)} ${UNITS[m.base_unit] || ""}`],
          [t("Отложено под изделия"), `${num(m.reserved_qty)} ${UNITS[m.base_unit] || ""}`],
          [t("Свободно"), `${num(m.free_qty)} ${UNITS[m.base_unit] || ""}`],
        ].map(([label, v]) => (
          <div key={label} className="rounded-md bg-[var(--color-surface)] p-3">
            <div className="text-lg font-bold">{v}</div>
            <div className="text-xs text-[var(--color-muted)]">{label}</div>
          </div>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <GhostButton className="w-full" onClick={() => navigate({ to: "/projects", search: { add: "project", materialId: id } as any })}>
          <Scissors size={16} /> {t("Создать изделие")}
        </GhostButton>
        <GhostButton className="w-full" onClick={() => setIdeaOpen(true)}>
          <FolderPlus size={16} /> {t("В идею")}
        </GhostButton>
      </div>

      <section className="mt-6 rounded-md bg-[var(--color-surface)] p-4">
        <h2 className="font-display text-2xl">{t("Партии и отрезы")}</h2>
        <ul className="mt-3 space-y-2">
          {(m.batches || []).map((b: AnyRec) => (
            <li key={b.id} className="flex flex-wrap justify-between gap-2 rounded-sm bg-[var(--color-bg)] px-4 py-3 text-sm">
              <span>{t("Куплено")} {num(b.qty_received)} {UNITS[b.unit] || b.unit}</span>
              <span className="text-[var(--color-muted)]">{b.unit_cost ? `${money(b.unit_cost)}/${UNITS[b.unit] || b.unit}` : t("цена не указана")}</span>
            </li>
          ))}
        </ul>
        <form className="mt-4 grid grid-cols-3 gap-2" noValidate onSubmit={(e) => {
          e.preventDefault();
          if (!(Number(batchQty.replace(",", ".")) > 0)) { setBatchError(t("Укажите количество")); return; }
          setBatchError(""); addBatch.mutate();
        }}>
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
                <div className="mt-2 flex flex-wrap gap-2">
                  <input className={`${inputCls} min-w-36 flex-1`} inputMode="decimal" placeholder={t("Новая часть, см")} value={splitCm}
                    onChange={(e) => { setSplitCm(e.target.value); setSplitError(""); }} aria-label={t("Длина новой части отреза, сантиметры")} />
                  <PrimaryButton disabled={splitSaving} onClick={async () => {
                    const cmVal = Number(splitCm.replace(",", "."));
                    if (!(Number.isFinite(cmVal) && cmVal > 0)) { setSplitError(t("Укажите длину")); return; }
                    setSplitError(""); setSplitSaving(true);
                    try {
                      await post(`/api/v1/fabric-cuts/${c.id}/split`, { new_length_mm: Math.round(cmVal * 10) });
                      qc.invalidateQueries({ queryKey: ["material", id] });
                      setSplitFor(null); setSplitCm("");
                      toast(t("Отрез разделён"));
                    } finally {
                      setSplitSaving(false);
                    }
                  }}>{t("Готово")}</PrimaryButton>
                  {splitError && <p className="w-full text-xs text-[var(--color-error)]" role="alert">{splitError}</p>}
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
          <Field label={t("Место хранения")}>
            <Select className={inputCls} value={edit.storage_location_id || ""}
              onChange={(e) => setEdit({ ...edit, storage_location_id: e.target.value || null })} aria-label={t("Место хранения")}>
              <option value="">{t("Не указано")}</option>
              {(storage.data || []).map((loc: AnyRec) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
            </Select>
          </Field>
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
            <Field label={t("Поставщик")}><input className={inputCls} value={edit.supplier || ""} onChange={(e) => setEdit({ ...edit, supplier: e.target.value })} /></Field>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label={t("Ссылка на товар")}>
                  <input className={inputCls} type="url" placeholder="https://…" value={edit.product_url || ""} onChange={(e) => setEdit({ ...edit, product_url: e.target.value })} />
                </Field>
              </div>
              {/^https?:\/\//i.test(String(edit.product_url || "").trim()) && (
                <a href={String(edit.product_url).trim()} target="_blank" rel="noreferrer"
                  aria-label={t("Открыть ссылку на товар")} title={t("Открыть ссылку на товар")}
                  className="mb-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--color-line)] text-[var(--color-ink)]">
                  <ExternalLink size={18} />
                </a>
              )}
            </div>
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
      <Sheet open={ideaOpen} onClose={() => setIdeaOpen(false)} title={t("Добавить в идею")}>
        <div className="space-y-4">
          <form className="flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            if (!newIdeaName.trim() || newIdeaSaving) return;
            setNewIdeaSaving(true);
            try {
              const col = await post<AnyRec>("/api/v1/collections", { name: newIdeaName.trim() });
              await post(`/api/v1/collections/${col.id}/items`, { kind: "material", ref_id: id });
              qc.invalidateQueries({ queryKey: ["collections"] });
              setNewIdeaName("");
              setIdeaOpen(false);
              toast(t("Материал добавлен в идею"));
            } finally {
              setNewIdeaSaving(false);
            }
          }}>
            <input className={`${inputCls} flex-1`} value={newIdeaName}
              onChange={(e) => setNewIdeaName(e.target.value)}
              placeholder={t("Новая идея")} aria-label={t("Название новой идеи")} />
            <PrimaryButton type="submit" disabled={newIdeaSaving || !newIdeaName.trim()}>
              {t("Создать")}
            </PrimaryButton>
          </form>
          {(collections.data || []).length === 0 ? (
            <p className="text-sm text-[var(--color-muted)]">{t("Идей пока нет. Создайте первую выше.")}</p>
          ) : (
            <ul className="space-y-2">
              {(collections.data || []).map((col: AnyRec) => (
                <li key={col.id}>
                  <button type="button"
                    className="flex min-h-12 w-full items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-4 text-left text-sm font-medium transition hover:bg-[var(--color-surface)]"
                    onClick={async () => {
                      await post(`/api/v1/collections/${col.id}/items`, { kind: "material", ref_id: id });
                      qc.invalidateQueries({ queryKey: ["collections"] });
                      qc.invalidateQueries({ queryKey: ["collection", col.id] });
                      setIdeaOpen(false);
                      toast(t("Материал добавлен в идею"));
                    }}>
                    <span className="truncate">{col.name}</span>
                    <span className="shrink-0 text-xs text-[var(--color-muted)]">{col.items_count ?? 0}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Sheet>
    </div>
  );
}
