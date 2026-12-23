import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Camera, Copy, Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";

import {
  EmptyState, ErrorState, Field, FilterButton, GhostButton, ImgWithFallback, Pill, PrimaryButton,
  Select, Sheet, SkeletonGrid, inputCls, SheetActions, Segmented } from "../../components/ui";
import { get, post, uploadMedia, type AnyRec } from "../../lib/api";
import { PROJECT_STATUSES, UNITS, durationRu } from "../../lib/format";
import { useMe, toast, usePersistentState } from "../../lib/hooks";
import { useTranslation } from "react-i18next";

import { OrdersSection } from "./OrdersSection";

export function ProjectsPage() {
  const { t } = useTranslation();
  const search = useSearch({ strict: false }) as { add?: string; tab?: string; materialId?: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const [status, setStatus] = usePersistentState("swatch.projects.status", "");
  const [draftStatus, setDraftStatus] = useState<string>("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [q, setQ] = usePersistentState("swatch.projects.q", "");
  const [archived, setArchived] = usePersistentState("swatch.projects.archived", false);
  const [draftArchived, setDraftArchived] = useState(archived);
  const [tab, setTab] = usePersistentState<"projects" | "orders">(
    "swatch.projects.tab", search.tab === "orders" ? "orders" : "projects");
  const [openOrderAdd, setOpenOrderAdd] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [preselectMaterialId, setPreselectMaterialId] = useState<string | null>(null);
  const [preselectQty, setPreselectQty] = useState("");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [type, setType] = useState("Платье");
  const [size, setSize] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const preselectMaterialQuery = useQuery({
    queryKey: ["material", preselectMaterialId],
    queryFn: () => get<AnyRec>(`/api/v1/materials/${preselectMaterialId}`),
    enabled: !!preselectMaterialId && addOpen,
  });
  const preselectMaterial = preselectMaterialId ? preselectMaterialQuery.data : null;

  useEffect(() => {
    let consumed = false;
    if (search.tab === "orders" || search.add === "order") {
      setTab("orders");
      consumed = true;
    } else if (search.tab === "projects") {
      setTab("projects");
      consumed = true;
    }
    if (search.add === "order") {
      setOpenOrderAdd(true);
      consumed = true;
    } else if (search.add === "project") {
      setTab("projects");
      setPreselectMaterialId(search.materialId || null);
      setPreselectQty("");
      setAddOpen(true);
      consumed = true;
    }
    if (consumed) {
      navigate({ to: "/projects", search: {}, replace: true });
    }
  }, [search.tab, search.add, search.materialId, navigate, setTab]);

  const listParams = new URLSearchParams({ page_size: "100" });
  if (archived) listParams.set("archived", "true");
  if (status) listParams.set("status", status);
  if (q) listParams.set("q", q);
  const query = useQuery({
    queryKey: ["projects", status, q, archived],
    queryFn: () => get<AnyRec>(`/api/v1/projects?${listParams}`),
  });
  const items = query.data?.items || [];
  const types: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types : ["Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Аксессуары", "Прочее"];

  const create = useMutation({
    mutationFn: async () => {
      const p = await post<AnyRec>("/api/v1/projects", { name: name.trim(), project_type: type, size });
      if (file) await uploadMedia(file, "project", p.id);
      if (preselectMaterial) {
        await post(`/api/v1/projects/${p.id}/materials`, {
          material_id: preselectMaterial.id,
          planned_qty: preselectQty.trim() ? preselectQty.trim().replace(",", ".") : "0",
          unit: preselectMaterial.base_unit,
          planned_unit_cost: preselectMaterial.unit_cost || null,
        });
      }
      return p;
    },
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      setAddOpen(false); setName(""); setNameError(""); setSize(""); setFile(null);
      setPreselectMaterialId(null); setPreselectQty("");
      toast(t("Изделие создано"));
      navigate({ to: "/projects/$id", params: { id: p.id } });
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  return (
    <div>
      <div className="mb-4">
        <Segmented label={t("Изделия")} value={tab as "projects" | "orders"} onChange={(v) => setTab(v)}
          options={[{ value: "projects", label: t("Изделия") }, { value: "orders", label: t("orders.title") }]} />
      </div>
      {tab === "orders" ? <OrdersSection autoOpenAdd={openOrderAdd} onAutoOpenHandled={() => setOpenOrderAdd(false)} /> : (<>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{t("Изделия")}</h1>
          <p className="truncate text-sm text-[var(--color-muted)] md:text-base">{t("Изделия: идеи, в работе и готовые")}</p>
        </div>
        <GhostButton className="shrink-0" onClick={() => setAddOpen(true)}><Plus size={18} /> {t("Новое")}</GhostButton>
      </div>
      <div className="mb-4 flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
          <input className={`${inputCls} rounded-full! pl-11`} placeholder={t("Поиск изделий…")}
            value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Поиск изделий")} />
        </label>
        <FilterButton className="md:hidden" count={(status ? 1 : 0) + (archived ? 1 : 0)}
          onClick={() => { setDraftStatus(status); setDraftArchived(archived); setFilterOpen(true); }} />
      </div>
      <div className="no-scrollbar mb-4 hidden gap-2 overflow-x-auto pb-1 md:flex md:flex-wrap md:overflow-visible md:pb-0">
        <Pill active={!status} onClick={() => setStatus("")}>{t("Все")}</Pill>
        {Object.entries(PROJECT_STATUSES).filter(([k]) => k !== "archived").map(([k, v]) => (
          <Pill key={k} active={status === k} onClick={() => setStatus(k)}>{v}</Pill>
        ))}
      </div>
      {query.isPending ? <SkeletonGrid /> :
        query.isError ? <ErrorState message={t("Не удалось загрузить изделия")} onRetry={() => query.refetch()} /> :
        items.length === 0 ? (
          <EmptyState title={(status || q) ? t("Ничего не найдено") : t("У каждого изделия есть история")}
            text={(status || q) ? t("Измените поиск или фильтры.") : t("Начните с первой идеи: добавьте название и фотографию референса.")}
            action={(status || q)
              ? <GhostButton onClick={() => { setStatus(""); setQ(""); }}>{t("Сбросить")}</GhostButton>
              : <PrimaryButton onClick={() => setAddOpen(true)}>{t("Создать изделие")}</PrimaryButton>} />
        ) : (
          <div className="card-grid">
            {items.map((p: AnyRec) => (
              <div key={p.id} className="md3-card">
                <Link to="/projects/$id" params={{ id: p.id }} className="block flex-1">
                  <ImgWithFallback src={p.primary_media_url} alt={p.name} />
                  <div className="p-3">
                    <span className="rounded-full bg-[var(--color-bg)] px-2 py-0.5 text-xs font-semibold">
                      {p.archived ? t("В архиве") : PROJECT_STATUSES[p.status] || p.status}
                    </span>
                    <h3 className="mt-1 font-semibold">{p.name}</h3>
                    <p className="text-sm text-[var(--color-muted)]">
                      {p.project_type}{p.size ? `, ${p.size}` : ""}, {durationRu(p.total_work_seconds || 0)}
                    </p>
                  </div>
                </Link>
                <div className="px-3 pb-3">
                  <GhostButton className="w-full" onClick={async () => {
                    const copy = await post<AnyRec>(`/api/v1/projects/${p.id}/duplicate`, {});
                    qc.invalidateQueries({ queryKey: ["projects"] });
                    navigate({ to: "/projects/$id", params: { id: copy.id } });
                  }}><Copy size={16} /> {t("Повторить")}</GhostButton>
                </div>
              </div>
            ))}
          </div>
        )}

      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title={t("Фильтры")}>
        <div>
          <p className="mb-2 text-sm font-medium text-[var(--color-muted)]" id="project-status-filter-label">{t("Статус")}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="project-status-filter-label">
            <Pill active={!draftStatus} onClick={() => setDraftStatus("")}>{t("Все")}</Pill>
            {Object.entries(PROJECT_STATUSES).filter(([k]) => k !== "archived").map(([k, v]) => (
              <Pill key={k} active={draftStatus === k} onClick={() => setDraftStatus(k)}>{v}</Pill>
            ))}
          </div>
          <Pill active={draftArchived} onClick={() => setDraftArchived((v) => !v)}>{t("Архив")}</Pill>
        </div>
        <SheetActions className="flex gap-2">
          <GhostButton className="flex-1" onClick={() => { setDraftStatus(""); setDraftArchived(false); }}>{t("Сбросить")}</GhostButton>
          <PrimaryButton className="flex-1" onClick={() => { setStatus(draftStatus); setArchived(draftArchived); setFilterOpen(false); }}>{t("Показать")}</PrimaryButton>
        </SheetActions>
      </Sheet>
      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title={t("Новое изделие")}>
        <form className="space-y-4" noValidate onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) { setNameError(t("Укажите название")); return; }
          setNameError(""); create.mutate();
        }}>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-[var(--color-line)] py-4 text-center">
            <Camera size={24} className="text-[var(--color-muted)]" />
            <span className="font-medium">{t("Фото или референс")}</span>
            <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label={t("Фото изделия")}
              onChange={(e) => setFile(e.target.files?.[0] || null)} />
            {file && <span className="text-sm text-[var(--color-muted)]">{file.name}</span>}
          </label>
          <Field label={t("Название")} error={nameError}>
            <input className={inputCls} value={name}
              onChange={(e) => { setName(e.target.value); setNameError(""); }} placeholder={t("Например, льняное платье")} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Тип изделия")}>
              <Select className={inputCls} value={type} onChange={(e) => setType(e.target.value)} aria-label={t("Тип изделия")}>
                {types.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label={t("Размер")}><input className={inputCls} value={size} onChange={(e) => setSize(e.target.value)} placeholder="44–46" /></Field>
          </div>
          {preselectMaterial && (
            <div className="space-y-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{t("Ткань")}: {preselectMaterial.name}</span>
                <button type="button" aria-label={t("Убрать материал")}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--color-muted)]"
                  onClick={() => { setPreselectMaterialId(null); setPreselectQty(""); }}>
                  <X size={16} />
                </button>
              </div>
              <Field label={t("Плановое количество, {{unit}}", { unit: UNITS[preselectMaterial.base_unit] || preselectMaterial.base_unit })}>
                <input className={inputCls} inputMode="decimal" value={preselectQty}
                  onChange={(e) => setPreselectQty(e.target.value)} placeholder="2,2" />
              </Field>
            </div>
          )}
          <p className="text-sm text-[var(--color-muted)]">
            {t("Почасовая ставка скопирована из настроек")}{me.data?.settings?.hourly_rate ? `: ${me.data.settings.hourly_rate} ₸/ч` : t("(не задана, укажите в Профиле)")}.
          </p>
          <SheetActions>
            <PrimaryButton type="submit" disabled={create.isPending || !name.trim()} className="w-full">{t("Создать")}</PrimaryButton>
          </SheetActions>
        </form>
      </Sheet>
      </>)}
    </div>
  );
}
