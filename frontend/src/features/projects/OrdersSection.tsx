import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Archive, Calendar, Pencil, Plus, RotateCcw, Scissors, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  EmptyState, ErrorState, Field, GhostButton, Pill, PrimaryButton,
  Select, Sheet, inputCls,
} from "../../components/ui";
import { get, patch, post, type AnyRec } from "../../lib/api";
import { ORDER_STATUSES, PROJECT_STATUSES, dateRu, money } from "../../lib/format";
import { toast, useMe } from "../../lib/hooks";

const ACTIVE_STATUSES = ["new", "confirmed", "waiting_materials", "in_work", "ready"];

function parseMoney(s: string): number | null | undefined {
  const v = s.replace(/\s+/g, "").replace(",", ".");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function OrdersSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useMe();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const [creatingFor, setCreatingFor] = useState<string | null>(null);

  const [client, setClient] = useState("");
  const [contact, setContact] = useState("");
  const [description, setDescription] = useState("");
  const [projectId, setProjectId] = useState("");
  const [orderStatus, setOrderStatus] = useState("new");
  const [deadline, setDeadline] = useState("");
  const [price, setPrice] = useState("");
  const [prepayment, setPrepayment] = useState("");
  const [notes, setNotes] = useState("");

  const archivedView = status === "archived";
  const listParams = new URLSearchParams({ page_size: "100" });
  if (archivedView) listParams.set("archived", "true");
  else if (status) listParams.set("status", status);
  if (q) listParams.set("q", q);

  const query = useQuery({
    queryKey: ["orders", status, q],
    queryFn: () => get<AnyRec>(`/api/v1/orders?${listParams}`),
  });
  const items: AnyRec[] = query.data?.items || [];

  const projectsQuery = useQuery({
    queryKey: ["orders-projects"],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=100"),
  });
  const projects: AnyRec[] = projectsQuery.data?.items || [];

  const resetForm = () => {
    setClient(""); setContact(""); setDescription(""); setProjectId("");
    setOrderStatus("new"); setDeadline(""); setPrice(""); setPrepayment(""); setNotes("");
  };
  const openCreate = () => { setEditing(null); resetForm(); setSheetOpen(true); };
  const openEdit = (o: AnyRec) => {
    setEditing(o);
    setClient(o.client_name || "");
    setContact(o.contact || "");
    setDescription(o.description || "");
    setProjectId(o.project_id || "");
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
      setSheetOpen(false);
      toast(t("orders.saved"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка")),
  });

  const setArchived = useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) =>
      patch<AnyRec>(`/api/v1/orders/${id}`, { archived }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      setSheetOpen(false);
      toast(vars.archived ? t("orders.archived") : t("orders.restored"));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t("Ошибка")),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!client.trim()) { toast(t("orders.clientRequired")); return; }
    const total = parseMoney(price);
    const prepay = parseMoney(prepayment);
    if (total === undefined || prepay === undefined) { toast(t("orders.badMoney")); return; }
    if (total !== null && prepay !== null && prepay > total) { toast(t("orders.prepayTooBig")); return; }
    save.mutate({
      client_name: client.trim(),
      contact: contact.trim(),
      description: description.trim(),
      project_id: projectId || null,
      status: orderStatus,
      deadline: deadline ? new Date(`${deadline}T12:00:00`).toISOString() : null,
      total_price: total,
      prepayment: prepay,
      notes: notes.trim(),
    });
  };

  const createProjectForOrder = async (o: AnyRec) => {
    setCreatingFor(o.id);
    try {
      const title = (o.description || "").trim().split("\n")[0].slice(0, 80) || o.client_name;
      const p = await post<AnyRec>("/api/v1/projects", {
        name: title,
        project_type: me.data?.settings?.project_types?.[0] || "Прочее",
      });
      await patch<AnyRec>(`/api/v1/orders/${o.id}`, { project_id: p.id });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["orders-projects"] });
      toast(t("orders.projectLinked"));
    } catch (err) {
      toast(err instanceof Error ? err.message : t("Ошибка"));
    } finally {
      setCreatingFor(null);
    }
  };

  const moneyOf = (o: AnyRec, v: number | null | undefined) =>
    money(v, o.currency === "KZT" || !o.currency ? "₸" : o.currency);
  const isOverdue = (o: AnyRec) => {
    if (!o.deadline || !ACTIVE_STATUSES.includes(o.status) || o.archived) return false;
    const d = new Date(o.deadline);
    d.setHours(23, 59, 59, 999);
    return d.getTime() < Date.now();
  };

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight md:text-4xl">{t("orders.title")}</h1>
          <p className="text-[13px] leading-snug text-[var(--color-muted)] md:text-base">{t("orders.subtitle")}</p>
        </div>
        <GhostButton className="shrink-0" onClick={openCreate}><Plus size={18} /> {t("orders.newOrder")}</GhostButton>
      </div>

      <label className="relative mb-4 block">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
        <input className={`${inputCls} rounded-full pl-11`} placeholder={t("orders.search")}
          value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("orders.search")} />
      </label>

      <div className="no-scrollbar mb-5 flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
        <Pill active={!status} onClick={() => setStatus("")}>{t("Все")}</Pill>
        {Object.entries(ORDER_STATUSES).map(([k, v]) => (
          <Pill key={k} active={status === k} onClick={() => setStatus(k)}>{v}</Pill>
        ))}
        <Pill active={archivedView} onClick={() => setStatus("archived")}><Archive size={16} /> {t("orders.archiveFilter")}</Pill>
      </div>

      {query.isPending ? (
        <div className="space-y-3" aria-label={t("common.loading")}>
          {[0, 1, 2].map((i) => <div key={i} className="h-36 animate-pulse rounded-3xl bg-[var(--color-line)]" />)}
        </div>
      ) : query.isError ? (
        <ErrorState message={t("orders.loadFailed")} onRetry={() => query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t("orders.emptyTitle")}
          text={t("orders.emptyText")}
          action={!archivedView ? <PrimaryButton onClick={openCreate}>{t("orders.newOrder")}</PrimaryButton> : undefined} />
      ) : (
        <div className="space-y-3">
          {items.map((o: AnyRec) => (
            <article key={o.id} className="rounded-3xl bg-[var(--color-surface)] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-display text-xl">{o.client_name}</h3>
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
                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
                    {t("orders.overdue")}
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
                {o.profit != null && (
                  <div className="flex justify-between">
                    <dt className="text-[var(--color-muted)]">
                      {o.profit_basis === "snapshot" ? t("orders.profitSnapshot") : t("orders.profitPlanned")}
                    </dt>
                    <dd className={`font-semibold ${o.profit >= 0 ? "text-[var(--color-success)]" : "text-red-600 dark:text-red-300"}`}>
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
              {o.has_unknown_costs && <p className="mt-1 text-xs text-[var(--color-muted)]">{t("orders.unknownCosts")}</p>}

              <div className="mt-3">
                {o.project_id ? (
                  <Link to="/projects/$id" params={{ id: o.project_id }}
                    className="flex min-h-12 items-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-bg)] px-4 text-sm font-medium">
                    <Scissors size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {o.project_name || t("orders.openProject")}
                      {o.project_status ? ` · ${PROJECT_STATUSES[o.project_status] || o.project_status}` : ""}
                    </span>
                  </Link>
                ) : !o.archived ? (
                  <>
                    <GhostButton className="w-full"
                      onClick={() => { if (creatingFor !== o.id) void createProjectForOrder(o); }}>
                      <Scissors size={16} /> {creatingFor === o.id ? t("orders.createProject") + "…" : t("orders.createProject")}
                    </GhostButton>
                    <p className="mt-1 text-center text-xs text-[var(--color-muted)]">{t("orders.createProjectHint")}</p>
                  </>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)}
        title={editing ? t("orders.editOrder") : t("orders.newOrder")}>
        <form className="space-y-4" onSubmit={submit}>
          <Field label={t("orders.client")}>
            <input className={inputCls} value={client} onChange={(e) => setClient(e.target.value)} required
              placeholder={t("orders.client")} />
          </Field>
          <Field label={t("orders.contact")}>
            <input className={inputCls} value={contact} onChange={(e) => setContact(e.target.value)} inputMode="tel" />
          </Field>
          <Field label={t("orders.whatToSew")}>
            <textarea className={inputCls} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("orders.linkedProject")}>
              <Select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}
                aria-label={t("orders.linkedProject")}>
                <option value="">{t("orders.noProject")}</option>
                {projects.map((p: AnyRec) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label={t("orders.status")}>
              <Select className={inputCls} value={orderStatus} onChange={(e) => setOrderStatus(e.target.value)}
                aria-label={t("orders.status")}>
                {Object.entries(ORDER_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
          </div>
          <Field label={t("orders.deadline")}>
            <input className={inputCls} type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("orders.price")}>
              <input className={inputCls} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0" />
            </Field>
            <Field label={t("orders.prepayment")}>
              <input className={inputCls} inputMode="decimal" value={prepayment} onChange={(e) => setPrepayment(e.target.value)} placeholder="0" />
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

          <div className="sticky bottom-0 -mx-6 bg-[var(--color-surface)] px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            <PrimaryButton type="submit" disabled={save.isPending || !client.trim()} className="w-full">
              {editing ? t("orders.save") : t("orders.create")}
            </PrimaryButton>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
