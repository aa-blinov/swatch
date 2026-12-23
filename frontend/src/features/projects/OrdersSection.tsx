import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Archive, Calendar, Pencil, Play, Plus, RotateCcw, Scissors, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  EmptyState, ErrorState, Field, FilterButton, GhostButton, Pill, PrimaryButton,
  Select, Sheet, inputCls, SheetActions } from "../../components/ui";
import { get, patch, post, type AnyRec } from "../../lib/api";
import { ORDER_STATUSES, PROJECT_STATUSES, dateRu, money } from "../../lib/format";
import { toast, useMe, usePersistentState } from "../../lib/hooks";

const ACTIVE_STATUSES = ["new", "confirmed", "waiting_materials", "in_work", "ready"];

function parseMoney(s: string): number | null | undefined {
  const v = s.replace(/\s+/g, "").replace(",", ".");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function renderContact(raw: string) {
  const value = raw.trim();
  if (!value) return null;
  if (/^[\d+\s()-]{6,}$/.test(value)) {
    const href = `tel:${value.replace(/[\s()-]/g, "")}`;
    return <a href={href} className="inline-block text-sm text-[var(--color-primary)] underline">{value}</a>;
  }
  if (/^@[a-zA-Z0-9_]{3,}$/.test(value)) {
    return <a href={`https://t.me/${value.slice(1)}`} target="_blank" rel="noreferrer" className="inline-block text-sm text-[var(--color-primary)] underline">{value}</a>;
  }
  if (/^https?:\/\//i.test(value)) {
    return <a href={value} target="_blank" rel="noreferrer" className="inline-block text-sm text-[var(--color-primary)] underline">{value}</a>;
  }
  if (/^t\.me\//i.test(value)) {
    return <a href={`https://${value}`} target="_blank" rel="noreferrer" className="inline-block text-sm text-[var(--color-primary)] underline">{value}</a>;
  }
  return <span className="inline-block text-sm text-[var(--color-muted)]">{value}</span>;
}

export function OrdersSection({
  autoOpenAdd = false,
  onAutoOpenHandled,
}: {
  autoOpenAdd?: boolean;
  onAutoOpenHandled?: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useMe();
  const [status, setStatus] = usePersistentState("swatch.orders.status", "");
  const [draftStatus, setDraftStatus] = useState("");
  const [sort, setSort] = usePersistentState<"created_desc" | "deadline">("swatch.orders.sort", "created_desc");
  const [draftSort, setDraftSort] = useState<"created_desc" | "deadline">("created_desc");
  const [filterOpen, setFilterOpen] = useState(false);
  const [q, setQ] = usePersistentState("swatch.orders.q", "");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const [partialOrderId, setPartialOrderId] = useState<string | null>(null);
  const [partialAmount, setPartialAmount] = useState("");
  const [partialError, setPartialError] = useState("");
  const [createProjectOrder, setCreateProjectOrder] = useState<AnyRec | null>(null);
  const [newProjName, setNewProjName] = useState("");
  const [newProjType, setNewProjType] = useState("");
  const [newProjSize, setNewProjSize] = useState("");
  const [newProjError, setNewProjError] = useState("");
  const [creatingProj, setCreatingProj] = useState(false);

  const [client, setClient] = useState("");
  const [contact, setContact] = useState("");
  const [description, setDescription] = useState("");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState("");
  const [orderStatus, setOrderStatus] = useState("new");
  const [deadline, setDeadline] = useState("");
  const [price, setPrice] = useState("");
  const [prepayment, setPrepayment] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<{ client?: string; price?: string; prepay?: string }>({});

  const archivedView = status === "archived";
  const listParams = new URLSearchParams({ page_size: "100", sort });
  if (archivedView) listParams.set("archived", "true");
  else if (status) listParams.set("status", status);
  if (q) listParams.set("q", q);

  const query = useQuery({
    queryKey: ["orders", status, q, sort],
    queryFn: () => get<AnyRec>(`/api/v1/orders?${listParams}`),
  });
  const items: AnyRec[] = query.data?.items || [];

  const projectsQuery = useQuery({
    queryKey: ["orders-projects"],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=100"),
  });
  const projects: AnyRec[] = projectsQuery.data?.items || [];
  const projectTypes: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types : ["Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Аксессуары", "Прочее"];

  const linkedElsewhere = new Set(items.flatMap((o: AnyRec) => (o.project_ids || []).map(String)));

  const toggleProject = (id: string, checked: boolean) => {
    const next = checked ? [...selectedProjectIds, id] : selectedProjectIds.filter((x) => x !== id);
    setSelectedProjectIds(next);
    if (!checked && currentProjectId === id) setCurrentProjectId(next[0] || "");
    if (checked && !currentProjectId) setCurrentProjectId(id);
  };

  const resetForm = () => {
    setClient(""); setContact(""); setDescription("");
    setSelectedProjectIds([]); setCurrentProjectId("");
    setOrderStatus("new"); setDeadline(""); setPrice(""); setPrepayment(""); setNotes(""); setErrors({});
  };
  const openCreate = () => { setEditing(null); resetForm(); setSheetOpen(true); };
  useEffect(() => {
    if (autoOpenAdd) {
      openCreate();
      onAutoOpenHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenAdd]);
  const openEdit = (o: AnyRec) => {
    setEditing(o);
    setClient(o.client_name || "");
    setContact(o.contact || "");
    setDescription(o.description || "");
    const selected = (o.project_ids?.length ? o.project_ids : (o.project_id ? [o.project_id] : [])).map(String);
    setSelectedProjectIds(selected);
    setCurrentProjectId(o.current_project_id || o.project_id || selected[0] || "");
    setOrderStatus(o.status || "new");
    setDeadline(o.deadline ? String(o.deadline).slice(0, 10) : "");
    setPrice(o.total_price != null ? String(o.total_price) : "");
    setPrepayment(o.prepayment != null ? String(o.prepayment) : "");
    setNotes(o.notes || "");
    setSheetOpen(true);
  };

  const save = useMutation({
    mutationFn: async (payload: AnyRec) => {
      if (editing) return patch<AnyRec>(`/api/v1/orders/${editing.id}`, payload);
      return post<AnyRec>("/api/v1/orders", payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      setSheetOpen(false);
      toast(t("orders.saved"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  const markPaid = useMutation({
    mutationFn: async (o: AnyRec) => patch<AnyRec>(`/api/v1/orders/${o.id}`, { prepayment: o.total_price }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      toast(t("orders.paidToast"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  const payPartial = useMutation({
    mutationFn: async ({ order, amount }: { order: AnyRec; amount: number }) =>
      patch<AnyRec>(`/api/v1/orders/${order.id}`, { prepayment: Number(order.prepayment || 0) + amount }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      setPartialOrderId(null);
      setPartialAmount("");
      setPartialError("");
      toast(t("orders.paidToast"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  const setArchived = useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) =>
      patch<AnyRec>(`/api/v1/orders/${id}`, { archived }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      setSheetOpen(false);
      toast(vars.archived ? t("orders.archived") : t("orders.restored"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const total = parseMoney(price);
    const prepay = parseMoney(prepayment);
    const next: typeof errors = {};
    if (!client.trim()) next.client = t("orders.clientRequired");
    if (total === undefined) next.price = t("orders.badMoney");
    if (prepay === undefined) next.prepay = t("orders.badMoney");
    else if (typeof total === "number" && typeof prepay === "number" && prepay > total) next.prepay = t("orders.prepayTooBig");
    setErrors(next);
    if (Object.keys(next).length) return;
    save.mutate({
      client_name: client.trim(),
      contact: contact.trim(),
      description: description.trim(),
      project_ids: selectedProjectIds,
      current_project_id: currentProjectId || null,
      status: orderStatus,
      deadline: deadline ? new Date(`${deadline}T12:00:00`).toISOString() : null,
      total_price: total,
      prepayment: prepay,
      notes: notes.trim(),
    });
  };

  const switchCurrent = useMutation({
    mutationFn: ({ orderId, projectId }: { orderId: string; projectId: string }) =>
      post<AnyRec>(`/api/v1/orders/${orderId}/current-project`, { project_id: projectId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      toast(t("orders.currentChanged"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка"), "error"),
  });

  const openCreateProjectModal = (o: AnyRec) => {
    const existingIds: string[] = o.project_ids?.length ? o.project_ids.map(String)
      : (o.project_id ? [String(o.project_id)] : []);
    const baseTitle = (o.description || "").trim().split("\n")[0].slice(0, 80) || o.client_name;
    const title = existingIds.length ? `${baseTitle} ${existingIds.length + 1}`.slice(0, 80) : baseTitle;
    setCreateProjectOrder(o);
    setNewProjName(title);
    setNewProjType(projectTypes[0] || "Прочее");
    setNewProjSize("");
    setNewProjError("");
  };

  const submitCreateProjectForOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createProjectOrder || creatingProj) return;
    if (!newProjName.trim()) { setNewProjError(t("Укажите название")); return; }
    setNewProjError("");
    setCreatingProj(true);
    try {
      const o = createProjectOrder;
      const existingIds: string[] = o.project_ids?.length ? o.project_ids.map(String)
        : (o.project_id ? [String(o.project_id)] : []);
      const p = await post<AnyRec>("/api/v1/projects", {
        name: newProjName.trim(),
        project_type: newProjType || projectTypes[0] || "Прочее",
        size: newProjSize.trim(),
      });
      await patch<AnyRec>(`/api/v1/orders/${o.id}`, {
        project_ids: [...existingIds, p.id], current_project_id: p.id,
      });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["orders-projects"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      setCreateProjectOrder(null);
      toast(t("orders.projectLinked"));
      navigate({ to: "/projects/$id", params: { id: p.id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : t("Ошибка"), "error");
    } finally {
      setCreatingProj(false);
    }
  };

  const orderProjectsOf = (o: AnyRec): AnyRec[] => {
    if (o.projects?.length) return o.projects;
    if (o.project_id) {
      return [{ project_id: o.project_id, id: o.project_id, name: o.project_name, status: o.project_status, is_current: true }];
    }
    return [];
  };

  const moneyOf = (o: AnyRec, v: number | null | undefined) =>
    money(v, o.currency === "KZT" || !o.currency ? "₸" : o.currency);
  const isOverdue = (o: AnyRec) => {
    if (!o.deadline || !ACTIVE_STATUSES.includes(o.status) || o.archived) return false;
    const d = new Date(o.deadline);
    d.setHours(23, 59, 59, 999);
    return d.getTime() < Date.now();
  };
  const isDueSoon = (o: AnyRec) => {
    if (!o.deadline || !ACTIVE_STATUSES.includes(o.status) || o.archived || isOverdue(o)) return false;
    const d = new Date(o.deadline);
    d.setHours(23, 59, 59, 999);
    const diffMs = d.getTime() - Date.now();
    return diffMs >= 0 && diffMs <= 3 * 24 * 60 * 60 * 1000;
  };

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{t("orders.title")}</h1>
          <p className="text-sm text-[var(--color-muted)] md:text-base">{t("orders.subtitle")}</p>
        </div>
        <GhostButton className="shrink-0" onClick={openCreate}><Plus size={18} /> {t("orders.newOrder")}</GhostButton>
      </div>

      <div className="mb-4 flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
          <input className={`${inputCls} rounded-full! pl-11`} placeholder={t("orders.search")}
            value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("orders.search")} />
        </label>
        <span className="hidden shrink-0 md:block">
          <Select className={`${inputCls} w-auto rounded-full!`} value={sort}
            onChange={(e) => setSort(e.target.value as "created_desc" | "deadline")} aria-label={t("Сортировка")}>
            <option value="created_desc">{t("Сначала новые")}</option>
            <option value="deadline">{t("orders.sortDeadline")}</option>
          </Select>
        </span>
        <FilterButton className="md:hidden" count={(status ? 1 : 0) + (sort !== "created_desc" ? 1 : 0)}
          onClick={() => { setDraftStatus(status); setDraftSort(sort); setFilterOpen(true); }} />
      </div>

      <div className="no-scrollbar mb-4 hidden gap-2 overflow-x-auto pb-1 md:flex md:flex-wrap md:overflow-visible md:pb-0">
        <Pill active={!status} onClick={() => setStatus("")}>{t("Все")}</Pill>
        {Object.entries(ORDER_STATUSES).map(([k, v]) => (
          <Pill key={k} active={status === k} onClick={() => setStatus(k)}>{v}</Pill>
        ))}
        <Pill active={archivedView} onClick={() => setStatus("archived")}><Archive size={16} /> {t("orders.archiveFilter")}</Pill>
      </div>

      {query.isPending ? (
        <div className="space-y-3" aria-label={t("common.loading")}>
          {[0, 1, 2].map((i) => <div key={i} className="h-36 animate-pulse rounded-md bg-[var(--color-line)]" />)}
        </div>
      ) : query.isError ? (
        <ErrorState message={t("orders.loadFailed")} onRetry={() => query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={(status || q) ? t("Ничего не найдено") : t("orders.emptyTitle")}
          text={(status || q) ? t("Измените поиск или фильтры.") : t("orders.emptyText")}
          action={(status || q)
            ? <GhostButton onClick={() => { setStatus(""); setQ(""); }}>{t("Сбросить")}</GhostButton>
            : !archivedView ? <PrimaryButton onClick={openCreate}>{t("orders.newOrder")}</PrimaryButton> : undefined} />
      ) : (
        <div className="space-y-3">
          {items.map((o: AnyRec) => {
            const orderProjects = orderProjectsOf(o);
            return (
            <article key={o.id} className="rounded-md bg-[var(--color-surface)] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-display text-xl">{o.client_name}</h3>
                  {o.contact && renderContact(String(o.contact))}
                  {o.description && <p className="line-clamp-2 text-sm text-[var(--color-muted)]">{o.description}</p>}
                </div>
                <GhostButton className="shrink-0" onClick={() => openEdit(o)}>
                  <Pencil size={16} /> {t("orders.edit")}
                </GhostButton>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="rounded-full bg-[var(--color-bg)] px-2 py-0.5 text-xs font-semibold">
                  {ORDER_STATUSES[o.status] || o.status}
                </span>
                {isOverdue(o) && (
                  <span className="rounded-full bg-[var(--color-error-container)] px-2 py-0.5 text-xs font-semibold text-[var(--color-on-error-container)]">
                    {t("orders.overdue")}
                  </span>
                )}
                {isDueSoon(o) && (
                  <span className="rounded-full bg-[var(--color-tertiary-container)] px-2 py-0.5 text-xs font-semibold text-[var(--color-on-tertiary-container)]">
                    {t("orders.dueSoon")}
                  </span>
                )}
                {o.deadline && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--color-bg)] px-2 py-0.5 text-xs">
                    <Calendar size={12} /> {dateRu(o.deadline)}
                  </span>
                )}
              </div>

              <dl className="mt-3 space-y-1 text-sm">
                {o.total_price != null && (
                  <div className="flex justify-between"><dt className="text-[var(--color-muted)]">{t("orders.price").replace(/, ₸$/, "")}</dt><dd className="font-medium">{moneyOf(o, o.total_price)}</dd></div>
                )}
                {o.prepayment != null && (
                  <div className="flex justify-between"><dt className="text-[var(--color-muted)]">{t("orders.prepayment").replace(/, ₸$/, "")}</dt><dd>{moneyOf(o, o.prepayment)}</dd></div>
                )}
                {o.balance_due != null && (
                  <div className="flex justify-between border-t border-[var(--color-line)] pt-1">
                    <dt className="font-medium">{t("orders.balanceDue")}</dt><dd className="font-semibold">{moneyOf(o, o.balance_due)}</dd>
                  </div>
                )}
                {o.profit != null && !o.planned_cost && o.profit_basis !== "snapshot" && (
                  <p className="text-[var(--color-muted)]">{t("orders.profitUnknown")}</p>
                )}
                {o.profit != null && (o.planned_cost || o.profit_basis === "snapshot") && (
                  <div className="flex justify-between">
                    <dt className="text-[var(--color-muted)]">
                      {o.profit_basis === "snapshot" ? t("orders.profitSnapshot") : t("orders.profitPlanned")}
                    </dt>
                    <dd className={`font-semibold ${o.profit >= 0 ? "text-[var(--color-success)]" : "text-[var(--color-error)]"}`}>
                      {moneyOf(o, o.profit)}
                    </dd>
                  </div>
                )}
                {o.planned_cost != null && (
                  <div className="flex justify-between text-[var(--color-muted)]">
                    <dt>{t("orders.plannedCost")}</dt><dd>{moneyOf(o, o.planned_cost)}</dd>
                  </div>
                )}
                {o.actual_cost != null && o.profit_basis === "snapshot" && (
                  <div className="flex justify-between text-[var(--color-muted)]">
                    <dt>{t("orders.actualCost")}</dt><dd>{moneyOf(o, o.actual_cost)}</dd>
                  </div>
                )}
              </dl>
              {!o.archived && o.status !== "cancelled" && o.total_price != null && Number(o.balance_due) > 0 && (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <PrimaryButton className="flex-1" disabled={markPaid.isPending} onClick={() => markPaid.mutate(o)}>
                      {t("orders.markPaid", { sum: moneyOf(o, o.balance_due) })}
                    </PrimaryButton>
                    <GhostButton onClick={() => {
                      setPartialOrderId(partialOrderId === o.id ? null : o.id);
                      setPartialAmount("");
                      setPartialError("");
                    }}>
                      {t("orders.partialPay")}
                    </GhostButton>
                  </div>
                  {partialOrderId === o.id && (
                    <form className="space-y-2 rounded-sm bg-[var(--color-bg)] p-3" noValidate onSubmit={(e) => {
                      e.preventDefault();
                      const amt = parseMoney(partialAmount);
                      if (amt === undefined || amt === null || amt <= 0) {
                        setPartialError(t("orders.badMoney"));
                        return;
                      }
                      if (amt > Number(o.balance_due)) {
                        setPartialError(t("orders.partialTooBig"));
                        return;
                      }
                      setPartialError("");
                      payPartial.mutate({ order: o, amount: amt });
                    }}>
                      <div className="flex gap-2">
                        <input className={`${inputCls} flex-1`} inputMode="decimal" value={partialAmount}
                          onChange={(e) => { setPartialAmount(e.target.value); setPartialError(""); }}
                          placeholder={t("orders.partialAmount")} aria-label={t("orders.partialAmount")} />
                        <PrimaryButton type="submit" disabled={payPartial.isPending}>{t("orders.recordPay")}</PrimaryButton>
                      </div>
                      {partialError && <p className="text-xs text-[var(--color-error)]" role="alert">{partialError}</p>}
                    </form>
                  )}
                </div>
              )}
              {o.has_unknown_costs && <p className="mt-1 text-xs text-[var(--color-muted)]">{t("orders.unknownCosts")}</p>}

              <div className="mt-3 space-y-2">
                {orderProjects.length > 0 && (
                  <p className="text-sm font-medium text-[var(--color-muted)]">
                    {t("orders.projects")}, {orderProjects.length}
                  </p>
                )}
                {orderProjects.map((p: AnyRec) => {
                  const pid = String(p.project_id || p.id);
                  return (
                    <div key={pid}
                      className={`flex min-h-12 items-center gap-2 rounded-sm border px-3 py-2 ${p.is_current ? "border-[var(--color-ink)] bg-[var(--color-bg)]" : "border-[var(--color-line)] bg-[var(--color-bg)]/60"}`}>
                      <Link to="/projects/$id" params={{ id: pid }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
                        <Scissors size={16} className="shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          {p.name || t("orders.openProject")}
                          {p.status ? `, ${PROJECT_STATUSES[p.status] || p.status}` : ""}
                        </span>
                      </Link>
                      {p.is_current ? (
                        <span className="shrink-0 rounded-full bg-[var(--color-ink)] px-2 py-0.5 text-xs font-semibold text-[var(--color-bg)]">
                          {t("orders.currentNow")}
                        </span>
                      ) : !o.archived ? (
                        <GhostButton className="shrink-0"
                          onClick={() => switchCurrent.mutate({ orderId: o.id, projectId: pid })}>
                          <Play size={14} /> {t("orders.makeCurrent")}
                        </GhostButton>
                      ) : null}
                    </div>
                  );
                })}
                {orderProjects.length > 1 && !o.archived && (
                  <p className="text-xs text-[var(--color-muted)]">{t("orders.switchHint")}</p>
                )}
                {!o.archived && (
                  <>
                    <GhostButton className="w-full" onClick={() => openCreateProjectModal(o)}>
                      <Scissors size={16} /> {orderProjects.length ? t("orders.createAnotherProject") : t("orders.createProject")}
                    </GhostButton>
                    {orderProjects.length === 0 && (
                      <p className="text-center text-xs text-[var(--color-muted)]">{t("orders.createProjectHint")}</p>
                    )}
                  </>
                )}
              </div>
            </article>
            );
          })}
        </div>
      )}

      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title={t("Фильтры")}>
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-medium text-[var(--color-muted)]" id="order-sort-filter-label">{t("Сортировка")}</p>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="order-sort-filter-label">
              <Pill active={draftSort === "created_desc"} onClick={() => setDraftSort("created_desc")}>{t("Сначала новые")}</Pill>
              <Pill active={draftSort === "deadline"} onClick={() => setDraftSort("deadline")}>{t("orders.sortDeadline")}</Pill>
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-[var(--color-muted)]" id="order-status-filter-label">{t("Статус")}</p>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="order-status-filter-label">
              <Pill active={!draftStatus} onClick={() => setDraftStatus("")}>{t("Все")}</Pill>
              {Object.entries(ORDER_STATUSES).map(([k, v]) => (
                <Pill key={k} active={draftStatus === k} onClick={() => setDraftStatus(k)}>{v}</Pill>
              ))}
              <Pill active={draftStatus === "archived"} onClick={() => setDraftStatus("archived")}>
                <Archive size={16} /> {t("orders.archiveFilter")}
              </Pill>
            </div>
          </div>
        </div>
        <SheetActions className="flex gap-2">
          <GhostButton className="flex-1" onClick={() => { setDraftStatus(""); setDraftSort("created_desc"); }}>{t("Сбросить")}</GhostButton>
          <PrimaryButton className="flex-1" onClick={() => { setStatus(draftStatus); setSort(draftSort); setFilterOpen(false); }}>{t("Показать")}</PrimaryButton>
        </SheetActions>
      </Sheet>
      <Sheet open={!!createProjectOrder} onClose={() => setCreateProjectOrder(null)} title={t("orders.createProjectTitle")}>
        <form className="space-y-4" noValidate onSubmit={submitCreateProjectForOrder}>
          <p className="text-sm text-[var(--color-muted)]">
            {t("orders.createProjectForClient", { name: createProjectOrder?.client_name || "" })}
          </p>
          <Field label={t("Название")} error={newProjError}>
            <input className={inputCls} value={newProjName}
              onChange={(e) => { setNewProjName(e.target.value); setNewProjError(""); }} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Тип изделия")}>
              <Select className={inputCls} value={newProjType} onChange={(e) => setNewProjType(e.target.value)} aria-label={t("Тип изделия")}>
                {projectTypes.map((pt) => <option key={pt} value={pt}>{pt}</option>)}
              </Select>
            </Field>
            <Field label={t("Размер")}>
              <input className={inputCls} value={newProjSize} onChange={(e) => setNewProjSize(e.target.value)} placeholder="44–46" />
            </Field>
          </div>
          <SheetActions>
            <PrimaryButton type="submit" disabled={creatingProj || !newProjName.trim()} className="w-full">
              {creatingProj ? t("Сохранение…") : t("orders.createAndOpen")}
            </PrimaryButton>
          </SheetActions>
        </form>
      </Sheet>
      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)}
        title={editing ? t("orders.editOrder") : t("orders.newOrder")}>
        <form className="space-y-4" onSubmit={submit} noValidate>
          <Field label={t("orders.client")} error={errors.client}>
            <input className={inputCls} value={client}
              onChange={(e) => { setClient(e.target.value); setErrors((x) => ({ ...x, client: undefined })); }}
              placeholder={t("orders.client")} />
          </Field>
          <Field label={t("orders.contact")}>
            <input className={inputCls} value={contact} onChange={(e) => setContact(e.target.value)} inputMode="tel" />
          </Field>
          <Field label={t("orders.whatToSew")}>
            <textarea className={inputCls} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label={t("orders.status")}>
            <Select className={inputCls} value={orderStatus} onChange={(e) => setOrderStatus(e.target.value)}
              aria-label={t("orders.status")}>
              {Object.entries(ORDER_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <div>
            <span className="mb-1 block text-sm font-medium text-[var(--color-muted)]">{t("orders.projects")}</span>
            <p className="mb-2 text-xs text-[var(--color-muted)]">{t("orders.selectProjectsHint")}</p>
            {projects.length === 0 ? (
              <p className="text-sm text-[var(--color-muted)]">{t("orders.noProjectsAvailable")}</p>
            ) : (
              <div className="space-y-2">
                {projects.map((p: AnyRec) => {
                  const selected = selectedProjectIds.includes(String(p.id));
                  const disabledElsewhere = linkedElsewhere.has(String(p.id)) && !selected;
                  const isCurrent = selected && currentProjectId === String(p.id);
                  return (
                    <div key={p.id}
                      className={`flex min-h-12 items-center gap-2 rounded-sm border px-3 ${selected ? "border-[var(--color-ink)] bg-[var(--color-bg)]" : "border-[var(--color-line)]"} ${disabledElsewhere ? "opacity-50" : ""}`}>
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2">
                        <input type="checkbox" checked={selected} disabled={disabledElsewhere}
                          onChange={(e) => toggleProject(String(p.id), e.target.checked)}
                          className="h-5 w-5 shrink-0"
                          aria-label={p.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{p.name}</span>
                          <span className="block text-xs text-[var(--color-muted)]">
                            {PROJECT_STATUSES[p.status] || p.status}
                            {disabledElsewhere ? `, ${t("orders.inAnotherOrder")}` : ""}
                          </span>
                        </span>
                      </label>
                      {isCurrent ? (
                        <span className="shrink-0 rounded-full bg-[var(--color-ink)] px-2 py-0.5 text-xs font-semibold text-[var(--color-bg)]">
                          {t("orders.currentNow")}
                        </span>
                      ) : selected ? (
                        <GhostButton className="shrink-0" onClick={() => setCurrentProjectId(String(p.id))}>
                          <Play size={14} /> {t("orders.makeCurrent")}
                        </GhostButton>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <Field label={t("orders.deadline")}>
            <input className={inputCls} type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("orders.price")} error={errors.price}>
              <input className={inputCls} inputMode="decimal" value={price}
                onChange={(e) => { setPrice(e.target.value); setErrors((x) => ({ ...x, price: undefined })); }} placeholder="0" />
            </Field>
            <Field label={t("orders.prepayment")} error={errors.prepay}>
              <input className={inputCls} inputMode="decimal" value={prepayment}
                onChange={(e) => { setPrepayment(e.target.value); setErrors((x) => ({ ...x, prepay: undefined })); }} placeholder="0" />
            </Field>
          </div>
          <Field label={t("orders.notes")}>
            <textarea className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          {editing && (
            <GhostButton className="w-full"
              onClick={() => setArchived.mutate({ id: editing.id, archived: !editing.archived })}>
              {editing.archived
                ? <><RotateCcw size={16} /> {t("orders.restore")}</>
                : <><Archive size={16} /> {t("orders.archive")}</>}
            </GhostButton>
          )}

          <SheetActions>
            <PrimaryButton type="submit" disabled={save.isPending} className="w-full">
              {editing ? t("orders.save") : t("orders.create")}
            </PrimaryButton>
          </SheetActions>
        </form>
      </Sheet>
    </div>
  );
}
