import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import CalendarTodayOutlinedIcon from "@mui/icons-material/CalendarTodayOutlined";
import ChatOutlinedIcon from "@mui/icons-material/ChatOutlined";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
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
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../lib/i18n";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { get, patch, post, type AnyRec } from "../../lib/api";
import { currencySymbol } from "../../lib/currency";
import { parseDecimal } from "../../lib/decimal";
import { ORDER_STATUSES, PROJECT_STATUSES, dateRu, money } from "../../lib/format";
import { toast, toastError, useMe, usePersistentState } from "../../lib/hooks";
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
  onAutoOpenHandled,
  focusOrderId,
  onFocusOrderHandled,
  initialFilter = "",
}: {
  autoOpenAdd?: boolean;
  preselectProjectId?: string;
  onAutoOpenHandled?: () => void;
  focusOrderId?: string;
  onFocusOrderHandled?: () => void;
  initialFilter?: "" | "overdue" | "unplanned" | "unlinked";
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isSmUp = useMediaQuery(theme.breakpoints.up("sm"));
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useMe();
  const curSym = currencySymbol();

  const [status, setStatus] = usePersistentState("swatch.orders.status", "");
  const [specialFilter, setSpecialFilter] = useState<"" | "overdue" | "unplanned" | "unlinked">(initialFilter);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
  const [sort, setSort] = usePersistentState<"created_desc" | "deadline">("swatch.orders.sort", "deadline");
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
  const [confirmPayOrder, setConfirmPayOrder] = useState<AnyRec | null>(null);
  const [partialOrderId, setPartialOrderId] = useState<string | null>(null);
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
  const [errors, setErrors] = useState<{ client?: string; price?: string; prepay?: string }>({});

  const archivedView = status === "archived";
  const listParams = new URLSearchParams({ page_size: "100", sort });
  if (archivedView) listParams.set("archived", "true");
  else if (status) listParams.set("status", status);
  if (specialFilter) listParams.set("filter", specialFilter);
  if (q.trim()) listParams.set("q", q.trim());

  const query = useQuery({
    queryKey: ["orders", status, specialFilter, q, sort],
    queryFn: () => get<AnyRec>(`/api/v1/orders?${listParams}`),
  });
  const items: AnyRec[] = query.data?.items || [];

  const allOrdersQuery = useQuery({
    queryKey: ["orders-all-links"],
    queryFn: () => get<AnyRec>("/api/v1/orders?page_size=200"),
    enabled: sheetOpen || !!createProjOrder,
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
  const projects: AnyRec[] = projectsQuery.data?.items || [];
  const projectTypes: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types
    : ["Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Аксессуары", "Прочее"];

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

  const toggleProject = (pid: string, checked: boolean) => {
    const next = checked ? [...selectedProjectIds, pid] : selectedProjectIds.filter((x) => x !== pid);
    setSelectedProjectIds(next);
    if (!checked && currentProjectId === pid) setCurrentProjectId(next[0] || "");
    if (checked && !currentProjectId) setCurrentProjectId(pid);
  };

  const resetForm = () => {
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
    setErrors({});
  };

  const openCreate = () => {
    setEditing(null);
    resetForm();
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
        setSelectedProjectIds([preselectProjectId]);
        setCurrentProjectId(preselectProjectId);
      }
      onAutoOpenHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenAdd, preselectProjectId]);

  useEffect(() => {
    if (!focusOrderId) return;
    setStatus("");
    setSpecialFilter("");
    setQ("");
    setHighlightedOrderId(focusOrderId);
    onFocusOrderHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusOrderId]);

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
    setErrors({});
    setSheetOpen(true);
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["orders"] });
    qc.invalidateQueries({ queryKey: ["orders-all-links"] });
    qc.invalidateQueries({ queryKey: ["analytics"] });
  };

  const save = useMutation({
    mutationFn: (payload: AnyRec) =>
      editing ? patch<AnyRec>(`/api/v1/orders/${editing.id}`, payload) : post<AnyRec>("/api/v1/orders", payload),
    onSuccess: () => {
      invalidate();
      setSheetOpen(false);
      toast(t("orders.saved"));
    },
  });

  const markPaid = useMutation({
    mutationFn: (o: AnyRec) =>
      mutateOfflineSafe(
        "PATCH",
        `/api/v1/orders/${o.id}`,
        { prepayment: o.total_price },
        t("queue.orderPayment", { name: o.client_name }),
      ),
    onSuccess: (res) => {
      invalidate();
      toast(res.queued ? t("queue.savedOffline") : t("orders.paidToast"), res.queued ? "info" : "success");
    },
    onError: (e) => toastError(e, t("common.error")),
  });

  const payPartial = useMutation({
    mutationFn: ({ order, amount }: { order: AnyRec; amount: number }) =>
      mutateOfflineSafe(
        "PATCH",
        `/api/v1/orders/${order.id}`,
        { prepayment: Number(order.prepayment || 0) + amount },
        t("queue.orderPayment", { name: order.client_name }),
      ),
    onSuccess: (res) => {
      invalidate();
      setPartialOrderId(null);
      setPartialAmount("");
      setPartialError("");
      toast(res.queued ? t("queue.savedOffline") : t("orders.paidToast"), res.queued ? "info" : "success");
    },
    onError: (e) => toastError(e, t("common.error")),
  });

  const submitOrder = () => {
    const total = price.trim() ? parseDecimal(price) : null;
    const prepay = prepayment.trim() ? parseDecimal(prepayment) : null;
    const next: typeof errors = {};
    if (!client.trim()) next.client = t("orders.clientRequired");
    if (price.trim() && (total === null || total < 0)) next.price = t("orders.badMoney");
    if (prepayment.trim() && (prepay === null || prepay < 0)) next.prepay = t("orders.badMoney");
    else if (total !== null && prepay !== null && prepay > total) next.prepay = t("orders.prepayTooBig");
    setErrors(next);
    if (Object.keys(next).length) return;
    save.mutate({
      client_id: clientId || null,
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
    const diff = d.getTime() - Date.now();
    return diff >= 0 && diff <= 3 * 24 * 60 * 60 * 1000;
  };

  const openCreateProject = (o: AnyRec) => {
    const orderProjs: AnyRec[] = o.projects?.length ? o.projects : [];
    const base = (o.description || "").trim().split("\n")[0].slice(0, 60) || o.client_name;
    setCreateProjOrder(o);
    setProjSheetMode("new");
    setPickedProjId("");
    setNewProjName(orderProjs.length ? `${base} ${orderProjs.length + 1}` : base);
    setNewProjType(projectTypes[0] || "Прочее");
    setNewProjSize("");
    setNewProjError("");
  };

  return (
    <Stack spacing={{ xs: 1.25, sm: 2 }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <TextField
          placeholder={isSmUp ? t("orders.search") : t("Поиск…")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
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
            },
          }}
        />
        <FormControl size="small" sx={{ minWidth: 176, flexShrink: 0 }}>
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
        </FormControl>
      </Stack>

      <Box
        sx={{
          display: "flex",
          gap: { xs: 0.5, sm: 0.75 },
          flexWrap: "wrap",
          pb: 0.25,
          "& .MuiChip-root": {
            height: { xs: 30, sm: 32 },
            fontSize: { xs: "0.75rem", sm: "0.8125rem" },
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
          sx={{ flexShrink: 0 }}
        />
        <Chip
          label={t("Просроченные")}
          clickable
          color={specialFilter === "overdue" ? "error" : "default"}
          variant={specialFilter === "overdue" ? "filled" : "outlined"}
          onClick={() => {
            setStatus("");
            setSpecialFilter(specialFilter === "overdue" ? "" : "overdue");
          }}
          sx={{ flexShrink: 0 }}
        />
        <Chip
          label={t("Без изделия")}
          clickable
          color={specialFilter === "unplanned" ? "primary" : "default"}
          variant={specialFilter === "unplanned" ? "filled" : "outlined"}
          onClick={() => {
            setStatus("");
            setSpecialFilter(specialFilter === "unplanned" ? "" : "unplanned");
          }}
          sx={{ flexShrink: 0 }}
        />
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
              icon={<ArchiveOutlinedIcon sx={{ fontSize: 16 }} />}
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
            sx={{ flexShrink: 0, "& .MuiChip-deleteIcon": { ml: -0.5, mr: 0.5, fontSize: 16 } }}
          />
        )}
      </Box>

      {query.isPending ? (
        <Stack spacing={1.5}>
          {[0, 1].map((i) => (
            <Skeleton key={i} variant="rectangular" height={160} sx={{ borderRadius: 4 }} />
          ))}
        </Stack>
      ) : query.isError ? (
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
          text={status || specialFilter || q ? t("Измените поиск или фильтры.") : t("orders.emptyText")}
          action={
            status || specialFilter || q ? (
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
        <Stack spacing={{ xs: 0.9, sm: 1 }}>
          {items.map((o) => {
            const orderProjects: AnyRec[] = o.projects?.length ? o.projects : [];
            const activeOrder = !o.archived && ACTIVE_STATUSES.includes(o.status);
            const hasBalance = activeOrder && o.total_price != null && Number(o.balance_due) > 0;
            const ordCur = o.currency || "KZT";
            const cLink = contactHref(String(o.contact || ""));
            const waUrl = buildWhatsAppUrl(String(o.contact || ""), buildOrderClientMessage(o, ordCur));
            const tgUrl = buildTelegramUrl(String(o.contact || ""));
            const hasCostBasis = o.profit_basis === "snapshot" || Number(o.planned_cost || 0) > 0;

            return (
              <Card
                key={o.id}
                id={`order-card-${o.id}`}
                sx={
                  highlightedOrderId === o.id
                    ? { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 }
                    : undefined
                }
              >
                <CardContent sx={{ p: { xs: 1.25, sm: 1.35 }, "&:last-child": { pb: { xs: 1.25, sm: 1.35 } } }}>
                  {/* Шапка карточки */}
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack
                        direction="row"
                        alignItems="center"
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ columnGap: 1, rowGap: 0.15, minWidth: 0 }}
                      >
                        <Box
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
                          <Typography className="client-name-text" variant="h3" noWrap sx={{ fontSize: { xs: "1rem", sm: "1.0625rem" } }}>
                            {o.client_name}
                          </Typography>
                          {o.client_has_measurements && (
                            <StraightenOutlinedIcon
                              aria-label={t("Есть мерки")}
                              sx={{ fontSize: 15, color: theme.palette.primary.main, flexShrink: 0 }}
                            />
                          )}
                        </Box>
                        {o.contact && (
                          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                            {cLink ? (
                              <Link
                                href={cLink.href}
                                target={cLink.external ? "_blank" : undefined}
                                rel={cLink.external ? "noreferrer" : undefined}
                                variant="body2"
                                noWrap
                                sx={{ fontSize: "0.78rem" }}
                              >
                                {o.contact}
                              </Link>
                            ) : (
                              <Typography variant="body2" color="text.secondary" noWrap sx={{ fontSize: "0.78rem" }}>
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
                                sx={{ p: 0.25, color: theme.md3.success }}
                              >
                                <ChatOutlinedIcon sx={{ fontSize: 16 }} />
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
                                sx={{ p: 0.25, color: theme.palette.primary.main }}
                              >
                                <SendOutlinedIcon sx={{ fontSize: 15 }} />
                              </IconButton>
                            )}
                          </Stack>
                        )}
                      </Stack>
                      {o.description && (
                        <Typography variant="body2" color="text.secondary" noWrap={!isSmUp} sx={{ mt: 0.2 }}>
                          {o.description}
                        </Typography>
                      )}
                    </Box>
                    <IconButton
                      aria-label={t("Действия")}
                      onClick={(e) => setOrderMenu({ anchor: e.currentTarget, order: o })}
                      size="small"
                    >
                      <MoreVertIcon fontSize="small" />
                    </IconButton>
                  </Stack>

                  {/* Статус и срок: рабочий статус всегда отдельно от метки срока */}
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: { xs: 1.25, sm: 1 } }}>
                    <Chip
                      size="small"
                      clickable={!o.archived}
                      onClick={!o.archived ? () => setQuickStatusOrder(o) : undefined}
                      label={ORDER_STATUSES[o.status] || o.status}
                      deleteIcon={!o.archived ? <ExpandMoreIcon sx={{ fontSize: 14 }} /> : undefined}
                      onDelete={!o.archived ? () => setQuickStatusOrder(o) : undefined}
                      sx={{
                        height: 30,
                        bgcolor: theme.md3.surfaceContainer,
                        "& .MuiChip-deleteIcon": { ml: -0.5, mr: 0.25 },
                      }}
                    />
                    {isOverdue(o) ? (
                      <Chip
                        size="small"
                        icon={<CalendarTodayOutlinedIcon sx={{ fontSize: "12px !important", color: `${theme.md3.onErrorContainer} !important` }} />}
                        label={`${t("orders.overdue")}${o.deadline ? ` - ${dateRu(o.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}` : ""}`}
                        sx={{
                          height: 30,
                          bgcolor: theme.md3.errorContainer,
                          color: theme.md3.onErrorContainer,
                          fontWeight: 600,
                        }}
                      />
                    ) : isDueSoon(o) ? (
                      <Chip
                        size="small"
                        icon={<CalendarTodayOutlinedIcon sx={{ fontSize: "12px !important", color: `${theme.md3.onWarningContainer} !important` }} />}
                        label={`${t("orders.dueSoon")}${o.deadline ? ` - ${dateRu(o.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}` : ""}`}
                        sx={{
                          height: 30,
                          bgcolor: theme.md3.warningContainer,
                          color: theme.md3.onWarningContainer,
                          fontWeight: 600,
                        }}
                      />
                    ) : o.deadline ? (
                      <Typography
                        variant="caption"
                        sx={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 0.4,
                          whiteSpace: "nowrap",
                          color: "text.secondary",
                        }}
                      >
                        <CalendarTodayOutlinedIcon sx={{ fontSize: 12 }} />
                        {dateRu(o.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}
                      </Typography>
                    ) : null}
                  </Stack>

                  {/* Компактная финансовая полоса; на десктопе кнопки оплаты рядом справа в одной строке */}
                  {o.total_price != null && (
                    <Box
                      sx={{
                        mt: { xs: 1.25, sm: 1 },
                        py: { xs: 0.75, sm: 0.65 },
                        px: { xs: 1, sm: 1.25 },
                        borderRadius: "12px",
                        bgcolor: theme.md3.surfaceContainerLow,
                      }}
                    >
                      {isDesktop ? (
                        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
                          <Grid container spacing={1.5} sx={{ flex: 1, maxWidth: 760 }}>
                            <Grid size={{ md: 2.5 }}>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t("Цена")}
                              </Typography>
                              <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                                {money(o.total_price, ordCur)}
                              </Typography>
                            </Grid>
                            <Grid size={{ md: 2.5 }}>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t("orders.prepaymentLabel")}
                              </Typography>
                              <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                                {money(o.prepayment || 0, ordCur)}
                              </Typography>
                            </Grid>
                            <Grid size={{ md: 2.5 }}>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t("Долг")}
                              </Typography>
                              <Typography
                                variant="body2"
                                className="tabular-nums"
                                sx={{
                                  fontWeight: 700,
                                  whiteSpace: "nowrap",
                                  color: Number(o.balance_due) > 0 ? "text.primary" : theme.md3.success,
                                }}
                              >
                                {money(o.balance_due, ordCur)}
                              </Typography>
                            </Grid>
                            <Grid size={{ md: 4.5 }}>
                              <Typography variant="caption" color="text.secondary" component="div" sx={{ whiteSpace: "nowrap" }}>
                                {o.profit_basis === "snapshot"
                                  ? t("orders.profitSnapshot")
                                  : o.planned_labor_is_actual_only
                                    ? t("orders.profitPlannedNoHours")
                                    : t("orders.profitPlanned")}
                              </Typography>
                              {hasCostBasis && o.profit != null ? (
                                <Typography
                                  variant="body2"
                                  className="tabular-nums"
                                  sx={{
                                    fontWeight: 700,
                                    whiteSpace: "nowrap",
                                    color:
                                      o.profit < 0
                                        ? "error.main"
                                        : o.profit_basis === "planned" && o.planned_labor_is_actual_only
                                          ? "text.primary"
                                          : theme.md3.success,
                                  }}
                                >
                                  {money(o.profit, ordCur)}
                                </Typography>
                              ) : (
                                <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                                  {orderProjects.length === 0
                                    ? activeOrder
                                      ? t("Нет изделия")
                                      : t("Нет")
                                    : t("нет цен материалов")}
                                </Typography>
                              )}
                            </Grid>
                          </Grid>
                          {hasBalance && (
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
                              <Button
                                variant="outlined"
                                size="small"
                                onClick={() => {
                                  setPartialOrderId(partialOrderId === o.id ? null : o.id);
                                  setPartialAmount("");
                                  setPartialError("");
                                }}
                                sx={{
                                  height: 38,
                                  whiteSpace: "nowrap",
                                  px: 1.75,
                                  bgcolor: theme.palette.background.paper,
                                  boxShadow: "0 1px 2px rgba(35, 28, 29, 0.08)",
                                  "&:hover": { bgcolor: theme.md3.surfaceContainer },
                                }}
                              >
                                {t("Внести часть")}
                              </Button>
                              <Button
                                variant="outlined"
                                size="small"
                                disabled={markPaid.isPending}
                                onClick={() => setConfirmPayOrder(o)}
                                sx={{
                                  height: 38,
                                  whiteSpace: "nowrap",
                                  px: 1.75,
                                  bgcolor: theme.palette.background.paper,
                                  boxShadow: "0 1px 2px rgba(35, 28, 29, 0.08)",
                                  "&:hover": { bgcolor: theme.md3.surfaceContainer },
                                }}
                              >
                                {t("Закрыть долг")}
                              </Button>
                            </Stack>
                          )}
                        </Stack>
                      ) : (
                        <>
                          <Grid container spacing={1}>
                            <Grid size={{ xs: 4 }}>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t("Цена")}
                              </Typography>
                              <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                                {money(o.total_price, ordCur)}
                              </Typography>
                            </Grid>
                            <Grid size={{ xs: 4 }}>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t("orders.prepaymentLabel")}
                              </Typography>
                              <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                                {money(o.prepayment || 0, ordCur)}
                              </Typography>
                            </Grid>
                            <Grid size={{ xs: 4 }}>
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t("Долг")}
                              </Typography>
                              <Typography
                                variant="body2"
                                className="tabular-nums"
                                sx={{
                                  fontWeight: 700,
                                  whiteSpace: "nowrap",
                                  color: Number(o.balance_due) > 0 ? "text.primary" : theme.md3.success,
                                }}
                              >
                                {money(o.balance_due, ordCur)}
                              </Typography>
                            </Grid>
                          </Grid>
                          {!(activeOrder && orderProjects.length === 0) && (
                            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 0.45, pt: 0.45, borderTop: `1px solid ${theme.md3.outlineVariant}` }}>
                              <Typography variant="caption" color="text.secondary">
                                {o.profit_basis === "snapshot"
                                  ? t("orders.profitSnapshot")
                                  : o.planned_labor_is_actual_only
                                    ? t("orders.profitPlannedNoHours")
                                    : t("orders.profitPlanned")}
                              </Typography>
                              {hasCostBasis && o.profit != null ? (
                                <Typography
                                  variant="body2"
                                  className="tabular-nums"
                                  sx={{
                                    fontWeight: 700,
                                    whiteSpace: "nowrap",
                                    color:
                                      o.profit < 0
                                        ? "error.main"
                                        : o.profit_basis === "planned" && o.planned_labor_is_actual_only
                                          ? "text.primary"
                                          : theme.md3.success,
                                  }}
                                >
                                  {money(o.profit, ordCur)}
                                </Typography>
                              ) : (
                                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                                  {orderProjects.length === 0
                                    ? "-"
                                    : t("нет цен материалов")}
                                </Typography>
                              )}
                            </Stack>
                          )}
                        </>
                      )}
                    </Box>
                  )}

                  {/* На телефоне кнопки оплаты 38px по правому краю; поле доплаты на всех экранах */}
                  {hasBalance && (!isDesktop || partialOrderId === o.id) && (
                    <Box sx={{ mt: { xs: 1.25, sm: 0.75 } }}>
                      {!isDesktop && (
                        <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                          <Button
                            variant="outlined"
                            size="small"
                            onClick={() => {
                              setPartialOrderId(partialOrderId === o.id ? null : o.id);
                              setPartialAmount("");
                              setPartialError("");
                            }}
                            sx={{ height: 38, minHeight: 38, whiteSpace: "nowrap", px: 1.5, fontSize: "0.8125rem", minWidth: 0 }}
                          >
                            {t("Внести часть")}
                          </Button>
                          <Button
                            variant="outlined"
                            size="small"
                            disabled={markPaid.isPending}
                            onClick={() => setConfirmPayOrder(o)}
                            sx={{ height: 38, minHeight: 38, whiteSpace: "nowrap", px: 1.5, fontSize: "0.8125rem", minWidth: 0 }}
                          >
                            {t("Закрыть долг")}
                          </Button>
                        </Stack>
                      )}
                      {partialOrderId === o.id && (
                        <Stack direction="row" spacing={1} sx={{ mt: isDesktop ? 0.5 : 1 }} alignItems="flex-start" justifyContent="flex-end">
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
                            sx={{ flex: 1, maxWidth: 220 }}
                          />
                          <Button
                            variant="contained"
                            size="small"
                            disabled={payPartial.isPending}
                            sx={{ height: 40, whiteSpace: "nowrap" }}
                            onClick={() => {
                              const amt = parseDecimal(partialAmount);
                              if (amt === null || amt <= 0) {
                                setPartialError(t("orders.badMoney"));
                                return;
                              }
                              if (amt > Number(o.balance_due)) {
                                setPartialError(t("orders.partialTooBig"));
                                return;
                              }
                              payPartial.mutate({ order: o, amount: amt });
                            }}
                          >
                            {t("orders.recordPay")}
                          </Button>
                        </Stack>
                      )}
                    </Box>
                  )}

                  {/* Слот для привязки изделия в том же компактном стиле, что и полоса изделия */}
                  {activeOrder && orderProjects.length === 0 && (
                    <Stack
                      direction="row"
                      alignItems="center"
                      spacing={1}
                      sx={{
                        mt: { xs: 1.25, sm: 1 },
                        px: 1.25,
                        py: 0.4,
                        borderRadius: "12px",
                        bgcolor: theme.md3.surfaceContainer,
                        color: theme.md3.onSurface,
                        border: `1px solid ${theme.md3.outlineVariant}`,
                      }}
                    >
                      <ContentCutOutlinedIcon sx={{ fontSize: 18, flexShrink: 0 }} />
                      <Typography variant="body2" sx={{ fontWeight: 500, flex: 1, minWidth: 0 }} noWrap>
                        {t("Изделие не привязано")}
                      </Typography>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => openCreateProject(o)}
                        sx={{
                          height: 32,
                          minHeight: 32,
                          flexShrink: 0,
                          whiteSpace: "nowrap",
                          px: 1.25,
                          fontSize: "0.78rem",
                          bgcolor: theme.palette.background.paper,
                          color: theme.md3.onSurface,
                          boxShadow: "0 1px 2px rgba(35, 28, 29, 0.08)",
                          "&:hover": {
                            bgcolor: theme.md3.surfaceContainer,
                          },
                        }}
                      >
                        {t("+ Изделие")}
                      </Button>
                    </Stack>
                  )}

                  {/* Связанные изделия — «Сейчас в работе» только для активных, не завершённых изделий */}
                  {orderProjects.length > 0 && (
                    <Stack spacing={0.5} sx={{ mt: 0.85 }}>
                      {orderProjects.map((p: AnyRec) => {
                        const isLiveCurrent =
                          activeOrder && p.is_current && !["completed", "cancelled", "archived"].includes(p.status);
                        return (
                          <Stack
                            key={p.project_id}
                            direction="row"
                            alignItems="center"
                            spacing={1}
                            sx={{
                              px: 1.25,
                              py: 0.5,
                              borderRadius: "12px",
                              bgcolor: isLiveCurrent ? theme.md3.primaryContainer : theme.md3.surfaceContainerLow,
                              color: isLiveCurrent ? theme.md3.onPrimaryContainer : "inherit",
                            }}
                          >
                            <Box
                              component="button"
                              type="button"
                              onClick={() => void navigate({ to: "/projects/$id", params: { id: p.project_id } })}
                              sx={{
                                flex: 1,
                                minWidth: 0,
                                border: 0,
                                bgcolor: "transparent",
                                color: "inherit",
                                display: "flex",
                                alignItems: "center",
                                gap: 1,
                                textAlign: "left",
                                cursor: "pointer",
                                p: 0.25,
                              }}
                            >
                              <ContentCutOutlinedIcon sx={{ fontSize: 18, flexShrink: 0 }} />
                              <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
                                {isLiveCurrent
                                  ? p.name
                                  : `${p.name}, ${(PROJECT_STATUSES[p.status] || p.status).toLocaleLowerCase()}`}
                              </Typography>
                            </Box>
                            {isLiveCurrent ? (
                              <Chip
                                size="small"
                                label={t("orders.currentNow")}
                                sx={{ bgcolor: theme.palette.background.paper, fontWeight: 600 }}
                              />
                            ) : activeOrder && !["completed", "cancelled", "archived"].includes(p.status) ? (
                              <Button
                                size="small"
                                variant="outlined"
                                startIcon={<PlayArrowIcon fontSize="small" />}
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
                </CardContent>
              </Card>
            );
          })}
        </Stack>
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
                  sx={{ justifyContent: "flex-start", minHeight: 48, borderRadius: 3 }}
                >
                  {opt.label}
                </Button>
              );
            })}
          </Stack>
        </ResponsiveSheet>
      )}

      {/* Подтверждение полной оплаты заказа */}
      <ConfirmDialog
        open={!!confirmPayOrder}
        title={t("Отметить оплату")}
        text={
          confirmPayOrder
            ? t("Отметить полную оплату {{sum}}?", {
                sum: money(confirmPayOrder.balance_due, confirmPayOrder.currency || "KZT"),
              })
            : ""
        }
        confirmLabel={t("Отметить оплату")}
        onCancel={() => setConfirmPayOrder(null)}
        onConfirm={() => {
          if (confirmPayOrder) markPaid.mutate(confirmPayOrder);
          setConfirmPayOrder(null);
        }}
      />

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
                await patch(`/api/v1/orders/${o.id}`, {
                  project_ids: [...existingIds, p.id],
                  current_project_id: p.id,
                });
                invalidate();
                qc.invalidateQueries({ queryKey: ["projects"] });
                qc.invalidateQueries({ queryKey: ["orders-projects"] });
                setCreateProjOrder(null);
                toast(t("orders.projectLinked"));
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
                        {p.project_type ? ` · ${p.project_type}` : ""}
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
                    onChange={(e) => setNewProjType(String(e.target.value))}
                  >
                    {projectTypes.map((pt) => (
                      <MenuItem key={pt} value={pt}>
                        {pt}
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
        onClose={() => setSheetOpen(false)}
        title={editing ? t("orders.editOrder") : t("orders.newOrder")}
        footer={
          <Stack spacing={1}>
            {editing && (
              <Button
                variant="outlined"
                color={editing.archived ? "primary" : "inherit"}
                startIcon={editing.archived ? <RestoreFromTrashOutlinedIcon /> : <ArchiveOutlinedIcon />}
                fullWidth
                onClick={async () => {
                  await patch(`/api/v1/orders/${editing.id}`, { archived: !editing.archived });
                  invalidate();
                  setSheetOpen(false);
                  toast(editing.archived ? t("orders.restored") : t("orders.archived"));
                }}
              >
                {editing.archived ? t("orders.restore") : t("orders.archive")}
              </Button>
            )}
            <Button variant="contained" fullWidth disabled={save.isPending} onClick={submitOrder}>
              {editing ? t("orders.save") : t("orders.create")}
            </Button>
          </Stack>
        }
      >
        <Stack spacing={2}>
          <Box>
            <TextField
              label={t("orders.client")}
              value={client}
              onChange={(e) => {
                setClient(e.target.value);
                setClientId(null);
                setErrors((x) => ({ ...x, client: undefined }));
              }}
              error={!!errors.client}
              helperText={errors.client}
              fullWidth
            />
            {!editing && clientSuggestions.length > 0 && (
              <Box className="no-scrollbar" sx={{ display: "flex", gap: 0.5, overflowX: "auto", mt: 0.75, pb: 0.25 }}>
                {clientSuggestions.map((cl) => (
                  <Chip
                    key={cl.id}
                    size="small"
                    clickable
                    label={cl.name}
                    onClick={() => {
                      setClientId(cl.id);
                      setClient(cl.name);
                      if (cl.contact && !contact.trim()) setContact(cl.contact);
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
            <TextField
              label={t("orders.deadline")}
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              fullWidth
            />
          </Stack>

          <Stack direction="row" spacing={1.5}>
            <TextField
              label={t("Цена заказа, {{currency}}", { currency: curSym })}
              value={price}
              onChange={(e) => {
                setPrice(e.target.value);
                setErrors((x) => ({ ...x, price: undefined }));
              }}
              error={!!errors.price}
              helperText={errors.price}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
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
          </Stack>

          <Box>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                {t("orders.projects")}
              </Typography>
              {editing && (
                <Button
                  size="small"
                  variant="text"
                  onClick={() => {
                    const target = editing;
                    setSheetOpen(false);
                    openCreateProject(target);
                  }}
                >
                  {t("+ Новое изделие")}
                </Button>
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: "block" }}>
              {t("orders.selectProjectsHint")}
            </Typography>
            {projects.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("orders.noProjectsAvailable")}
              </Typography>
            ) : (
              <Stack spacing={0.75}>
                {projects.map((p) => {
                  const pid = String(p.id);
                  const selected = selectedProjectIds.includes(pid);
                  const disabledElsewhere = linkedElsewhere.has(pid) && !selected;
                  const isCurrent = selected && currentProjectId === pid;
                  return (
                    <Stack
                      key={pid}
                      direction="row"
                      alignItems="center"
                      spacing={1}
                      sx={{
                        px: 1,
                        py: 0.5,
                        borderRadius: "12px",
                        bgcolor: selected ? theme.md3.surfaceContainer : theme.md3.surfaceContainerLow,
                        opacity: disabledElsewhere ? 0.5 : 1,
                      }}
                    >
                      <Checkbox
                        checked={selected}
                        disabled={disabledElsewhere}
                        onChange={(e) => toggleProject(pid, e.target.checked)}
                        slotProps={{ input: { "aria-label": p.name } }}
                      />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
                          {p.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {PROJECT_STATUSES[p.status] || p.status}
                          {disabledElsewhere ? ` - ${t("orders.inAnotherOrder")}` : ""}
                        </Typography>
                      </Box>
                      {isCurrent ? (
                        <Chip size="small" label={t("orders.currentNow")} color="primary" />
                      ) : selected ? (
                        <Button size="small" variant="text" onClick={() => setCurrentProjectId(pid)}>
                          {t("orders.makeCurrent")}
                        </Button>
                      ) : null}
                    </Stack>
                  );
                })}
              </Stack>
            )}
          </Box>

          <TextField
            label={t("orders.notes")}
            multiline
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            fullWidth
          />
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
            <ListItemText>{t("Поделиться расчётом")}</ListItemText>
          </MenuItem>
        )}
        {orderMenu?.order.deadline && (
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
            onClick={async () => {
              const target = orderMenu.order;
              setOrderMenu(null);
              await patch(`/api/v1/orders/${target.id}`, { archived: !target.archived });
              invalidate();
              toast(target.archived ? t("orders.restored") : t("orders.archived"));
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
                  onClick={async () => {
                    const target = quickStatusOrder;
                    setQuickStatusOrder(null);
                    if (target.status === k) return;
                    try {
                      const res = await mutateOfflineSafe(
                        "PATCH",
                        `/api/v1/orders/${target.id}`,
                        { status: k },
                        `${t("Статус заказа")}: ${target.client_name}`,
                      );
                      invalidate();
                      toast(
                        res.queued ? t("queue.savedOffline") : `${t("Статус обновлён")}: ${v}`,
                        res.queued ? "info" : "success",
                      );
                    } catch (e) {
                      toastError(e, t("common.error"));
                    }
                  }}
                  sx={{ justifyContent: "flex-start", minHeight: 48, borderRadius: 3 }}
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
        onSelectOrder={(oid) => {
          setStatus("");
          setSpecialFilter("");
          setQ("");
          setHighlightedOrderId(oid);
        }}
      />
    </Stack>
  );
}
