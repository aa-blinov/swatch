import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import CalendarTodayOutlinedIcon from "@mui/icons-material/CalendarTodayOutlined";
import ChatOutlinedIcon from "@mui/icons-material/ChatOutlined";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import PaymentsOutlinedIcon from "@mui/icons-material/PaymentsOutlined";
import SwapVertIcon from "@mui/icons-material/SwapVert";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import SearchIcon from "@mui/icons-material/Search";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import StraightenOutlinedIcon from "@mui/icons-material/StraightenOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import InputLabel from "@mui/material/InputLabel";
import Link from "@mui/material/Link";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../lib/i18n";
import { ListMotion } from "../../lib/motion";
import { useStaged } from "../../lib/useStaged";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { DetailsToggle } from "../../components/DetailsToggle";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { api, del, get, patch, post, type AnyRec } from "../../lib/api";
import { currencySymbol } from "../../lib/currency";
import { parseDecimal } from "../../lib/decimal";
import { windowText } from "../../lib/orderDocument";
import { ORDER_STATUSES, PROJECT_STATUSES, dateRu, dayIso, dayInput, money, num, visitWhen } from "../../lib/format";
import { DEFAULT_PROJECT_TYPES, guessProjectType } from "../../lib/projectTypes";
import { useDraft } from "../../lib/useDraft";
import { toast, toastError, useIsStaff, useMe, usePersistentState } from "../../lib/hooks";
import { mutateOfflineSafe } from "../../lib/offline";
import {
  buildOrderClientMessage,
  buildOrderShareText,
  buildTelegramUrl,
  buildWhatsAppUrl,
  downloadOrderIcs,
  shareOrCopy,
} from "../../lib/share";
import { ClientSheet } from "../clients/ClientSheet";
import { CloseOrderSheet, needsCloseQuestion, openProjects, visitsAhead } from "./CloseOrderSheet";
import { OrderVisitsSheet } from "./OrderVisitsSheet";
import { PayMethodChips, lastPayMethod, usePayMethods } from "./PayMethodChips";
import { PlanByDay } from "./PlanByDay";
import { badSize, WindowFields, windowPayload, windowRows, type WindowRow } from "./WindowFields";

export type OrderFilter = "" | "today" | "week" | "overdue" | "debt" | "issued_debt" | "unplanned" | "unlinked";

const ACTIVE_STATUSES = ["new", "confirmed", "waiting_materials", "in_work", "ready"];

