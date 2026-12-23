import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Camera, ChevronLeft, GripVertical, Link2, NotebookPen, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  ConfirmDialog, EmptyState, ErrorState, Field, FilterButton, GhostButton, ImgWithFallback, Pill, PrimaryButton,
  Sheet, SkeletonGrid, inputCls, SheetActions } from "../../components/ui";
import { del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { toast, useCategories, usePersistentState } from "../../lib/hooks";
import { useTranslation } from "react-i18next";

const KIND_LABELS: Record<string, string> = {
  material: "Материал",
  media: "Фото",
  link: "Ссылка",
  note: "Заметка",
  project: "Изделие",
};

function itemLink(it: AnyRec): { to: "/materials/$id" | "/projects/$id"; id: string } | null {
  if (it.kind === "material" && it.ref_id) return { to: "/materials/$id", id: String(it.ref_id) };
  if (it.kind === "project" && it.ref_id) return { to: "/projects/$id", id: String(it.ref_id) };
  return null;
}

export function CollectionsPage() {
  const { t } = useTranslation();
  const search = useSearch({ strict: false }) as { add?: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [nameError, setNameError] = useState("");
  const [q, setQ] = usePersistentState("swatch.collections.q", "");
  const [sort, setSort] = usePersistentState("swatch.collections.sort", "created_desc");
  const [draftQ, setDraftQ] = useState("");
  const [draftSort, setDraftSort] = useState("created_desc");
  const [filterOpen, setFilterOpen] = useState(false);
  useEffect(() => {
    if (search.add === "collection") { setOpen(true); navigate({ to: "/collections", search: {} }); }
  }, [search.add, navigate]);

  const query = useQuery({ queryKey: ["collections"], queryFn: () => get<AnyRec[]>("/api/v1/collections") });
  const visible = useMemo(() => {
    const list = [...(query.data || [])];
    const needle = q.trim().toLocaleLowerCase();
    const filtered = needle ? list.filter((c: AnyRec) => String(c.name || "").toLocaleLowerCase().includes(needle)) : list;
    return sort === "name"
      ? filtered.sort((a: AnyRec, b: AnyRec) => String(a.name || "").localeCompare(String(b.name || "")))
      : filtered;
  }, [query.data, q, sort]);
  const activeFilterCount = (q.trim() ? 1 : 0) + (sort !== "created_desc" ? 1 : 0);
  const create = useMutation({
    mutationFn: () => post("/api/v1/collections", { name: name.trim(), description: desc }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["collections"] }); setOpen(false); setName(""); setDesc(""); setNameError(""); toast(t("Идея сохранена")); },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{t("Идеи")}</h1>
          <p className="truncate text-sm text-[var(--color-muted)] md:text-base">{t("Ткани, фото и ссылки для будущих изделий")}</p>
        </div>
        <GhostButton className="shrink-0" onClick={() => setOpen(true)}><Plus size={18} /> {t("Новая")}</GhostButton>
      </div>
      <div className="mb-4 flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
          <input className={`${inputCls} rounded-full! pl-11`} placeholder={t("Поиск…")}
            value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Поиск…")} />
        </label>
        <FilterButton className="md:hidden" count={activeFilterCount} onClick={() => {
          setDraftQ(q); setDraftSort(sort); setFilterOpen(true);
        }} />
      </div>
      {query.isPending ? <SkeletonGrid /> :
        query.isError ? <ErrorState message={t("Не удалось загрузить идеи")} onRetry={() => query.refetch()} /> :
        !visible.length ? (
          <EmptyState title={activeFilterCount ? t("Ничего не найдено") : t("Соберите первую идею")}
            text={activeFilterCount ? t("Измените поиск или фильтры.") : t("Соберите ткани, выкройки и референсы для будущего проекта.")}
            action={activeFilterCount
              ? <GhostButton onClick={() => { setQ(""); setSort("created_desc"); }}>{t("Сбросить")}</GhostButton>
              : <PrimaryButton onClick={() => setOpen(true)}>{t("Добавить идею")}</PrimaryButton>} />
        ) : (
          <div className="card-grid">
            {visible.map((c: AnyRec) => (
              <Link key={c.id} to="/collections/$id" params={{ id: c.id }}
                className="md3-card block">
                {c.cover_url ? (
                  <img src={c.cover_url} alt={c.name} className="w-full object-cover" loading="lazy" />
                ) : (
                  <div className="grid grid-cols-2">
                    {(c.thumb_urls || []).slice(0, 4).map((u: string, i: number) => (
                      <img key={i} src={u} alt="" className="aspect-square w-full object-cover" loading="lazy" />
                    ))}
                    {!(c.thumb_urls || []).length && (
                      <div className="col-span-2 flex aspect-[4/3] items-center justify-center bg-[var(--color-sage)] font-display text-2xl">{c.name}</div>
                    )}
                  </div>
                )}
                <div className="p-3">
                  <h3 className="font-semibold">{c.name}</h3>
                  <p className="text-sm text-[var(--color-muted)]">{c.items_count} {t("эл., идея не резервирует материалы")}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title={t("Фильтры")}>
        <Field label={t("Поиск…")}>
          <input className={inputCls} value={draftQ} onChange={(e) => setDraftQ(e.target.value)} placeholder={t("Поиск…")} aria-label={t("Поиск…")} />
        </Field>
        <div className="mt-4">
          <p className="mb-2 text-sm font-medium text-[var(--color-muted)]" id="collection-sort-label">{t("Сортировка")}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="collection-sort-label">
            <Pill active={draftSort === "created_desc"} onClick={() => setDraftSort("created_desc")}>{t("Сначала новые")}</Pill>
            <Pill active={draftSort === "name"} onClick={() => setDraftSort("name")}>{t("По названию")}</Pill>
          </div>
        </div>
        <SheetActions className="flex gap-2">
          <GhostButton className="flex-1" onClick={() => { setDraftQ(""); setDraftSort("created_desc"); }}>{t("Сбросить")}</GhostButton>
          <PrimaryButton className="flex-1" onClick={() => { setQ(draftQ); setSort(draftSort); setFilterOpen(false); }}>{t("Показать")}</PrimaryButton>
        </SheetActions>
      </Sheet>
      <Sheet open={open} onClose={() => setOpen(false)} title={t("Новая идея")}>
        <form className="space-y-4" noValidate onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) { setNameError(t("Укажите название")); return; }
          setNameError(""); create.mutate();
        }}>
          <Field label={t("Название")} error={nameError}>
            <input className={inputCls} value={name}
              onChange={(e) => { setName(e.target.value); setNameError(""); }} placeholder={t("Летний гардероб")} />
          </Field>
          <Field label={t("Описание")}><textarea className={inputCls} rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
          <PrimaryButton type="submit" disabled={create.isPending} className="w-full">{t("Создать")}</PrimaryButton>
        </form>
      </Sheet>
    </div>
  );
}

export function CollectionDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ["collection", id], queryFn: () => get<AnyRec>(`/api/v1/collections/${id}`) });
  const c = query.data;
  const [addOpen, setAddOpen] = useState(false);
  const [tab, setTab] = useState<"material" | "link" | "note" | "photo">("material");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState("");
  const [itemSaving, setItemSaving] = useState(false);
  const [linkTitle, setLinkTitle] = useState("");
  const [noteText, setNoteText] = useState("");
  const [noteError, setNoteError] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [touchDragId, setTouchDragId] = useState<string | null>(null);
  const [touchOverId, setTouchOverId] = useState<string | null>(null);
  const [confirmItem, setConfirmItem] = useState<string | null>(null);
  const [pickerQ, setPickerQ] = useState("");
  const [pickerCat, setPickerCat] = useState("");
  const categories = useCategories();

  const materials = useQuery({ queryKey: ["materials-picker-all"], queryFn: () => get<AnyRec>("/api/v1/materials?page_size=200"), enabled: addOpen && tab === "material" });
  const topCats = useMemo(() => (categories.data || []).filter((cat: AnyRec) => !cat.parent_id), [categories.data]);
  const filteredMaterials = useMemo(() => {
    const list = (materials.data?.items || []) as AnyRec[];
    const needle = pickerQ.trim().toLocaleLowerCase();
    const childIds = new Set(
      (categories.data || []).filter((cat: AnyRec) => cat.parent_id === pickerCat).map((cat: AnyRec) => String(cat.id)),
    );
    return list.filter((m) => {
      if (pickerCat && String(m.category_id || "") !== pickerCat && !childIds.has(String(m.category_id || ""))) {
        return false;
      }
      if (!needle) return true;
      const haystack = [m.name, ...(m.colors || []), ...(m.tags || [])].join(" ").toLocaleLowerCase();
      return haystack.includes(needle);
    });
  }, [materials.data, categories.data, pickerQ, pickerCat]);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["collection", id] });

  const reorderTo = async (targetIndex: number) => {
    if (!dragId || !c) return;
    const ids = c.items.map((i: AnyRec) => i.id).filter((x: string) => x !== dragId);
    ids.splice(targetIndex, 0, dragId);
    await patch(`/api/v1/collections/${id}/reorder`, { item_ids: ids });
    setDragId(null);
    invalidate();
  };

  // Сенсорное перетаскивание (Pointer Events): ручка захватывает указатель,
  // цель определяется по elementFromPoint, порядок сохраняется на отпускании.
  const finishTouchDrag = async () => {
    if (touchDragId && touchOverId && touchDragId !== touchOverId && c) {
      const ids = c.items.map((i: AnyRec) => i.id).filter((x: string) => x !== touchDragId);
      const targetIdx = c.items.findIndex((i: AnyRec) => i.id === touchOverId);
      ids.splice(targetIdx, 0, touchDragId);
      await patch(`/api/v1/collections/${id}/reorder`, { item_ids: ids });
      invalidate();
      qc.invalidateQueries({ queryKey: ["collections"] });
    }
    setTouchDragId(null);
    setTouchOverId(null);
  };

  if (query.isPending) return <SkeletonGrid count={4} />;
  if (query.isError || !c) return <ErrorState message={t("Идея не найдена")} onRetry={() => query.refetch()} />;

  return (
    <div className="mx-auto max-w-5xl">
      <Link to="/collections" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--color-muted)]">
        <ChevronLeft size={18} aria-hidden="true" /> {t("Идеи")}
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{c.name}</h1>
          {c.description && <p className="text-[var(--color-muted)]">{c.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <GhostButton onClick={() => setAddOpen(true)}><Plus size={16} /> {t("Добавить")}</GhostButton>
          <PrimaryButton onClick={async () => {
            const p = await post<AnyRec>(`/api/v1/collections/${id}/to-project`, {});
            toast(t("Изделие создано из идеи"));
            navigate({ to: "/projects/$id", params: { id: p.id } });
          }}>{t("Создать изделие")}</PrimaryButton>
        </div>
      </div>

      {(c.items || []).length === 0 ? (
        <div className="mt-6">
          <EmptyState title={t("Пока пусто")} text={t("Добавьте ткани из каталога, ссылку на референс или собственное фото.")}
            action={<PrimaryButton onClick={() => setAddOpen(true)}>{t("Добавить элемент")}</PrimaryButton>} />
        </div>
      ) : (
        <div className="card-grid mt-6">
          {c.items.map((it: AnyRec, idx: number) => (
            <div key={it.id} draggable data-item-id={it.id}
              onDragStart={() => setDragId(it.id)}
              onDragEnd={() => setDragId(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => reorderTo(idx)}
              className={`md3-card ${
                touchOverId === it.id && touchDragId !== it.id ? "ring-2 ring-[var(--color-sage)]" : ""
              } ${touchDragId === it.id ? "opacity-60" : ""}`}>
              <div className="flex items-center justify-between px-3 pt-2 text-[var(--color-muted)]">
                <button type="button" aria-label={t("Перетащить элемент")}
                  className="flex h-12 w-12 touch-none cursor-grab items-center justify-center active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* синтетические события */ }
                    setTouchDragId(it.id);
                  }}
                  onPointerMove={(e) => {
                    if (!touchDragId) return;
                    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-item-id]");
                    setTouchOverId(el?.getAttribute("data-item-id") ?? null);
                  }}
                  onPointerUp={() => { void finishTouchDrag(); }}
                  onPointerCancel={() => { setTouchDragId(null); setTouchOverId(null); }}>
                  <GripVertical size={18} aria-hidden="true" />
                </button>
                <span className="text-xs">{t(KIND_LABELS[it.kind] || it.kind)}</span>
                <button aria-label={t("Удалить элемент идеи")} className="flex h-12 w-12 items-center justify-center text-[var(--color-error)]"
                  onClick={() => setConfirmItem(it.id)}>
                  <Trash2 size={16} />
                </button>
              </div>
              {it.thumb_url ? (
                <img src={it.thumb_url} alt={it.ref_name || t("Элемент идеи")} className="w-full object-cover" loading="lazy" />
              ) : it.kind === "link" ? (
                <a href={it.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 p-4 font-medium text-[var(--color-success)]">
                  <Link2 size={18} /> {it.title || it.url}
                </a>
              ) : it.kind === "note" ? (
                <p className="flex items-start gap-2 p-4"><NotebookPen size={18} className="mt-0.5 shrink-0" /> {it.text}</p>
              ) : (
                <ImgWithFallback src={null} alt={it.ref_name || t("Элемент")} />
              )}
              {(it.ref_name || it.title) && it.kind !== "link" && (
                itemLink(it) ? (
                  <Link to={itemLink(it)!.to} params={{ id: itemLink(it)!.id }} className="block p-3 font-medium">
                    {it.ref_name || it.title}
                  </Link>
                ) : (
                  <div className="p-3 font-medium">{it.ref_name || it.title}</div>
                )
              )}
              <div className="flex gap-1 px-3 pb-3 md:hidden">
                <button className="rounded-full border border-[var(--color-line)] px-3 py-2 text-xs" disabled={idx === 0}
                  onClick={async () => {
                    const ids = c.items.map((x: AnyRec) => x.id);
                    [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
                    await patch(`/api/v1/collections/${id}/reorder`, { item_ids: ids }); invalidate();
                  }}>{t("Выше")}</button>
                <button className="rounded-full border border-[var(--color-line)] px-3 py-2 text-xs" disabled={idx === c.items.length - 1}
                  onClick={async () => {
                    const ids = c.items.map((x: AnyRec) => x.id);
                    [ids[idx + 1], ids[idx]] = [ids[idx], ids[idx + 1]];
                    await patch(`/api/v1/collections/${id}/reorder`, { item_ids: ids }); invalidate();
                  }}>{t("Ниже")}</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title={t("Элемент идеи")}>
        <div className="mb-4 flex flex-wrap gap-2">
          <Pill active={tab === "material"} onClick={() => setTab("material")}>{t("Ткань из каталога")}</Pill>
          <Pill active={tab === "photo"} onClick={() => setTab("photo")}>{t("Фото")}</Pill>
          <Pill active={tab === "link"} onClick={() => setTab("link")}>{t("Ссылка")}</Pill>
          <Pill active={tab === "note"} onClick={() => setTab("note")}>{t("Заметка")}</Pill>
        </div>
        {tab === "material" && (
          <div className="space-y-3">
            <label className="relative block">
              <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
              <input className={`${inputCls} rounded-full! pl-11`} placeholder={t("Поиск материала…")}
                value={pickerQ} onChange={(e) => setPickerQ(e.target.value)} aria-label={t("Поиск материала…")} />
            </label>
            {topCats.length > 0 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                <Pill active={!pickerCat} onClick={() => setPickerCat("")}>{t("Все")}</Pill>
                {topCats.map((cat: AnyRec) => (
                  <Pill key={cat.id} active={pickerCat === cat.id} onClick={() => setPickerCat(cat.id)}>{cat.name}</Pill>
                ))}
              </div>
            )}
            <div className="grid max-h-[50dvh] grid-cols-3 gap-2 overflow-y-auto">
              {filteredMaterials.map((m: AnyRec) => (
                <button key={m.id} className="overflow-hidden rounded-sm bg-[var(--color-bg)] text-left"
                  onClick={async () => {
                    await post(`/api/v1/collections/${id}/items`, { kind: "material", ref_id: m.id });
                    setAddOpen(false); invalidate(); qc.invalidateQueries({ queryKey: ["collections"] });
                  }}>
                  <ImgWithFallback src={m.primary_media_url} alt={m.name} />
                  <span className="block p-2 text-xs font-medium">{m.name}</span>
                </button>
              ))}
              {filteredMaterials.length === 0 && (
                <p className="col-span-3 py-4 text-center text-sm text-[var(--color-muted)]">{t("Ничего не найдено")}</p>
              )}
            </div>
          </div>
        )}
        {tab === "photo" && (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed border-[var(--color-line)] py-8">
            <Camera size={26} /> {t("Загрузить фото референса")}
            <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const media = await uploadMedia(f, "collection", id);
              await post(`/api/v1/collections/${id}/items`, { kind: "media", media_id: media.id, title: f.name });
              setAddOpen(false); invalidate();
            }} />
          </label>
        )}
        {tab === "link" && (
          <form className="space-y-3" noValidate onSubmit={async (e) => {
            e.preventDefault();
            if (itemSaving) return;
            if (!linkUrl.trim()) { setLinkError(t("Укажите ссылку")); return; }
            setLinkError(""); setItemSaving(true);
            try {
              await post(`/api/v1/collections/${id}/items`, { kind: "link", url: linkUrl, title: linkTitle });
              setAddOpen(false); setLinkUrl(""); setLinkTitle(""); invalidate();
            } finally {
              setItemSaving(false);
            }
          }}>
            <Field label={t("Ссылка")} error={linkError}>
              <input className={inputCls} type="url" value={linkUrl}
                onChange={(e) => { setLinkUrl(e.target.value); setLinkError(""); }} placeholder="https://…" />
            </Field>
            <Field label={t("Подпись")}><input className={inputCls} value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} /></Field>
            <PrimaryButton type="submit" disabled={itemSaving} className="w-full">{t("Добавить ссылку")}</PrimaryButton>
          </form>
        )}
        {tab === "note" && (
          <form className="space-y-3" noValidate onSubmit={async (e) => {
            e.preventDefault();
            if (itemSaving) return;
            if (!noteText.trim()) { setNoteError(t("Введите запись")); return; }
            setNoteError(""); setItemSaving(true);
            try {
              await post(`/api/v1/collections/${id}/items`, { kind: "note", text: noteText });
              setAddOpen(false); setNoteText(""); invalidate();
            } finally {
              setItemSaving(false);
            }
          }}>
            <Field label={t("Заметка")} error={noteError}>
              <textarea className={inputCls} rows={3} value={noteText}
                onChange={(e) => { setNoteText(e.target.value); setNoteError(""); }} />
            </Field>
            <PrimaryButton type="submit" disabled={itemSaving} className="w-full">{t("Добавить заметку")}</PrimaryButton>
          </form>
        )}
      </Sheet>
      <ConfirmDialog open={!!confirmItem} title={t("Удалить элемент идеи")}
        text={t("Элемент будет убран из идеи.")}
        onCancel={() => setConfirmItem(null)}
        onConfirm={async () => {
          const itemId = confirmItem; setConfirmItem(null);
          if (!itemId) return;
          await del(`/api/v1/collections/${id}/items/${itemId}`);
          invalidate(); qc.invalidateQueries({ queryKey: ["collections"] });
        }} />
    </div>
  );
}