function contactHref(raw: string): { href: string; external?: boolean } | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^[\d+\s()-]{6,}$/.test(value)) return { href: `tel:${value.replace(/[\s()-]/g, "")}` };
  if (/^@[a-zA-Z0-9_]{3,}$/.test(value)) return { href: `https://t.me/${value.slice(1)}`, external: true };
  if (/^https?:\/\//i.test(value)) return { href: value, external: true };
  if (/^t\.me\//i.test(value)) return { href: `https://${value}`, external: true };
  return null;
}

export function OrdersSection({
  autoOpenAdd = false,
  preselectProjectId,
  preselectPrice,
  onAutoOpenHandled,
  focusOrderId,
  onFocusOrderHandled,
  initialFilter = "",
}: {
  autoOpenAdd?: boolean;
  preselectProjectId?: string;
  preselectPrice?: string;
  onAutoOpenHandled?: () => void;
  focusOrderId?: string;
  onFocusOrderHandled?: () => void;
  initialFilter?: OrderFilter;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isSmUp = useMediaQuery(theme.breakpoints.up("sm"));
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useMe();
  const staff = useIsStaff();
  const curSym = currencySymbol();

  const [status, setStatus] = usePersistentState("swatch.orders.status", "");
  const [specialFilter, setSpecialFilter] = useState<OrderFilter>(initialFilter);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
  const [sort, setSort] = usePersistentState<"created_desc" | "deadline">("swatch.orders.sort", "deadline", localStorage);
  const [q, setQ] = usePersistentState("swatch.orders.q", "");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const [quickStatusOrder, setQuickStatusOrder] = useState<AnyRec | null>(null);
  const [orderMenu, setOrderMenu] = useState<{ anchor: HTMLElement; order: AnyRec } | null>(null);
  const [clientSheetTarget, setClientSheetTarget] = useState<{
    clientId?: string | null;
    name: string;
    contact?: string;
  } | null>(null);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const repeating = !!editing?.repeat;
  const [confirmPayOrder, setConfirmPayOrder] = useState<AnyRec | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);
  const [moneyOrder, setMoneyOrder] = useState<AnyRec | null>(null);
  const [visitsOrder, setVisitsOrder] = useState<AnyRec | null>(null);
  const [visitId, setVisitId] = useState<string | undefined>();
  const [methodMenu, setMethodMenu] = useState<{ anchor: HTMLElement; order: AnyRec; pay: AnyRec } | null>(null);
  const [closing, setClosing] = useState<{ order: AnyRec; status: "issued" | "cancelled" } | null>(null);
  const [payMethod, setPayMethod] = useState("");
  const [deletePayment, setDeletePayment] = useState<{ order: AnyRec; pay: AnyRec } | null>(null);
  const payMethods = usePayMethods();
  const [payDay, setPayDay] = useState(dayInput());
  const [typeTouched, setTypeTouched] = useState(false);
  const [partialAmount, setPartialAmount] = useState("");
  const [partialError, setPartialError] = useState("");
  const [createProjOrder, setCreateProjOrder] = useState<AnyRec | null>(null);
  const [projSheetMode, setProjSheetMode] = useState<"new" | "existing">("new");
  const [pickedProjId, setPickedProjId] = useState("");
  const [linkingProj, setLinkingProj] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjType, setNewProjType] = useState("");
  const [newProjSize, setNewProjSize] = useState("");
  const [newProjError, setNewProjError] = useState("");

  const [clientId, setClientId] = useState<string | null>(null);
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
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [address, setAddress] = useState("");
  const [assignee, setAssignee] = useState("");
  const [assigneeRate, setAssigneeRate] = useState("");
  const [windows, setWindows] = useState<WindowRow[]>([]);
  const [refunding, setRefunding] = useState(false);
  const [itemPrices, setItemPrices] = useState<Record<string, string>>({});
  const [itemQty, setItemQty] = useState<Record<string, string>>({});
  // Пара «сумма изделий и цена заказа», про которую уже ответили, что разница верная
  const [keptDiff, setKeptDiff] = useState("");
  const [askDiff, setAskDiff] = useState(false);
  const [scalePlan, setScalePlan] = useState<boolean | null>(null);
  const unitTyped = useRef(false);
  const [confirmArchive, setConfirmArchive] = useState<AnyRec | null>(null);
  const [errors, setErrors] = useState<{ client?: string; price?: string; prepay?: string; rate?: string }>({});

  const archivedView = status === "archived";
  const listParams = new URLSearchParams({ page_size: "100", sort });
  if (archivedView) listParams.set("archived", "true");
  else if (status) listParams.set("status", status);
  if (specialFilter) {
    listParams.set("filter", specialFilter);
    listParams.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
  if (q.trim()) listParams.set("q", q.trim());

  const query = useQuery({
    queryKey: ["orders", status, specialFilter, q, sort],
    queryFn: () => get<AnyRec>(`/api/v1/orders?${listParams}`),
  });
  const items: AnyRec[] = query.data?.items || [];

  // Искомый заказ убран в архив: подсказываем, где он, даже если нашлись другие
  const inArchive = useQuery({
    queryKey: ["orders", "in-archive", q],
    queryFn: () => get<AnyRec>(`/api/v1/orders?${new URLSearchParams({ archived: "true", page_size: "1", q: q.trim() })}`),
    enabled: !!q.trim() && !archivedView && query.isSuccess,
  });
  const archivedHits = q.trim() && !archivedView ? Number(inArchive.data?.total || 0) : 0;

  const allOrdersQuery = useQuery({
    queryKey: ["orders-all-links"],
    queryFn: () => get<AnyRec>("/api/v1/orders?page_size=200"),
    enabled: sheetOpen || !!createProjOrder || !!visitsOrder,
  });

  const projectsQuery = useQuery({
    queryKey: ["projects", "", "", false],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=100"),
    enabled: sheetOpen || !!createProjOrder,
  });
  const clientsQuery = useQuery({
    queryKey: ["clients"],
    queryFn: () => get<AnyRec[]>("/api/v1/clients"),
    enabled: sheetOpen,
  });
  const clientSuggestions = useMemo(() => {
    const all = clientsQuery.data || [];
    const needle = client.trim().toLocaleLowerCase();
    if (!needle) return all.slice(0, 5);
    return all
      .filter(
        (cl) =>
          cl.name.toLocaleLowerCase().includes(needle) &&
          cl.name.toLocaleLowerCase() !== needle,
      )
      .slice(0, 5);
  }, [clientsQuery.data, client]);
  // Имя швеи одно и то же: берём из прошлых заказов, чтобы опечатка не потеряла заказ в поиске
  const sewists = useMemo(() => {
    const needle = assignee.trim().toLocaleLowerCase();
    const names = ((allOrdersQuery.data?.items || items) as AnyRec[]).map((o) => String(o.assignee || "").trim()).filter(Boolean);
    return [...new Set(names)].filter((x) => x.toLocaleLowerCase().includes(needle) && x.toLocaleLowerCase() !== needle).slice(0, 6);
  }, [allOrdersQuery.data, items, assignee]);
  const projects: AnyRec[] = projectsQuery.data?.items || [];
  const projectTypes: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types
    : DEFAULT_PROJECT_TYPES;

  // Исключаем текущий редактируемый заказ — иначе снятие галочки со своего изделия
  // ошибочно блокировало его как «в другом заказе»!
  const linkedElsewhere = useMemo(() => {
    const source = (allOrdersQuery.data?.items || items) as AnyRec[];
    const targetOrder = editing || createProjOrder;
    const set = new Set<string>();
    for (const o of source) {
      if (targetOrder && o.id === targetOrder.id) continue;
      for (const pid of o.project_ids || []) set.add(String(pid));
    }
    return set;
  }, [allOrdersQuery.data, items, editing, createProjOrder]);

  const availableProjectsForLink = useMemo(() => {
    if (!createProjOrder) return [];
    const ownIds = new Set((createProjOrder.project_ids || []).map(String));
    return projects.filter(
      (p) => !p.archived && p.status !== "cancelled" && !linkedElsewhere.has(String(p.id)) && !ownIds.has(String(p.id)),
    );
  }, [projects, linkedElsewhere, createProjOrder]);

  const selectableProjects = projects.filter(
    (p) => selectedProjectIds.includes(String(p.id)) || (!p.archived && p.status !== "cancelled" && !linkedElsewhere.has(String(p.id))),
  );

  const toggleProject = (pid: string, checked: boolean) => {
    const next = checked ? [...selectedProjectIds, pid] : selectedProjectIds.filter((x) => x !== pid);
    setSelectedProjectIds(next);
    if (!checked && currentProjectId === pid) setCurrentProjectId(next[0] || "");
    if (checked && !currentProjectId) setCurrentProjectId(pid);
  };

  const autoContact = useRef("");
  const resetForm = () => {
    autoContact.current = "";
    setClientId(null);
    setClient("");
    setContact("");
    setDescription("");
    setSelectedProjectIds([]);
    setCurrentProjectId("");
    setOrderStatus("new");
    setDeadline("");
    setPrice("");
    setPrepayment("");
    setNotes("");
    setQuantity("");
    unitTyped.current = false;
    setUnitPrice("");
    setAddress("");
    setAssignee("");
    setAssigneeRate("");
    setWindows([]);
    setItemPrices({});
    setItemQty({});
    setKeptDiff("");
    setAskDiff(false);
    setErrors({});
  };

  const draft = useDraft(
    sheetOpen && !editing ? "order" : null,
    {
      clientId, client, contact, description, selectedProjectIds, currentProjectId,
      orderStatus, deadline, price, prepayment, notes, quantity, unitPrice, address, assignee, assigneeRate, windows, itemPrices, itemQty,
    },
    // Одни галочки изделий не черновик: их ставит и переход «создать заказ» из изделия
    ![client, contact, description, deadline, price, prepayment, notes, quantity, address, assignee].some((v) => v.trim()) && !windows.length,
    (d) => {
      setClientId(d.clientId ?? null);
      setClient(d.client ?? "");
      setContact(d.contact ?? "");
      setDescription(d.description ?? "");
      if (!selectedProjectIds.length) {
        setSelectedProjectIds(d.selectedProjectIds ?? []);
        setCurrentProjectId(d.currentProjectId ?? "");
      }
      setOrderStatus(d.orderStatus ?? "new");
      if (d.notes || d.quantity || d.address || d.assignee || d.windows?.length || d.selectedProjectIds?.length || (d.orderStatus ?? "new") !== "new") setMoreOpen(true);
      setDeadline(d.deadline ?? "");
      setPrice((v) => v || (d.price ?? ""));
      setPrepayment(d.prepayment ?? "");
      setNotes(d.notes ?? "");
      setQuantity(d.quantity ?? "");
      unitTyped.current = !!d.unitPrice;
      setUnitPrice(d.unitPrice ?? "");
      setAddress(d.address ?? "");
      setAssignee(d.assignee ?? "");
      setAssigneeRate(d.assigneeRate ?? "");
      setWindows(d.windows ?? []);
      setItemPrices(d.itemPrices ?? {});
      setItemQty(d.itemQty ?? {});
    },
  );

  const openMoney = (o: AnyRec) => {
    setMoneyOrder(o);
    setPartialAmount("");
    setPartialError("");
    setPayMethod(lastPayMethod());
    setPayDay(dayInput());
  };

  const openCreate = () => {
    setEditing(null);
    setMoreOpen(false);
    resetForm();
    setPayMethod(lastPayMethod());
    setSheetOpen(true);
  };

  useEffect(() => {
    if (initialFilter) {
      setSpecialFilter(initialFilter);
      setStatus("");
      setQ("");
    }
  }, [initialFilter, setStatus, setQ]);

  useEffect(() => {
    if (autoOpenAdd) {
      openCreate();
      if (preselectProjectId) {
        setMoreOpen(true);
        setSelectedProjectIds([preselectProjectId]);
        setCurrentProjectId(preselectProjectId);
        const name = projects.find((p) => String(p.id) === preselectProjectId)?.name;
        if (name) setDescription((v) => v || String(name).replace(" (копия)", ""));
      }
      if (preselectPrice) setPrice(preselectPrice);
      onAutoOpenHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenAdd, preselectProjectId]);

  const focusOrder = (orderId: string) => {
    // Оплата могла быть по заказу из архива: там его и показываем
    void get<AnyRec>(`/api/v1/orders/${orderId}`).then((o) => o.archived && setStatus("archived"), () => {});
    setStatus("");
    setSpecialFilter("");
    setQ("");
    setHighlightedOrderId(orderId);
  };

  useEffect(() => {
    if (!focusOrderId) return;
    focusOrder(focusOrderId);
    onFocusOrderHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusOrderId]);

  // К заказу по ссылке прокручиваем, поэтому он должен быть в списке сразу
  const shown = useStaged(items, !!highlightedOrderId, 4);
  useEffect(() => {
    if (!highlightedOrderId) return;
    if (!items.some((o) => o.id === highlightedOrderId)) return;
    const el = document.getElementById(`order-card-${highlightedOrderId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = window.setTimeout(() => setHighlightedOrderId(null), 2500);
    return () => window.clearTimeout(timer);
  }, [highlightedOrderId, items]);

  const openEdit = (o: AnyRec) => {
    setEditing(o);
    setMoreOpen(true);
    setClientId(o.client_id || null);
    setClient(o.client_name || "");
    setContact(o.contact || "");
    setDescription(o.description || "");
    const sel = (o.project_ids?.length ? o.project_ids : o.project_id ? [o.project_id] : []).map(String);
    setSelectedProjectIds(sel);
    setCurrentProjectId(o.current_project_id || o.project_id || sel[0] || "");
    setOrderStatus(o.status || "new");
    setDeadline(o.deadline ? String(o.deadline).slice(0, 10) : "");
    setPrice(o.total_price != null ? String(o.total_price) : "");
    setPrepayment(o.prepayment != null ? String(o.prepayment) : "");
    setNotes(o.notes || "");
    const qty = Number(o.quantity || 1);
    setQuantity(qty > 1 ? String(qty) : "");
    unitTyped.current = false;
    setUnitPrice(qty > 1 && o.total_price != null ? String(Math.round((Number(o.total_price) / qty) * 100) / 100) : "");
    setAddress(o.address || "");
    setAssignee(o.assignee || "");
    setAssigneeRate(o.assignee_rate != null ? String(o.assignee_rate) : "");
    setWindows(windowRows(o.windows));
    setItemPrices(Object.fromEntries((o.projects || []).filter((p: AnyRec) => p.price != null).map((p: AnyRec) => [String(p.project_id), String(p.price)])));
    setItemQty(Object.fromEntries((o.projects || []).filter((p: AnyRec) => p.quantity).map((p: AnyRec) => [String(p.project_id), String(p.quantity)])));
    setAskDiff(false);
    setKeptDiff(`${Math.round((o.projects || []).reduce((s: number, p: AnyRec) => s + Number(p.price || 0), 0) * 100) / 100}|${o.total_price}`);
    setScalePlan(null);
    setErrors({});
    setSheetOpen(true);
  };

  // Выдача, отмена и возврат меняют и изделия, и склад: забытый кеш показывал бы старый статус
  const invalidate = () => {
    for (const key of ["orders", "orders-all-links", "analytics", "projects", "project", "materials", "material", "shopping", "movements", "piecework"])
      qc.invalidateQueries({ queryKey: [key] });
  };

  /** Вернули из архива: показываем заказ в общем списке, иначе непонятно, куда он делся. */
  const showRestored = (orderId: string) => {
    setQ("");
    setStatus("");
    setSpecialFilter("");
    setHighlightedOrderId(String(orderId));
  };

  const save = useMutation({
    mutationFn: (payload: AnyRec) =>
      repeating
        ? post<AnyRec>(`/api/v1/orders/${editing!.id}/repeat`, payload)
        : editing
          ? patch<AnyRec>(`/api/v1/orders/${editing.id}`, payload)
          : post<AnyRec>("/api/v1/orders", payload),
    onSuccess: (saved, payload) => {
      invalidate();
      draft.discard();
      setSheetOpen(false);
      const fresh = !editing || repeating;
      if (payload.archived !== undefined) {
        toast(payload.archived ? t("orders.archived") : t("orders.restored"));
        if (!payload.archived) showRestored(saved.id);
      }
      else toast(!fresh ? t("orders.saved") : t("Заказ №{{n}} сохранён", { n: saved.number }));
      if (fresh) {
        // Новый заказ виден сразу, а не спрятан прошлым поиском
        setQ("");
        setStatus("");
        setSpecialFilter("");
        setHighlightedOrderId(String(saved.id));
      }
      // Выдачу с долгом и отмену спрашиваем и после правки в форме
      if (editing && orderStatus !== saved.status) changeStatus(saved, orderStatus);
    },
  });

  const payPartial = useMutation({
    mutationFn: ({ order, amount, method }: { order: AnyRec; amount: number; method: string }) =>
      mutateOfflineSafe(
        "POST",
        `/api/v1/orders/${order.id}/payments`,
        { amount, method, ...(payDay && payDay !== dayInput() ? { paid_at: dayIso(payDay) } : {}) },
        t("queue.orderPayment", { name: order.client_name }),
      ),
    onSuccess: (res) => {
      invalidate();
      setMoneyOrder(null);
      toast(res.queued ? t("queue.savedOffline") : t("orders.paidToast"), res.queued ? "info" : "success");
    },
    onError: (e) => toastError(e, t("common.error")),
  });

  const sendStatus = async (target: AnyRec, body: AnyRec) => {
    try {
      const res = await mutateOfflineSafe(
        "PATCH",
        `/api/v1/orders/${target.id}`,
        body,
        `${t("Статус заказа")}: ${target.client_name}`,
      );
      invalidate();
      toast(
        res.queued ? t("queue.savedOffline") : `${t("Статус обновлён")}: ${ORDER_STATUSES[body.status]}`,
        res.queued ? "info" : "success",
      );
      return true;
    } catch (e) {
      toastError(e, t("common.error"));
      return false;
    }
  };

  /** Повтор открывает заполненную форму: копия появится только после «Создать», закрытая форма ничего не оставит. */
  const repeatOrder = (target: AnyRec) =>
    openEdit({
      ...target,
      repeat: true,
      status: "new",
      archived: false,
      deadline: null,
      prepayment: 0,
      balance_due: target.total_price,
      payments: [],
      visits: [],
      projects: (target.projects || []).map((p: AnyRec) => ({ ...p, status: "idea" })),
    });

  const archive = async (target: AnyRec) => {
    // Из формы уходит вместе с правками, иначе они молча пропадут
    if (target.fromForm) return submitOrder(!target.archived);
    try {
      await patch(`/api/v1/orders/${target.id}`, { archived: !target.archived }, { silent: true });
      invalidate();
      setSheetOpen(false);
      toast(target.archived ? t("orders.restored") : t("orders.archived"));
      if (target.archived) showRestored(target.id);
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };
  /** Долг из архива не виден ни в фильтрах, ни в итогах: сначала спрашиваем. */
  const askArchive = (target: AnyRec) => {
    if (!target.archived && target.status !== "cancelled" && Number(target.balance_due) > 0) setConfirmArchive(target);
    else void archive(target);
  };

  /** Цена за штуку и количество считают цену заказа. */
  const applyUnit = (qty: string, unit: string) => {
    setQuantity(qty);
    setUnitPrice(unit);
    const n = Number(qty || 1);
    const one = parseDecimal(unit);
    if (one !== null && one >= 0 && n >= 1) {
      setPrice(String(Math.round(n * one * 100) / 100));
      setErrors((x) => ({ ...x, price: undefined }));
    }
  };

  /** Исправили только количество: цена заказа уже согласована, сама она не меняется. */
  const changeQty = (qty: string) => {
    if (unitTyped.current) return applyUnit(qty, unitPrice);
    setQuantity(qty);
    const total = parseDecimal(price);
    setUnitPrice(Number(qty) > 1 && total !== null ? String(Math.round((total / Number(qty)) * 100) / 100) : "");
  };

  const changeStatus = (target: AnyRec, next: string) => {
    if (target.status === next) return;
    if ((next === "issued" || next === "cancelled") && needsCloseQuestion(target, next)) setClosing({ order: target, status: next });
    else void sendStatus(target, { status: next });
  };

  // Цены изделий: когда они заполнены у всех, цена заказа складывается сама, пока её не поправили руками
  const priced = selectedProjectIds.length > 1;
  const itemsSum = (prices: Record<string, string>, ids = selectedProjectIds) => {
    const all = ids.map((id) => parseDecimal(prices[id] || ""));
    return ids.length > 1 && all.every((v) => v !== null && v >= 0) ? Math.round(all.reduce<number>((s, v) => s + v!, 0) * 100) / 100 : null;
  };
  const itemsTotal = itemsSum(itemPrices);
  const totalNow = price.trim() ? parseDecimal(price) : null;
  const diffKey = `${itemsTotal}|${totalNow}`;
  // Разницу клиент увидит в документах как скидку или доплату, поэтому о ней спрашиваем
  const diffOpen = itemsTotal !== null && itemsTotal !== totalNow && keptDiff !== diffKey;
  const setTotal = (sum: number) => {
    unitTyped.current = false;
    setPrice(String(sum));
    setUnitPrice(newQty > 1 ? String(Math.round((sum / newQty) * 100) / 100) : "");
    setErrors((x) => ({ ...x, price: undefined }));
  };
  const changeItemPrice = (pid: string, value: string) => {
    const next = { ...itemPrices, [pid]: value };
    setItemPrices(next);
    setAskDiff(false);
    const sum = itemsSum(next);
    if (sum !== null && (!price.trim() || parseDecimal(price) === itemsTotal)) setTotal(sum);
  };

  const oldQty = Number(editing?.quantity || 1);
  const newQty = Math.max(1, Number(quantity) || 1);
  const oldPrice = Number(editing?.total_price || 0);
  const scaledPrice = Math.round((oldPrice / oldQty) * newQty * 100) / 100;
  const newPrice = oldPrice > 0 && newQty !== oldQty && parseDecimal(price) === oldPrice ? scaledPrice : null;
  const canScale = !!editing && newQty !== oldQty && openProjects(editing).length > 0;
  // С одной штуки план часто уже введён на всю партию, поэтому там решает человек
  const scaling = canScale ? (scalePlan ?? (oldQty > 1 ? true : null)) : false;
  const scaleRef = useRef<HTMLDivElement>(null);
  const [askScale, setAskScale] = useState(false);
  useEffect(() => {
    if (!canScale) setAskScale(false);
  }, [canScale]);

  const archiveFromForm = (target: AnyRec) => {
    const total = price.trim() ? parseDecimal(price) : null;
    askArchive({ ...target, fromForm: true, status: orderStatus, balance_due: total === null ? 0 : total - Number(target.prepayment || 0) });
  };

  // Поле с ошибкой может быть за краем длинной формы
  const showBadField = () =>
    window.setTimeout(() => document.querySelector('[role="dialog"] [aria-invalid="true"]')?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);

  const submitOrder = (archived?: boolean, then?: (saved: AnyRec) => void) => {
    const total = price.trim() ? parseDecimal(price) : null;
    const prepay = prepayment.trim() ? parseDecimal(prepayment) : null;
    const next: typeof errors = {};
    if (!client.trim()) next.client = t("orders.clientRequired");
    if (price.trim() && (total === null || total < 0)) next.price = t("orders.badMoney");
    if (prepayment.trim() && (prepay === null || prepay < 0)) next.prepay = t("orders.badMoney");
    else if (total !== null && prepay !== null && prepay > total) next.prepay = t("orders.prepayTooBig");
    const rate = assignee.trim() && assigneeRate.trim() ? parseDecimal(assigneeRate) : null;
    const badRate = !!assignee.trim() && !!assigneeRate.trim() && (rate === null || rate < 0);
    const badNumber = (v: string) => !!v.trim() && !(Number(parseDecimal(v) ?? -1) >= 0);
    if (badRate) next.rate = t("orders.badMoney");
    if (badRate || windows.some((w) => badSize(w.width) || badSize(w.height)) || (priced && selectedProjectIds.some((id) => badNumber(itemPrices[id] || "")))) {
      setMoreOpen(true);
      if (!badRate) toast(t("Проверьте размеры окон и цены изделий"), "error");
      setErrors(next);
      showBadField();
      return;
    }
    setErrors(next);
    if (diffOpen) return setAskDiff(true);
    if (scaling === null) {
      setAskScale(true);
      scaleRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    // Чипы способа уже подсвечены как незаполненные
    if (Object.keys(next).length) return void showBadField();
    if (!editing && prepay && !payMethod) return;
    const asksFirst =
      editing &&
      editing.status !== orderStatus &&
      needsCloseQuestion({ ...editing, balance_due: total === null ? 0 : total - Number(editing.prepayment || 0) }, orderStatus);
    save.mutate({
      // Имя вернули как было: связь с карточкой клиента сохраняем
      client_id: clientId || (editing && client.trim() === editing.client_name ? editing.client_id : null) || null,
      client_name: client.trim(),
      contact: contact.trim(),
      description: description.trim(),
      project_ids: selectedProjectIds,
      current_project_id: currentProjectId || null,
      status: asksFirst ? editing.status : orderStatus,
      deadline: deadline ? dayIso(deadline) : null,
      total_price: total,
      // В готовом заказе деньги меняет только история оплат
      ...(editing ? {} : { prepayment: prepay, payment_method: payMethod }),
      notes: notes.trim(),
      quantity: newQty,
      ...(scaling ? { scale_projects: true } : {}),
      ...(archived === undefined ? {} : { archived }),
      address: address.trim(),
      assignee: assignee.trim(),
      ...(staff ? {} : { assignee_rate: rate }),
      windows: windowPayload(windows),
      project_quantities: Object.fromEntries(selectedProjectIds.map((id) => [id, priced ? Number(itemQty[id]) || null : null])),
      project_prices: Object.fromEntries(selectedProjectIds.map((id) => [id, priced ? parseDecimal(itemPrices[id] || "") : null])),
    }, { onSuccess: (saved) => !asksFirst && then?.(saved) });
  };

  const isOverdue = (o: AnyRec) => {
    if (!o.deadline || !ACTIVE_STATUSES.includes(o.status) || o.status === "ready" || o.archived) return false;
    const d = new Date(o.deadline);
    d.setHours(23, 59, 59, 999);
    return d.getTime() < Date.now();
  };

  const isDueSoon = (o: AnyRec) => {
    if (!o.deadline || !ACTIVE_STATUSES.includes(o.status) || o.status === "ready" || o.archived || isOverdue(o)) return false;
    const d = new Date(o.deadline);
    d.setHours(23, 59, 59, 999);
    const diff = d.getTime() - Date.now();
    return diff >= 0 && diff <= 3 * 24 * 60 * 60 * 1000;
  };

  const openCreateProject = (o: AnyRec) => {
    const orderProjs: AnyRec[] = o.projects?.length ? o.projects : [];
    const base = (o.description || "").trim().split("\n")[0].slice(0, 60) || o.client_name;
    setCreateProjOrder(o);
    setProjSheetMode("new");
    setPickedProjId("");
    setNewProjName(orderProjs.length ? "" : base);
    setNewProjType(guessProjectType(projectTypes, orderProjs.length ? "" : base));
    setTypeTouched(false);
    setNewProjSize("");
    setNewProjError("");
  };

  const planChips = (
          [
            ["today", t("Сегодня")],
            ["week", t("Неделя")],
            ["debt", t("С долгом")],
            ["issued_debt", t("Выдан, не оплачен")],
            ["overdue", t("Просроченные")],
            ["unplanned", t("Без изделия")],
          ] as const
        ).map(([k, label]) => (
          <Chip
            key={k}
            label={label}
            clickable
            color={specialFilter !== k ? "default" : k === "overdue" ? "error" : "primary"}
            variant={specialFilter === k ? "filled" : "outlined"}
            onClick={() => {
              setStatus("");
              setSpecialFilter(specialFilter === k ? "" : k);
            }}
          />
        ));

  return (
    <Stack spacing={{ xs: 1.25, sm: 2 }}>
      <ListMotion ids={items.map((x: AnyRec) => String(x.id))} />
      <Stack direction="row" spacing={1.25} alignItems="center">
        <TextField
          placeholder={isSmUp ? t("orders.search") : t("Поиск…")}
          value={q}
          onChange={(e) => {
            // Ищем по всем заказам: забытый фильтр иначе прячет найденное
            if (!q && e.target.value) {
              setStatus("");
              setSpecialFilter("");
            }
            setQ(e.target.value);
          }}
          size="small"
          fullWidth
          slotProps={{
            htmlInput: { "aria-label": t("orders.search") },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
              endAdornment: q ? (
                <InputAdornment position="end">
                  <IconButton size="small" edge="end" aria-label={t("Очистить поиск")} onClick={() => setQ("")}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            },
          }}
        />
        {!isSmUp && (
          <>
            <IconButton
              className="tap"
              aria-label={t("Сортировка")}
              onClick={(e) => setSortAnchor(e.currentTarget)}
              sx={{
                flexShrink: 0,
                width: 40,
                height: 40,
                minWidth: 40,
                minHeight: 40,
                border: `1px solid ${theme.md3.outlineVariant}`,
                bgcolor: theme.palette.background.paper,
              }}
            >
              <SwapVertIcon fontSize="small" />
            </IconButton>
            <Menu anchorEl={sortAnchor} open={!!sortAnchor} onClose={() => setSortAnchor(null)}>
              {([["deadline", t("orders.sortDeadline")], ["created_desc", t("Сначала новые")]] as const).map(([k, label]) => (
                <MenuItem
                  key={k}
                  selected={sort === k}
                  onClick={() => {
                    setSort(k);
                    setSortAnchor(null);
                  }}
                >
                  {label}
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
        {isSmUp && <FormControl size="small" sx={{ minWidth: 176, flexShrink: 0 }}>
          <InputLabel id="orders-sort-label">{t("Сортировка")}</InputLabel>
          <Select
            labelId="orders-sort-label"
            label={t("Сортировка")}
            value={sort}
            onChange={(e) => setSort(e.target.value as "created_desc" | "deadline")}
          >
            <MenuItem value="created_desc">{t("Сначала новые")}</MenuItem>
            <MenuItem value="deadline">{t("orders.sortDeadline")}</MenuItem>
          </Select>
        </FormControl>}
      </Stack>

      <Box
        className="no-scrollbar"
        sx={{
          display: "flex",
          gap: 0.75,
          flexWrap: { xs: "nowrap", sm: "wrap" },
          overflowX: { xs: "auto", sm: "visible" },
          mr: { xs: -2, sm: 0 },
          pr: { xs: 2, sm: 0 },
          pb: 0.25,
          "& .MuiChip-root": {
            height: 36,
            flex: "0 0 auto",
          },
          "& .MuiChip-label": {
            px: { xs: 1, sm: 1.5 },
          },
        }}
      >
        <Chip
          label={t("Все")}
          clickable
          color={!status && !specialFilter ? "primary" : "default"}
          variant={!status && !specialFilter ? "filled" : "outlined"}
          onClick={() => {
            setStatus("");
            setSpecialFilter("");
          }}
          sx={{ flexShrink: { sm: 0 } }}
        />
        {isSmUp && planChips}
        {isSmUp ? (
          <>
            {Object.entries(ORDER_STATUSES).map(([k, v]) => (
              <Chip
                key={k}
                label={v}
                clickable
                color={!specialFilter && status === k ? "primary" : "default"}
                variant={!specialFilter && status === k ? "filled" : "outlined"}
                onClick={() => {
                  setSpecialFilter("");
                  setStatus(status === k ? "" : k);
                }}
                sx={{ flexShrink: 0 }}
              />
            ))}
            <Chip
              icon={<ArchiveOutlinedIcon />}
              label={t("orders.archiveFilter")}
              clickable
              color={!specialFilter && archivedView ? "primary" : "default"}
              variant={!specialFilter && archivedView ? "filled" : "outlined"}
              onClick={() => {
                setSpecialFilter("");
                setStatus(archivedView ? "" : "archived");
              }}
              sx={{ flexShrink: 0 }}
            />
          </>
        ) : (
          <Chip
            label={
              archivedView
                ? t("orders.archiveFilter")
                : status
                  ? ORDER_STATUSES[status] || status
                  : t("Статус")
            }
            clickable
            color={!specialFilter && status ? "primary" : "default"}
            variant={!specialFilter && status ? "filled" : "outlined"}
            onClick={() => setStatusSheetOpen(true)}
            onDelete={() => setStatusSheetOpen(true)}
            deleteIcon={<ExpandMoreIcon fontSize="small" />}
            sx={{
              "& .MuiChip-label": { overflow: "hidden", textOverflow: "ellipsis", pr: 0.75 },
              "& .MuiChip-deleteIcon": { ml: -0.5, mr: 0.5, flexShrink: 0 },
            }}
          />
        )}
        {!isSmUp && planChips}
      </Box>

      {(specialFilter === "today" || specialFilter === "week") && !query.isPending && (
        <PlanByDay orders={items} days={specialFilter === "week" ? 6 : 0} onOpen={(o, id) => {
          if (!id) {
            setHighlightedOrderId(o.id);
            return;
          }
          setVisitId(id);
          setVisitsOrder(o);
        }} />
      )}

      {items.length > 0 && archivedHits > 0 && (
        <Button variant="outlined" size="small" onClick={() => { setSpecialFilter(""); setStatus("archived"); }} sx={{ mb: 1.5 }}>
          {t("В архиве нашлось ещё: {{n}}", { n: archivedHits })}
        </Button>
      )}
      {query.isPending ? (
        <Stack spacing={1.5}>
          {[0, 1].map((i) => (
            <Skeleton key={i} variant="rectangular" height={160} sx={{ borderRadius: "16px" }} />
          ))}
        </Stack>
      ) : query.isLoadingError ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => void query.refetch()}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("orders.loadFailed")}
        </Alert>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ReceiptLongOutlinedIcon />}
          title={status || specialFilter || q ? t("Ничего не найдено") : t("orders.emptyTitle")}
          text={
            archivedHits
              ? t("Зато в архиве нашлось: {{n}}", { n: archivedHits })
              : status || specialFilter || q ? t("Измените поиск или фильтры.") : t("orders.emptyText")
          }
          action={
            archivedHits ? (
              <Button variant="outlined" onClick={() => { setSpecialFilter(""); setStatus("archived"); }}>
                {t("Показать в архиве")}
              </Button>
            ) : status || specialFilter || q ? (
              <Button variant="outlined" onClick={() => { setStatus(""); setSpecialFilter(""); setQ(""); }}>
                {t("Сбросить")}
              </Button>
            ) : (
              <Button variant="contained" onClick={openCreate}>
                {t("orders.newOrder")}
              </Button>
            )
          }
        />
      ) : (
        <Grid container spacing={1.5}>
          {shown.map((o) => {
            const orderProjects: AnyRec[] = o.projects?.length ? o.projects : [];
            const activeOrder = !o.archived && ACTIVE_STATUSES.includes(o.status);
            const nextVisit = o.archived || o.status === "cancelled" ? null : activeOrder ? (o.visits || []).find((v: AnyRec) => !v.done) : visitsAhead(o)[0];
            const noPrice = o.total_price == null;
            const refunded = -((o.payments || []) as AnyRec[]).reduce((sum, x) => sum + Math.min(0, Number(x.amount)), 0);
            const canTakeMoney = !o.archived && (noPrice ? o.status !== "cancelled" : Number(o.balance_due) > 0);
            const ordCur = o.currency || "KZT";
            const cLink = contactHref(String(o.contact || ""));
            const waUrl = buildWhatsAppUrl(String(o.contact || ""), buildOrderClientMessage(o, ordCur));
            const tgUrl = buildTelegramUrl(String(o.contact || ""));

            return (
              <Grid key={o.id} data-mid={o.id} size={{ xs: 12, lg: 6 }}>
                <Card
                  id={`order-card-${o.id}`}
                  sx={{
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    ...(highlightedOrderId === o.id
                      ? { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 }
                      : {}),
                  }}
                >
                  <CardContent
                    sx={{
                      p: { xs: 1.5, sm: 2 },
                      "&:last-child": { pb: { xs: 1.5, sm: 2 } },
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                  {/* Шапка карточки */}
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack
                        direction="row"
                        alignItems="center"
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ columnGap: 1, rowGap: 0.25, minWidth: 0 }}
                      >
                        <Box
                          className="tap"
                          component="button"
                          type="button"
                          onClick={() =>
                            setClientSheetTarget({
                              clientId: o.client_id || null,
                              name: o.client_name,
                              contact: o.contact || "",
                            })
                          }
                          sx={{
                            border: 0,
                            bgcolor: "transparent",
                            p: 0,
                            m: 0,
                            textAlign: "left",
                            color: "inherit",
                            cursor: "pointer",
                            minWidth: 0,
                            maxWidth: "100%",
                            minHeight: 36,
                            my: -0.5,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 0.5,
                            "&:focus": { outline: "none" },
                            "&:focus-visible": {
                              outline: `2px solid ${theme.palette.primary.main}`,
                              outlineOffset: 2,
                              borderRadius: "4px",
                            },
                            "&:hover .client-name-text": { textDecoration: "underline" },
                          }}
                        >
                          <Typography className="client-name-text" variant="h4" noWrap>
                            {o.client_name}
                          </Typography>
                          {o.number != null && (
                            <Typography variant="body2" color="text.secondary" className="tabular-nums" sx={{ flexShrink: 0 }}>
                              №{o.number}
                            </Typography>
                          )}
                          {o.client_has_measurements && (
                            <StraightenOutlinedIcon
                              aria-label={t("Есть мерки")}
                              sx={{ fontSize: 16, color: theme.palette.primary.main, flexShrink: 0 }}
                            />
                          )}
                        </Box>
                        {o.contact && (
                          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                            {!isSmUp && (waUrl || tgUrl) ? null : cLink ? (
                              <Link
                                href={cLink.href}
                                target={cLink.external ? "_blank" : undefined}
                                rel={cLink.external ? "noreferrer" : undefined}
                                variant="body2"
                                noWrap
                                sx={{ fontSize: "0.75rem" }}
                              >
                                {o.contact}
                              </Link>
                            ) : (
                              <Typography variant="body2" color="text.secondary" noWrap sx={{ fontSize: "0.75rem" }}>
                                {o.contact}
                              </Typography>
                            )}
                            {waUrl && (
                              <IconButton
                                size="small"
                                component="a"
                                href={waUrl}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={t("Написать в WhatsApp")}
                                sx={{ width: 36, height: 36, minWidth: 36, minHeight: 36, my: -0.5, color: theme.md3.success }}
                              >
                                <ChatOutlinedIcon fontSize="small" />
                              </IconButton>
                            )}
                            {tgUrl && !waUrl && (
                              <IconButton
                                size="small"
                                component="a"
                                href={tgUrl}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={t("Написать в Telegram")}
                                sx={{ width: 36, height: 36, minWidth: 36, minHeight: 36, my: -0.5, color: theme.palette.primary.main }}
                              >
                                <SendOutlinedIcon fontSize="small" />
                              </IconButton>
                            )}
                          </Stack>
                        )}
                      </Stack>
                      {o.description && (
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          noWrap={!isSmUp}
                          className="tap"
                          onClick={() => openEdit(o)}
                          sx={{ mt: 0.25, cursor: "pointer" }}
                        >
                          {o.description.replace(/\s*\n\s*/g, ", ")}
                        </Typography>
                      )}
                      {(Number(o.quantity) > 1 || o.assignee || o.address) && (
                        <Typography variant="body2" color="text.secondary" noWrap={!isSmUp} className="tap" onClick={() => openEdit(o)} sx={{ mt: 0.25, cursor: "pointer" }}>
                          {[
                            Number(o.quantity) > 1 &&
                              (noPrice
                                ? t("{{n}} шт.", { n: num(o.quantity) })
                                : t("{{n}} шт. по {{price}}", { n: num(o.quantity), price: money(Number(o.total_price) / Number(o.quantity), ordCur) })),
                            o.assignee && t("шьёт {{name}}", { name: o.assignee }),
                            o.address,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </Typography>
                      )}
                      {o.windows?.length > 0 && (
                        <Typography variant="body2" color="text.secondary" className="tap" onClick={() => openEdit(o)} sx={{ mt: 0.25, cursor: "pointer", display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                          {t("Окна")}: {(o.windows as AnyRec[]).map((w) => windowText(w, t("см"))).join(", ")}
                        </Typography>
                      )}
                      {o.notes && (
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          noWrap
                          className="tap"
                          onClick={() => openEdit(o)}
                          sx={{ mt: 0.25, cursor: "pointer" }}
                        >
                          {t("Заметка")}: {o.notes.replace(/\s*\n\s*/g, ", ")}
                        </Typography>
                      )}
                    </Box>
                    <IconButton
                      aria-label={t("Действия")}
                      onClick={(e) => setOrderMenu({ anchor: e.currentTarget, order: o })}
                      size="small"
                      sx={{ mt: -0.5, mr: -0.75, flexShrink: 0 }}
                    >
                      <MoreVertIcon fontSize="small" />
                    </IconButton>
                  </Stack>

                  {/* Статус и срок: рабочий статус всегда отдельно от метки срока */}
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                    <Chip
                      size="small"
                      clickable={!o.archived}
                      onClick={!o.archived ? () => setQuickStatusOrder(o) : undefined}
                      label={ORDER_STATUSES[o.status] || o.status}
                      deleteIcon={!o.archived ? <ExpandMoreIcon /> : undefined}
                      onDelete={!o.archived ? () => setQuickStatusOrder(o) : undefined}
                      sx={{
                        bgcolor: theme.md3.surfaceContainer,
                        "& .MuiChip-deleteIcon": { ml: -0.5, mr: 0.25 },
                      }}
                    />
                    {isOverdue(o) ? (
                      <Chip
                        size="small"
                        label={`${t("orders.overdue")}${o.deadline ? `, ${dateRu(o.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}` : ""}`}
                        sx={{
                          bgcolor: theme.md3.errorContainer,
                          color: theme.md3.onErrorContainer,
                          fontWeight: 600,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    ) : isDueSoon(o) ? (
                      <Chip
                        size="small"
                        label={dayInput(0, o.deadline) === dayInput() ? t("Срок сегодня") : `${t("orders.dueSoon")}${o.deadline ? `, ${dateRu(o.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}` : ""}`}
                        sx={{
                          bgcolor: theme.md3.warningContainer,
                          color: theme.md3.onWarningContainer,
                          fontWeight: 600,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    ) : o.deadline ? (
                      <Typography
                        variant="caption"
                        sx={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 0.5,
                          whiteSpace: "nowrap",
                          color: "text.secondary",
                        }}
                      >
                        <CalendarTodayOutlinedIcon sx={{ fontSize: 14 }} />
                        {dateRu(o.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}
                      </Typography>
                    ) : null}
                    {nextVisit && (
                      <Chip
                        size="small"
                        clickable
                        icon={<EventOutlinedIcon />}
                        label={`${nextVisit.title}, ${visitWhen(nextVisit.starts_at)}`}
                        onClick={() => {
                          setVisitId(undefined);
                          setVisitsOrder(o);
                        }}
                        sx={{ bgcolor: theme.md3.surfaceContainer, maxWidth: "100%" }}
                      />
                    )}
                  </Stack>

                  {/* Изделие(я) сразу под статусом и сроком */}
                  {activeOrder && !staff && orderProjects.length === 0 && (
                    <Button
                      size="small"
                      variant="text"
                      className="tap"
                      startIcon={<ContentCutOutlinedIcon />}
                      onClick={() => openCreateProject(o)}
                      sx={{
                        mt: 0.75,
                        px: 0,
                        py: 0,
                        minHeight: 36,
                        minWidth: 0,
                        alignSelf: "flex-start",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {t("Привязать изделие")}
                    </Button>
                  )}

                  {orderProjects.length > 0 && (
                    <Stack spacing={0.25} sx={{ mt: 1 }}>
                      {orderProjects.map((p: AnyRec) => {
                        const open = activeOrder && !["completed", "cancelled", "archived"].includes(p.status);
                        const several = orderProjects.length > 1;
                        return (
                          <Stack key={p.project_id} direction="row" alignItems="center" spacing={1}>
                            <Box
                              {...(staff
                                ? {}
                                : { component: "button", type: "button", className: "tap", onClick: () => void navigate({ to: "/projects/$id", params: { id: p.project_id } }) })}
                              sx={{
                                flex: 1,
                                minWidth: 0,
                                minHeight: 32,
                                border: 0,
                                p: 0,
                                bgcolor: "transparent",
                                color: "text.primary",
                                fontFamily: "inherit",
                                display: "flex",
                                alignItems: "center",
                                gap: 0.75,
                                textAlign: "left",
                                cursor: staff ? "default" : "pointer",
                              }}
                            >
                              <ContentCutOutlinedIcon sx={{ fontSize: 16, flexShrink: 0, color: "text.secondary" }} />
                              <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
                                {p.name}
                              </Typography>
                              {several && p.price != null && (
                                <Typography variant="body2" color="text.secondary" className="tabular-nums" sx={{ flexShrink: 0 }}>
                                  {p.quantity > 1 && `${t("{{n}} шт.", { n: num(p.quantity) })}, `}{money(p.price, ordCur)}
                                </Typography>
                              )}
                              {!staff && !(several && open) && <ChevronRightIcon sx={{ fontSize: 16, flexShrink: 0, color: "text.secondary" }} />}
                            </Box>
                            {/* Выбор текущего изделия нужен, только когда их в заказе несколько */}
                            {several && open && p.is_current ? (
                              <Chip size="small" label={t("orders.currentNow")} />
                            ) : several && open ? (
                              <Button
                                size="small"
                                variant="text"
                                onClick={async () => {
                                  await post(`/api/v1/orders/${o.id}/current-project`, {
                                    project_id: p.project_id,
                                  });
                                  invalidate();
                                  toast(t("orders.currentChanged"));
                                }}
                              >
                                {t("orders.makeCurrent")}
                              </Button>
                            ) : null}
                          </Stack>
                        );
                      })}
                    </Stack>
                  )}

                  {/* Деньги одной строкой внизу карточки */}
                  {(!noPrice || Number(o.prepayment) > 0) && (
                    <Box sx={{ mt: "auto", pt: 1.25 }}>
                      <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1}
                        sx={{ pt: 1.25, borderTop: `1px solid ${alpha(theme.md3.outlineVariant, 0.45)}` }}
                      >
                        <Typography variant="body2" color="text.secondary" className="tabular-nums" sx={{ minWidth: 0 }}>
                          {Number(o.balance_due) > 0 ? t("Долг") : t("orders.prepaymentLabel")}{" "}
                          <Box component="span" sx={{ fontWeight: 600, fontSize: "1rem", color: "text.primary", whiteSpace: "nowrap" }}>
                            {money(Number(o.balance_due) > 0 ? o.balance_due : o.prepayment || 0, ordCur)}
                          </Box>
                          {Number(o.balance_due) > 0 && Number(o.prepayment || 0) > 0 && (
                            <Box component="span" sx={{ whiteSpace: "nowrap" }}>
                              {" "}{t("из {{sum}}", { sum: money(o.total_price, ordCur) })}
                            </Box>
                          )}
                          {noPrice && `, ${t("цена не указана")}`}
                          {o.status === "cancelled" && refunded > 0 && `, ${t("возвращено")} ${money(refunded, ordCur)}`}
                        </Typography>
                        {canTakeMoney && (
                          <Button
                            variant="outlined"
                            size="small"
                            onClick={() => openMoney(o)}
                            sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
                          >
                            {t("Оплата")}
                          </Button>
                        )}
                      </Stack>
                    </Box>
                  )}
                </CardContent>
              </Card>
            </Grid>
            );
          })}
        </Grid>
      )}

      {/* Мобильный выбор статуса заказа в компактной шторке */}
      {statusSheetOpen && (
        <ResponsiveSheet
          open
          onClose={() => setStatusSheetOpen(false)}
          title={t("orders.status")}
          maxWidth="xs"
        >
          <Stack spacing={0.5}>
            {[
              { key: "", label: t("Все статусы") },
              ...Object.entries(ORDER_STATUSES).map(([k, v]) => ({ key: k, label: v })),
              { key: "archived", label: t("orders.archiveFilter") },
            ].map((opt) => {
              const selected = !specialFilter && status === opt.key;
              return (
                <Button
                  key={opt.key || "all"}
                  fullWidth
                  variant={selected ? "contained" : "text"}
                  color={selected ? "primary" : "inherit"}
                  onClick={() => {
                    setSpecialFilter("");
                    setStatus(opt.key);
                    setStatusSheetOpen(false);
                  }}
                  sx={{ justifyContent: "flex-start", minHeight: 48, borderRadius: "12px" }}
                >
                  {opt.label}
                </Button>
              );
            })}
          </Stack>
        </ResponsiveSheet>
      )}

      {/* Деньги по заказу: детали и запись оплаты */}
      {moneyOrder && (() => {
        const o = moneyOrder;
        const cur = o.currency || "KZT";
        const noPrice = o.total_price == null;
        const canPay = !o.archived && (noPrice ? o.status !== "cancelled" : Number(o.balance_due) > 0);
        const payments: AnyRec[] = o.payments || [];
        const hasCostBasis = o.profit_basis === "snapshot" || Number(o.planned_cost || 0) > 0;
        const rows: [string, string][] = [
          [t("Цена"), noPrice ? t("не указана") : money(o.total_price, cur)],
          [t("orders.prepaymentLabel"), money(o.prepayment || 0, cur)],
          ...(noPrice ? [] : ([[t("Долг"), money(o.balance_due, cur)]] as [string, string][])),
        ];
        if (hasCostBasis && o.profit != null) {
          rows.push([
            o.profit_basis === "snapshot"
              ? t("orders.profitSnapshot")
              : o.planned_labor_is_actual_only
                ? t("orders.profitPlannedNoHours")
                : t("orders.profitPlanned"),
            money(o.profit, cur),
          ]);
        } else if (!staff && o.projects?.length && o.status !== "cancelled" && !noPrice) {
          rows.push([t("orders.profitPlanned"), t("нет цен материалов")]);
        }
        if (Number(o.assignee_due) > 0) rows.push([t("Сдельно, {{name}}", { name: o.assignee }), money(o.assignee_due, cur)]);
        return (
          <ResponsiveSheet open onClose={() => setMoneyOrder(null)} title={o.number != null ? `№${o.number}, ${o.client_name}` : o.client_name} maxWidth="xs">
            <Stack spacing={2}>
              <Stack spacing={1}>
                {rows.map(([label, value]) => (
                  <Stack key={label} direction="row" justifyContent="space-between" spacing={2}>
                    <Typography variant="body2" color="text.secondary">
                      {label}
                    </Typography>
                    <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                      {value}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
              {payments.length > 0 && (
                <Stack spacing={0.5}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    {t("История оплат")}
                  </Typography>
                  {payments.map((pay) => (
                    <Stack key={pay.id} direction="row" alignItems="center" spacing={1}>
                      <Typography
                        {...(staff
                          ? {}
                          : {
                              component: "button",
                              type: "button",
                              "aria-label": t("Изменить способ оплаты"),
                              onClick: (e: React.MouseEvent<HTMLElement>) => setMethodMenu({ anchor: e.currentTarget, order: o, pay }),
                            })}
                        variant="body2"
                        color="text.secondary"
                        sx={{ flex: 1, minWidth: 0, minHeight: 36, border: 0, p: 0, bgcolor: "transparent", fontFamily: "inherit", textAlign: "left", cursor: staff ? "default" : "pointer" }}
                      >
                        {[dateRu(pay.paid_at), payMethods.find(([k]) => k === pay.method)?.[1] || t("Способ не указан").toLocaleLowerCase(), pay.note || (Number(pay.amount) < 0 ? t("Возврат") : ""), pay.author && t("приём: {{name}}", { name: pay.author })]
                          .filter(Boolean)
                          .join(", ")}
                      </Typography>
                      <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                        {money(pay.amount, cur)}
                      </Typography>
                      {!staff && (
                        <IconButton size="small" aria-label={t("Удалить оплату")} onClick={() => setDeletePayment({ order: o, pay })}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>
                  ))}
                </Stack>
              )}
              {!staff && o.price_log?.length > 0 && (
                <Stack spacing={0.5}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    {t("Цена менялась")}
                  </Typography>
                  {(o.price_log as AnyRec[]).map((x) => (
                    <Stack key={x.at} direction="row" justifyContent="space-between" spacing={2}>
                      <Typography variant="body2" color="text.secondary">
                        {[dateRu(x.at), x.author || t("вы")].join(", ")}
                      </Typography>
                      <Typography variant="body2" className="tabular-nums" sx={{ textAlign: "right" }}>
                        {money(x.old, cur)} → {x.new == null ? t("не указана") : money(x.new, cur)}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
              {!staff && o.status === "cancelled" && Number(o.prepayment) > 0 && (
                <Button
                  variant="outlined"
                  fullWidth
                  disabled={refunding}
                  onClick={async () => {
                    setRefunding(true);
                    try {
                      setMoneyOrder(await patch<AnyRec>(`/api/v1/orders/${o.id}`, { refund: true }, { silent: true }));
                      invalidate();
                      toast(t("Возврат записан"));
                    } catch (e) {
                      toastError(e, t("common.error"));
                    } finally {
                      setRefunding(false);
                    }
                  }}
                >
                  {t("Записать возврат {{sum}}", { sum: money(o.prepayment, cur) })}
                </Button>
              )}
              {canPay && (
                <>
                  <PayMethodChips value={payMethod} onChange={setPayMethod} />
                  <TextField
                    size="small"
                    type="date"
                    label={t("Дата оплаты")}
                    value={payDay}
                    onChange={(e) => setPayDay(e.target.value)}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayInput() } }}
                    fullWidth
                  />
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <TextField
                      size="small"
                      label={t("orders.partialAmount")}
                      value={partialAmount}
                      onChange={(e) => {
                        setPartialAmount(e.target.value);
                        setPartialError("");
                      }}
                      error={!!partialError}
                      helperText={partialError}
                      slotProps={{ htmlInput: { inputMode: "decimal" } }}
                      sx={{ flex: 1 }}
                    />
                    <Button
                      variant="contained"
                      disabled={payPartial.isPending || !payMethod}
                      sx={{ height: 40, minHeight: 40, whiteSpace: "nowrap" }}
                      onClick={() => {
                        const amt = parseDecimal(partialAmount);
                        if (amt === null || amt <= 0) {
                          setPartialError(t("orders.badMoney"));
                          return;
                        }
                        if (!noPrice && amt > Number(o.balance_due)) {
                          setPartialError(t("orders.partialTooBig"));
                          return;
                        }
                        payPartial.mutate({ order: o, amount: amt, method: payMethod });
                      }}
                    >
                      {t("orders.recordPay")}
                    </Button>
                  </Stack>
                  {!noPrice && <Button
                    variant="outlined"
                    fullWidth
                    disabled={payPartial.isPending || !payMethod}
                    onClick={() => {
                      setMoneyOrder(null);
                      setConfirmPayOrder(o);
                    }}
                  >
                    {t("Закрыть долг")}
                  </Button>}
                </>
              )}
            </Stack>
          </ResponsiveSheet>
        );
      })()}

      {/* Подтверждение полной оплаты заказа */}
      <ConfirmDialog
        open={!!confirmPayOrder}
        title={t("Отметить оплату")}
        destructive={false}
        text={
          confirmPayOrder
            ? t("Отметить полную оплату {{sum}}?", {
                sum: [money(confirmPayOrder.balance_due, confirmPayOrder.currency || "KZT"), payMethods.find(([k]) => k === payMethod)?.[1].toLocaleLowerCase()]
                  .filter(Boolean)
                  .join(", "),
              })
            : ""
        }
        confirmLabel={t("Отметить оплату")}
        onCancel={() => setConfirmPayOrder(null)}
        onConfirm={() => {
          if (confirmPayOrder) payPartial.mutate({ order: confirmPayOrder, amount: Number(confirmPayOrder.balance_due), method: payMethod });
          setConfirmPayOrder(null);
        }}
      />

      <ConfirmDialog
        open={!!confirmArchive}
        title={t("Убрать заказ с долгом в архив?")}
        text={t("Не оплачено {{sum}}. В архиве этот долг не виден в списке и в итогах.", {
          sum: money(confirmArchive?.balance_due, confirmArchive?.currency || "KZT"),
        })}
        confirmLabel={t("orders.archive")}
        onCancel={() => setConfirmArchive(null)}
        onConfirm={() => {
          const target = confirmArchive;
          setConfirmArchive(null);
          if (target) void archive(target);
        }}
      />

      <ConfirmDialog
        open={!!deletePayment}
        title={t("Удалить оплату?")}
        text={
          deletePayment
            ? t("Запись на {{sum}} исчезнет из истории, долг пересчитается.", {
                sum: money(deletePayment.pay.amount, deletePayment.order.currency || "KZT"),
              })
            : ""
        }
        confirmLabel={t("Удалить")}
        onCancel={() => setDeletePayment(null)}
        onConfirm={async () => {
          const target = deletePayment;
          setDeletePayment(null);
          if (!target) return;
          try {
            setMoneyOrder(await del<AnyRec>(`/api/v1/orders/${target.order.id}/payments/${target.pay.id}`, { silent: true }));
            invalidate();
          } catch (e) {
            toastError(e, t("common.error"));
          }
        }}
      />

      <Menu anchorEl={methodMenu?.anchor || null} open={!!methodMenu} onClose={() => setMethodMenu(null)}>
        {payMethods.map(([k, label]) => (
          <MenuItem
            key={k}
            selected={methodMenu?.pay.method === k}
            onClick={async () => {
              const target = methodMenu;
              setMethodMenu(null);
              if (!target) return;
              try {
                setMoneyOrder(
                  await api<AnyRec>(`/api/v1/orders/${target.order.id}/payments/${target.pay.id}/method`, {
                    method: "PUT",
                    body: JSON.stringify({ method: k }),
                  }),
                );
                invalidate();
              } catch (e) {
                toastError(e, t("common.error"));
              }
            }}
          >
            {label}
          </MenuItem>
        ))}
      </Menu>

      {visitsOrder && (
        <OrderVisitsSheet
          order={visitsOrder}
          orders={allOrdersQuery.data?.items || items}
          visitId={visitId}
          onClose={() => setVisitsOrder(null)}
          onChange={(o) => {
            setVisitsOrder(o);
            invalidate();
          }}
        />
      )}

      {closing && (
        <CloseOrderSheet
          order={closing.order}
          status={closing.status}
          onClose={() => setClosing(null)}
          onSubmit={async (body) => {
            // При ошибке окно остаётся, выбранное не пропадает
            if (await sendStatus(closing.order, body)) setClosing(null);
          }}
        />
      )}

      {/* Создать новое изделие или привязать готовое прямо к заказу */}
      {!!createProjOrder && (
      <ResponsiveSheet
        open
        onClose={() => setCreateProjOrder(null)}
        title={t("orders.createProjectTitle")}
        maxWidth="xs"
        footer={
          projSheetMode === "existing" && availableProjectsForLink.length > 0 ? (
            <Button
              variant="contained"
              fullWidth
              disabled={!pickedProjId || linkingProj}
              onClick={async () => {
                if (!createProjOrder || !pickedProjId || linkingProj) return;
                setLinkingProj(true);
                try {
                  const o = createProjOrder;
                  const existingIds = (o.project_ids || []).map(String);
                  const nextIds = existingIds.includes(pickedProjId) ? existingIds : [...existingIds, pickedProjId];
                  await patch(`/api/v1/orders/${o.id}`, {
                    project_ids: nextIds,
                    current_project_id: pickedProjId,
                  });
                  invalidate();
                  qc.invalidateQueries({ queryKey: ["projects"] });
                  qc.invalidateQueries({ queryKey: ["project", pickedProjId] });
                  setCreateProjOrder(null);
                  toast(t("orders.projectLinked"));
                } catch (e) {
                  toastError(e, t("common.error"));
                } finally {
                  setLinkingProj(false);
                }
              }}
            >
              {t("Привязать")}
            </Button>
          ) : (
            <Button
              variant="contained"
              fullWidth
              onClick={async () => {
                if (!createProjOrder) return;
                if (!newProjName.trim()) {
                  setNewProjError(t("Укажите название"));
                  return;
                }
                const o = createProjOrder;
                const existingIds = (o.project_ids || []).map(String);
                const p = await post<AnyRec>("/api/v1/projects", {
                  name: newProjName.trim(),
                  project_type: newProjType || projectTypes[0] || "Прочее",
                  size: newProjSize.trim(),
                });
                // Изделие уже создано: закрываем форму сразу, иначе повтор создаст второе
                setCreateProjOrder(null);
                const linked = await patch(`/api/v1/orders/${o.id}`, {
                  project_ids: [...existingIds, p.id],
                  current_project_id: p.id,
                }).then(() => true, () => false);
                invalidate();
                qc.invalidateQueries({ queryKey: ["projects"] });
                qc.invalidateQueries({ queryKey: ["orders-projects"] });
                if (linked) toast(t("orders.projectLinked"));
                else toast(t("Изделие создано, но не привязалось к заказу. Выберите его в заказе"), "error");
                void navigate({ to: "/projects/$id", params: { id: p.id } });
              }}
            >
              {t("orders.createAndOpen")}
            </Button>
          )
        }
      >
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t("orders.createProjectForClient", { name: createProjOrder?.client_name || "" })}
          </Typography>
          {availableProjectsForLink.length > 0 && (
            <ToggleButtonGroup
              exclusive
              fullWidth
              size="small"
              value={projSheetMode}
              onChange={(_e, next) => {
                if (next) setProjSheetMode(next);
              }}
            >
              <ToggleButton value="new">{t("Создать новое")}</ToggleButton>
              <ToggleButton value="existing">{t("Выбрать готовое")}</ToggleButton>
            </ToggleButtonGroup>
          )}
          {projSheetMode === "existing" && availableProjectsForLink.length > 0 ? (
            <Stack spacing={0.75}>
              {availableProjectsForLink.map((p) => {
                const pid = String(p.id);
                const selected = pickedProjId === pid;
                return (
                  <Stack
                    key={pid}
                    component="button"
                    type="button"
                    direction="row"
                    alignItems="center"
                    spacing={1}
                    onClick={() => setPickedProjId(pid)}
                    sx={{
                      border: 0,
                      textAlign: "left",
                      cursor: "pointer",
                      px: 1.25,
                      py: 1,
                      borderRadius: "12px",
                      bgcolor: selected ? theme.md3.primaryContainer : theme.md3.surfaceContainerLow,
                      color: selected ? theme.md3.onPrimaryContainer : "inherit",
                    }}
                  >
                    <Checkbox checked={selected} tabIndex={-1} sx={{ p: 0 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                        {p.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {PROJECT_STATUSES[p.status] || p.status}
                        {p.project_type ? `, ${t(p.project_type)}` : ""}
                      </Typography>
                    </Box>
                  </Stack>
                );
              })}
            </Stack>
          ) : (
            <>
              <TextField
                label={t("Название")}
                value={newProjName}
                onChange={(e) => {
                  setNewProjName(e.target.value);
                  if (!typeTouched) setNewProjType(guessProjectType(projectTypes, e.target.value));
                  setNewProjError("");
                }}
                error={!!newProjError}
                helperText={newProjError}
                fullWidth
              />
              <Stack direction="row" spacing={1.5}>
                <FormControl fullWidth>
                  <InputLabel id="ord-new-proj-type">{t("Тип изделия")}</InputLabel>
                  <Select
                    labelId="ord-new-proj-type"
                    label={t("Тип изделия")}
                    value={newProjType}
                    onChange={(e) => {
                      setTypeTouched(true);
                      setNewProjType(String(e.target.value));
                    }}
                  >
                    {projectTypes.map((pt) => (
                      <MenuItem key={pt} value={pt}>
                        {t(pt)}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <TextField
                  label={t("Размер")}
                  value={newProjSize}
                  onChange={(e) => setNewProjSize(e.target.value)}
                  sx={{ width: 130 }}
                />
              </Stack>
            </>
          )}
        </Stack>
      </ResponsiveSheet>
      )}

      {/* Создание / редактирование заказа */}
      {sheetOpen && (
      <ResponsiveSheet
        open
        onClose={() => {
          draft.discard();
          setSheetOpen(false);
        }}
        restored={draft.restored}
        title={repeating ? t("Повтор заказа №{{n}}", { n: editing?.number }) : editing ? t("orders.editOrder") : t("orders.newOrder")}
        footer={
          <Stack spacing={1}>
            {diffOpen && (
              <Stack spacing={1} role="status">
                <Typography variant="body2" color={askDiff ? "error" : undefined}>
                  {totalNow === null
                    ? t("По изделиям выходит {{items}}, цена заказа не указана", { items: money(itemsTotal, editing?.currency) })
                    : t("По изделиям выходит {{items}}, а цена заказа {{total}}", { items: money(itemsTotal, editing?.currency), total: money(totalNow, editing?.currency) })}
                </Typography>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="outlined" fullWidth onClick={() => setTotal(itemsTotal!)}>
                    {t("Поставить {{sum}}", { sum: money(itemsTotal, editing?.currency) })}
                  </Button>
                  <Button size="small" variant="text" fullWidth onClick={() => setKeptDiff(diffKey)}>
                    {totalNow === null ? t("Без цены") : totalNow < itemsTotal! ? t("Это скидка") : t("Это доплата")}
                  </Button>
                </Stack>
              </Stack>
            )}
            {editing && !repeating && (
              <Button
                variant="outlined"
                color={editing.archived ? "primary" : "inherit"}
                startIcon={editing.archived ? <RestoreFromTrashOutlinedIcon /> : <ArchiveOutlinedIcon />}
                fullWidth
                onClick={() => archiveFromForm(editing)}
              >
                {editing.archived ? t("orders.restore") : t("orders.archive")}
              </Button>
            )}
            <Button variant="contained" fullWidth disabled={save.isPending} onClick={() => submitOrder()}>
              {editing && !repeating ? t("orders.save") : t("orders.create")}
            </Button>
          </Stack>
        }
      >
        <Stack spacing={2}>
          {repeating && (
            <Typography variant="body2" color="text.secondary">
              {t("Новый заказ с копиями изделий, без оплат и срока")}
            </Typography>
          )}
          <Box>
            <TextField
              label={t("orders.client")}
              value={client}
              onChange={(e) => {
                setClient(e.target.value);
                setClientId(null);
                // Контакт подставился от прошлого клиента, к новому имени он не относится
                if (autoContact.current && contact === autoContact.current) setContact("");
                autoContact.current = "";
                setErrors((x) => ({ ...x, client: undefined }));
              }}
              error={!!errors.client}
              helperText={errors.client}
              fullWidth
            />
            {!editing && clientSuggestions.length > 0 && (
              <Box className="no-scrollbar" sx={{ display: "flex", gap: 0.5, overflowX: "auto", py: 1, mb: -1 }}>
                {clientSuggestions.map((cl) => (
                  <Chip
                    key={cl.id}
                    size="small"
                    clickable
                    label={cl.name}
                    onClick={() => {
                      setClientId(cl.id);
                      setClient(cl.name);
                      if (!contact.trim() || contact === autoContact.current) {
                        setContact(cl.contact || "");
                        autoContact.current = cl.contact || "";
                      }
                      setErrors((x) => ({ ...x, client: undefined }));
                    }}
                    sx={{ flexShrink: 0, bgcolor: theme.md3.surfaceContainerLow }}
                  />
                ))}
              </Box>
            )}
          </Box>
          <TextField
            label={t("orders.contact")}
            placeholder="+7 701 555-12-34 / @username"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            slotProps={{ htmlInput: { inputMode: "text" } }}
            fullWidth
          />
          <TextField
            label={t("orders.whatToSew")}
            multiline
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            fullWidth
          />
          <Stack direction="row" spacing={1.5}>
            <TextField
              label={t("orders.deadline")}
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              fullWidth
            />
            <TextField
              label={t("Цена заказа, {{currency}}", { currency: curSym })}
              value={price}
              onChange={(e) => {
                unitTyped.current = false;
                setPrice(e.target.value);
                setUnitPrice("");
                setErrors((x) => ({ ...x, price: undefined }));
              }}
              error={!!errors.price}
              helperText={errors.price}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
          </Stack>

          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: "8px !important" }}>
            {([[0, t("Сегодня")], [1, t("Завтра")], [3, t("Через 3 дня")], [7, t("Через неделю")]] as const).map(([n, label]) => (
              <Chip
                key={n}
                size="small"
                clickable
                label={label}
                color={deadline === dayInput(n) ? "primary" : "default"}
                onClick={() => setDeadline(dayInput(n))}
              />
            ))}
          </Stack>

          {!editing && (
            <>
              <TextField
                label={t("Предоплата, {{currency}}", { currency: curSym })}
                value={prepayment}
                onChange={(e) => {
                  setPrepayment(e.target.value);
                  setErrors((x) => ({ ...x, prepay: undefined }));
                }}
                error={!!errors.prepay}
                helperText={errors.prepay}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              {prepayment.trim() && <PayMethodChips value={payMethod} onChange={setPayMethod} />}
            </>
          )}

          <DetailsToggle label={t("Ещё: количество, адрес, кто шьёт, окна, изделия")} open={moreOpen} onToggle={() => setMoreOpen((v) => !v)}>
          <Stack spacing={2}>
          <Stack direction="row" spacing={1.5}>
            <FormControl fullWidth>
              <InputLabel id="order-status-label">{t("orders.status")}</InputLabel>
              <Select
                labelId="order-status-label"
                label={t("orders.status")}
                value={orderStatus}
                onChange={(e) => setOrderStatus(String(e.target.value))}
              >
                {Object.entries(ORDER_STATUSES).map(([k, v]) => (
                  <MenuItem key={k} value={k}>
                    {v}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>

          <Stack direction="row" spacing={1.5}>
            <TextField
              label={t("Количество, шт.")}
              value={quantity}
              onChange={(e) => changeQty(e.target.value.replace(/\D/g, "").slice(0, 5))}
              slotProps={{ htmlInput: { inputMode: "numeric" } }}
              fullWidth
            />
            <TextField
              label={t("Цена за штуку, {{currency}}", { currency: curSym })}
              value={unitPrice}
              onChange={(e) => {
                unitTyped.current = true;
                applyUnit(quantity, e.target.value);
              }}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
          </Stack>
          {newPrice !== null && (
            <Chip
              clickable
              label={t("По {{unit}} за штуку, всего {{sum}}", { unit: money(oldPrice / oldQty, editing?.currency || "KZT"), sum: money(newPrice, editing?.currency || "KZT") })}
              onClick={() => applyUnit(quantity, String(oldPrice / oldQty))}
              sx={{ alignSelf: "flex-start" }}
            />
          )}
          {canScale && (
            <Box ref={scaleRef}>
              <Typography variant="subtitle2" color={askScale ? "error" : undefined} sx={{ fontWeight: 600 }}>
                {t("На сколько штук записаны ткань и часы в изделии?")}
              </Typography>
              <RadioGroup value={scaling === null ? "" : scaling ? "old" : "new"} onChange={(_e, v) => setScalePlan(v === "old")}>
                <FormControlLabel value="old" control={<Radio />} label={t("На {{old}} шт., пересчитать на {{next}}", { old: num(oldQty), next: num(newQty) })} />
                <FormControlLabel value="new" control={<Radio />} label={t("Уже на {{next}} шт., не менять", { next: num(newQty) })} />
              </RadioGroup>
            </Box>
          )}
          <TextField
            label={t("Адрес")}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }}
            fullWidth
          />
          <TextField
            label={t("Кто шьёт")}
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }}
            fullWidth
          />
          {sewists.length > 0 && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
              {sewists.map((x) => (
                <Chip key={x} size="small" clickable label={x} onClick={() => setAssignee(x)} />
              ))}
            </Stack>
          )}
          {!staff && assignee.trim() && (
            <TextField
              label={t("Сдельно за штуку, {{currency}}", { currency: curSym })}
              value={assigneeRate}
              onChange={(e) => {
                setAssigneeRate(e.target.value);
                setErrors((x) => ({ ...x, rate: undefined }));
              }}
              error={!!errors.rate}
              helperText={
                errors.rate ||
                (Number(parseDecimal(assigneeRate)) > 0
                  ? t("Всего {{sum}}, войдёт в себестоимость. Часы этой работы в таймер не пишите, иначе она посчитается дважды", {
                      sum: money(Number(parseDecimal(assigneeRate)) * newQty, editing?.currency),
                    })
                  : t("Если платите за изделие, а не за часы"))
              }
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
          )}
          <WindowFields rows={windows} onChange={setWindows} />

          <TextField
            label={t("orders.notes")}
            multiline
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            fullWidth
          />

          <Box>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                {t("orders.projects")}
              </Typography>
              {editing && !repeating && !staff && (
                <Button
                  size="small"
                  variant="text"
                  disabled={save.isPending}
                  // Форма закроется, поэтому правки сначала сохраняем
                  onClick={() => submitOrder(undefined, openCreateProject)}
                >
                  {t("+ Новое изделие")}
                </Button>
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: "block" }}>
              {t("orders.selectProjectsHint")}
            </Typography>
            {selectableProjects.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {staff ? t("Изделий пока нет, их заводит владелец мастерской") : t("orders.noProjectsAvailable")}
              </Typography>
            ) : (
              <Stack spacing={0.75}>
                {selectableProjects.map((p) => {
                  const pid = String(p.id);
                  const selected = selectedProjectIds.includes(pid);
                  const isCurrent = selected && currentProjectId === pid;
                  return (
                    <Stack
                      key={pid}
                      direction="row"
                      alignItems="center"
                      spacing={1}
                      useFlexGap
                      sx={{
                        // На телефоне цена встаёт строкой ниже, иначе от названия остаётся пара букв
                        flexWrap: { xs: "wrap", sm: "nowrap" },
                        px: 1,
                        py: 0.5,
                        borderRadius: "12px",
                        bgcolor: selected ? theme.md3.surfaceContainer : theme.md3.surfaceContainerLow,
                      }}
                    >
                      <Checkbox
                        checked={selected}
                        onChange={(e) => toggleProject(pid, e.target.checked)}
                        slotProps={{ input: { "aria-label": p.name } }}
                      />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
                          {p.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {PROJECT_STATUSES[p.status] || p.status}
                        </Typography>
                      </Box>
                      {selected && priced && (
                        <Stack direction="row" spacing={1} sx={{ order: { xs: 1, sm: 0 }, width: { xs: "calc(100% - 50px)", sm: 208 }, ml: { xs: "50px", sm: 0 }, mb: { xs: 0.5, sm: 0 }, flexShrink: 0 }}>
                          <TextField
                            size="small"
                            label={t("Штук")}
                            value={itemQty[pid] || ""}
                            onChange={(e) => setItemQty((v) => ({ ...v, [pid]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                            slotProps={{ htmlInput: { inputMode: "numeric", "aria-label": t("Штук: {{name}}", { name: p.name }) } }}
                            sx={{ width: 72, flexShrink: 0 }}
                          />
                          <TextField
                            size="small"
                            label={Number(itemQty[pid]) > 1 ? t("За все, {{currency}}", { currency: curSym }) : t("Цена, {{currency}}", { currency: curSym })}
                            value={itemPrices[pid] || ""}
                            onChange={(e) => changeItemPrice(pid, e.target.value)}
                            slotProps={{ htmlInput: { inputMode: "decimal", "aria-label": t("Цена: {{name}}", { name: p.name }) } }}
                            sx={{ flex: 1, minWidth: 0 }}
                          />
                        </Stack>
                      )}
                      {isCurrent ? (
                        <Chip size="small" label={t("orders.currentNow")} color="primary" sx={{ minWidth: 92, flexShrink: 0 }} />
                      ) : selected ? (
                        <Button size="small" variant="text" onClick={() => setCurrentProjectId(pid)} sx={{ minWidth: 92, px: 1, flexShrink: 0 }}>
                          {t("orders.makeCurrent")}
                        </Button>
                      ) : null}
                    </Stack>
                  );
                })}
              </Stack>
            )}
          </Box>

          </Stack>
          </DetailsToggle>
        </Stack>
      </ResponsiveSheet>
      )}

      {/* Компактное меню карточки заказа */}
      <Menu
        anchorEl={orderMenu?.anchor || null}
        open={Boolean(orderMenu)}
        onClose={() => setOrderMenu(null)}
      >
        {orderMenu && (
          <MenuItem
            onClick={() => {
              const target = orderMenu.order;
              setOrderMenu(null);
              openMoney(target);
            }}
          >
            <ListItemIcon>
              <PaymentsOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Деньги по заказу")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem
            onClick={() => {
              const target = orderMenu.order;
              setOrderMenu(null);
              openEdit(target);
            }}
          >
            <ListItemIcon>
              <EditOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("orders.edit")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem
            onClick={() => {
              const target = orderMenu.order;
              setOrderMenu(null);
              repeatOrder(target);
            }}
          >
            <ListItemIcon>
              <ContentCopyOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Повторить заказ")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem
            onClick={() => {
              const target = orderMenu.order;
              setOrderMenu(null);
              setClientSheetTarget({
                clientId: target.client_id || null,
                name: target.client_name,
                contact: target.contact || "",
              });
            }}
          >
            <ListItemIcon>
              <StraightenOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Мерки и история клиента")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem
            onClick={() => {
              const target = orderMenu.order;
              setOrderMenu(null);
              void shareOrCopy(
                `${t("Заказ")}: ${target.client_name}`,
                buildOrderShareText(target, target.currency || "KZT"),
                t("Сводка заказа скопирована"),
              );
            }}
          >
            <ListItemIcon>
              <ShareOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Поделиться заказом")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem onClick={() => void navigate({ to: "/documents/$id", params: { id: orderMenu.order.id } })}>
            <ListItemIcon>
              <DescriptionOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Квитанция, счёт, акт")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem
            onClick={() => {
              setVisitId(undefined);
              setVisitsOrder(orderMenu.order);
              setOrderMenu(null);
            }}
          >
            <ListItemIcon>
              <EventOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Примерки и встречи")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (orderMenu.order.deadline || orderMenu.order.visits?.length > 0) && (
          <MenuItem
            onClick={() => {
              const target = orderMenu.order;
              setOrderMenu(null);
              downloadOrderIcs(target, target.currency || "KZT");
            }}
          >
            <ListItemIcon>
              <CalendarTodayOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("В календарь (.ics)")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu && (
          <MenuItem
            onClick={() => {
              setOrderMenu(null);
              askArchive(orderMenu.order);
            }}
          >
            <ListItemIcon>
              {orderMenu.order.archived ? <RestoreFromTrashOutlinedIcon fontSize="small" /> : <ArchiveOutlinedIcon fontSize="small" />}
            </ListItemIcon>
            <ListItemText>{orderMenu.order.archived ? t("orders.restore") : t("orders.archive")}</ListItemText>
          </MenuItem>
        )}
      </Menu>

      {/* Быстрая смена статуса заказа в 1 тап */}
      {quickStatusOrder && (
        <ResponsiveSheet
          open
          onClose={() => setQuickStatusOrder(null)}
          title={`${t("Статус заказа")}: ${quickStatusOrder.client_name}`}
          maxWidth="xs"
        >
          <Stack spacing={0.5}>
            {Object.entries(ORDER_STATUSES).map(([k, v]) => {
              const selected = quickStatusOrder.status === k;
              return (
                <Button
                  key={k}
                  fullWidth
                  variant={selected ? "contained" : "text"}
                  color={k === "cancelled" ? "error" : selected ? "primary" : "inherit"}
                  onClick={() => {
                    setQuickStatusOrder(null);
                    changeStatus(quickStatusOrder, k);
                  }}
                  sx={{ justifyContent: "flex-start", minHeight: 48, borderRadius: "12px" }}
                >
                  {v}
                </Button>
              );
            })}
          </Stack>
        </ResponsiveSheet>
      )}

      {/* Карточка клиента: мерки и история заказов */}
      <ClientSheet
        open={Boolean(clientSheetTarget)}
        clientId={clientSheetTarget?.clientId}
        fallbackName={clientSheetTarget?.name}
        fallbackContact={clientSheetTarget?.contact}
        onClose={() => setClientSheetTarget(null)}
        onSelectOrder={focusOrder}
      />
    </Stack>
  );
}
