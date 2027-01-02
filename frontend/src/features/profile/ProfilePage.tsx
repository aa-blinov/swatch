import Divider from "@mui/material/Divider";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import Dialog from "@mui/material/Dialog";
import PaletteOutlinedIcon from "@mui/icons-material/PaletteOutlined";
import AddIcon from "@mui/icons-material/Add";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import FileUploadOutlinedIcon from "@mui/icons-material/FileUploadOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import LogoutOutlinedIcon from "@mui/icons-material/LogoutOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import SearchIcon from "@mui/icons-material/Search";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import Accordion from "@mui/material/Accordion";
import AccordionDetails from "@mui/material/AccordionDetails";
import AccordionSummary from "@mui/material/AccordionSummary";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import Switch from "@mui/material/Switch";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import InputLabel from "@mui/material/InputLabel";
import LinearProgress from "@mui/material/LinearProgress";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { EmptyState } from "../../components/EmptyState";
import { usePayMethods } from "../projects/PayMethodChips";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { SwipeToDeleteCard } from "../../components/SwipeToDeleteCard";
import { TrashSheet } from "../../components/TrashSheet";
import { api, del, downloadWithAuth, get, importBackup, patch, post, type AnyRec, type ImportTodo } from "../../lib/api";
import { attachFiles } from "../../lib/attach";
import { currencySymbol, setCurrency } from "../../lib/currency";
import { formatEditableDecimal, parseDecimal } from "../../lib/decimal";
import { MATERIAL_TYPES, UNITS, dateRu, durationRu, money, num, pluralRu, unitFor } from "../../lib/format";
import { badNumber, toast, toastError, useCategories, useIsStaff, useMe, usePersistentState, useStages, useStorageLocations } from "../../lib/hooks";
import { mutateOfflineSafe } from "../../lib/offline";
import { DetailsToggle } from "../../components/DetailsToggle";
import { clearDrafts } from "../../lib/draftStore";
import { clearKeys } from "../../lib/idempotency";
import { clearMediaCaches } from "../../lib/imagePreload";
import { useUndoDelete } from "../../lib/useUndoDelete";
import i18n, { useTranslation, changeLanguage } from "../../lib/i18n";
import { ListMotion } from "../../lib/motion";
import { queryClient } from "../../lib/query-client";
import { setKeepAwake, useKeepAwake, useWakeLock, wakeLockSupported } from "../../lib/wakeLock";
import { apiUrl, openExternal } from "../../platform";
import { SEED_PRESETS } from "../../theme/md3";
import { useAppTheme, type ThemeMode } from "../../theme/ThemeProvider";
import { PinterestIntegrationPanel } from "../collections/PinterestIntegrationPanel";
import { McpIntegrationPanel } from "./McpIntegrationPanel";
import { PieceworkCard } from "./PieceworkCard";
import { StaffPanel } from "./StaffPanel";
import { PatternDetailSheet } from "../patterns/PatternDetailSheet";
import { PatternFormSheet } from "../patterns/PatternFormSheet";
import { buildShoppingShareText, relativeDaysLabel, shareOrCopy, shareOrDownloadBackup } from "../../lib/share";

const TABS = [
  ["stats", "Итоги"],
  ["shopping", "Покупки"],
  ["patterns", "Выкройки"],
  ["history", "История"],
  ["settings", "Настройки"],
] as const;

const PERIODS = [
  ["day", "Сегодня"],
  ["week", "Неделя"],
  ["month", "Месяц"],
  ["quarter", "Квартал"],
  ["year", "Год"],
  ["all", "Всё"],
  ["custom", "Даты"],
] as const;

function KpiItem({
  label,
  value,
  sub,
  alertSub,
  errorSub,
  onAlertClick,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  alertSub?: ReactNode;
  errorSub?: boolean;
  onAlertClick?: () => void;
}) {
  return (
    <Box>
      <Typography variant="h3" className="tabular-nums" sx={{ fontWeight: 600, lineHeight: 1.2 }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
        {label}
      </Typography>
      {sub && (
        <Typography variant="caption" sx={{ display: "block", color: errorSub ? "error.main" : "text.secondary", fontWeight: errorSub ? 600 : 400 }}>
          {sub}
        </Typography>
      )}
      {alertSub && (
        onAlertClick ? (
          <Typography
            component="button"
            type="button"
            variant="caption"
            onClick={onAlertClick}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.25,
              border: 0,
              bgcolor: "transparent",
              p: 0,
              mt: 0.25,
              fontFamily: "inherit",
              color: "error.main",
              fontWeight: 600,
              cursor: "pointer",
              "&:hover": { textDecoration: "underline" },
            }}
          >
            {alertSub} ›
          </Typography>
        ) : (
          <Typography variant="caption" sx={{ display: "block", color: "error.main", fontWeight: 600 }}>
            {alertSub}
          </Typography>
        )
      )}
    </Box>
  );
}

function PurchasesBarChart({
  data,
  currency,
}: {
  data: { month: string; value: number }[];
  currency: string;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const maxVal = Math.max(1, ...data.map((d) => d.value));
  const niceMax = Math.ceil(maxVal / 1000) * 1000 || maxVal;
  const ticks = [niceMax, niceMax / 2, 0];
  const fmtTick = (v: number) =>
    Math.abs(v) >= 1000 ? `${num(Math.round((v / 1000) * 10) / 10)} ${t("тыс.")}` : String(Math.round(v));

  return (
    <Box sx={{ display: "flex", gap: 1.25, height: 220, pt: 1, pb: 0.5 }}>
      <Box
        sx={{
          width: 56,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          pb: 3,
          textAlign: "right",
        }}
      >
        {ticks.map((tick) => (
          <Typography key={tick} variant="caption" color="text.secondary" className="tabular-nums" sx={{ lineHeight: 1 }}>
            {fmtTick(tick)}
          </Typography>
        ))}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <Box sx={{ position: "relative", flex: 1, display: "flex", alignItems: "flex-end", justifyContent: "space-around", gap: 1.5, px: 1 }}>
          {[0, 50, 100].map((pct) => (
            <Box
              key={pct}
              sx={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: `${pct}%`,
                borderTop: pct === 0 ? `1px solid ${theme.md3.outlineVariant}` : `1px dashed ${theme.md3.outlineVariant}`,
                pointerEvents: "none",
              }}
            />
          ))}
          {data.map((d) => {
            const hPct = Math.max(d.value > 0 ? 4 : 0, Math.min(100, (d.value / niceMax) * 100));
            return (
              <Tooltip key={d.month} title={`${d.month}: ${money(d.value, currency)}`} arrow placement="top">
                <Box
                  sx={{
                    position: "relative",
                    zIndex: 1,
                    flex: 1,
                    maxWidth: 44,
                    height: "100%",
                    display: "flex",
                    alignItems: "flex-end",
                    cursor: "default",
                  }}
                >
                  <Box
                    sx={{
                      width: "100%",
                      height: `${hPct}%`,
                      bgcolor: theme.palette.primary.main,
                      borderRadius: "4px 4px 0 0",
                      transition: "opacity var(--sw-fast) ease",
                      "&:hover": { opacity: 0.85 },
                    }}
                  />
                </Box>
              </Tooltip>
            );
          })}
        </Box>
        <Box sx={{ display: "flex", justifyContent: "space-around", gap: 1.5, px: 1, pt: 1, height: 24 }}>
          {data.map((d) => (
            <Typography key={d.month} variant="caption" color="text.secondary" noWrap sx={{ flex: 1, maxWidth: 44, textAlign: "center" }}>
              {d.month}
            </Typography>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

function StatsTab({ onOpenShopping }: { onOpenShopping: () => void }) {
  const payMethods = usePayMethods();
  const { t } = useTranslation();
  const theme = useTheme();
  const navigate = useNavigate();
  const curSym = currencySymbol();

  const [period, setPeriod] = usePersistentState("swatch.stats.period", "month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const [payFilter, setPayFilter] = useState<string | null>(null);

  const analyticsUrl =
    period === "custom" && (customFrom || customTo)
      ? `/api/v1/analytics?period=custom${customFrom && `&from=${customFrom}T00:00:00`}${customTo && `&to=${customTo}T23:59:59`}`
      : `/api/v1/analytics?period=${period === "custom" ? "all" : period}`;

  const q = useQuery({
    queryKey: ["analytics", analyticsUrl],
    queryFn: () => get<AnyRec>(analyticsUrl),
  });

  if (q.isPending) return <Skeleton variant="rectangular" height={240} sx={{ borderRadius: "16px" }} />;
  if (!q.data) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => void q.refetch()}>
            {t("common.retry")}
          </Button>
        }
      >
        {t("Не удалось загрузить статистику")}
      </Alert>
    );
  }

  const isRu = (i18n.language || "ru").toLowerCase().startsWith("ru");
  const a = q.data;
  const purchases = Object.entries(a.purchases_by_month || {}).map(([month, value]) => ({ month, value: Number(value) }));
  const stages = Object.entries(a.by_stage || {}).map(([name, seconds]) => ({
    name,
    seconds: Number(seconds),
    hours: Math.round((Number(seconds) / 3600) * 100) / 100,
  }));
  const hasOrders = Number(a.orders?.total || 0) > 0;
  const isAllEmpty =
    Number(a.materials_total || 0) === 0 &&
    Number(a.active_projects || 0) === 0 &&
    Number(a.completed_projects || 0) === 0 &&
    !hasOrders &&
    purchases.length === 0 &&
    stages.length === 0;
  // Без заказов главного блока нет, поэтому остальное сразу раскрыто
  const showRest = showDetails || !hasOrders;
  const maxStageSec = Math.max(1, ...stages.map((s) => s.seconds));

  if (isAllEmpty) {
    return (
      <EmptyState
        title={t("Итоги появятся по мере работы")}
        text={t("Добавьте первую ткань или откройте учебный пример — здесь сразу появятся стоимость запасов, время работы и себестоимость изделий.")}
        action={
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} justifyContent="center">
            <Button
              variant="outlined"
              onClick={async () => {
                try {
                  await post("/api/v1/onboarding/demo", { lang: i18n.language.startsWith("en") ? "en" : "ru" });
                  await queryClient.invalidateQueries();
                  toast(t("onboarding.demoLoaded"), "success");
                } catch (e) {
                  toastError(e, t("common.error"));
                }
              }}
            >
              {t("onboarding.ctaDemo")}
            </Button>
            <Button variant="contained" onClick={() => void navigate({ to: "/", search: { add: "material" } as never })}>
              {t("Добавить первую ткань")}
            </Button>
          </Stack>
        }
      />
    );
  }

  return (
    <Stack spacing={2.5}>
      <Stack spacing={1.5}>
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
          }}
        >
          {PERIODS.map(([k, label]) => (
            <Chip
              key={k}
              label={t(label)}
              clickable
              color={period === k ? "primary" : "default"}
              variant={period === k ? "filled" : "outlined"}
              onClick={() => setPeriod(k)}
              sx={{
                flex: "0 0 auto",
              }}
            />
          ))}
        </Box>
        {period === "custom" && (
          <Stack direction="row" spacing={1.5} sx={{ maxWidth: 420, pt: 0.5 }}>
            <TextField
              size="small"
              type="date"
              label={t("С даты")}
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              fullWidth
            />
            <TextField
              size="small"
              type="date"
              label={t("По дату")}
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              fullWidth
            />
          </Stack>
        )}
      </Stack>

      {/* Когда есть заказы — «Заказы клиентов» идут первыми, чтобы прибыль за месяц была видна без прокрутки */}
      <Grid container spacing={2}>
        {hasOrders && (() => {
          const hasFact = a.orders.profit_fact != null;
          const hasPlan = a.orders.profit_planned != null;
          const byMethod: Record<string, number> = a.orders.paid_by_method || {};
          const allPayments: AnyRec[] = a.orders.payments || [];
          const payKinds = [...payMethods, ["", t("Способ не указан")]].filter(([k]) => allPayments.some((x) => (x.method || "") === k));
          // За другой период такого способа может не быть, тогда показываем всё
          const payKind = payKinds.some(([k]) => k === payFilter) ? payFilter : null;
          const payments = allPayments.filter((x) => payKind === null || (x.method || "") === payKind).slice(0, 100);
          const overdueRows: AnyRec[] = a.orders.overdue_orders_summary || [];
          const issuedRows: AnyRec[] = a.orders.issued_orders_summary || [];
          const unplanned = Number(a.orders.unplanned_active_orders || 0);
          const activeOrderLabel = isRu
            ? pluralRu(Number(a.orders.active || 0), "Активный заказ", "Активных заказа", "Активных заказов")
            : Number(a.orders.active) === 1
              ? "Active order"
              : "Active orders";
          return (
            <Grid size={{ xs: 12 }}>
              <Card>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                    <Typography variant="h3">
                      {t("Главное")}
                    </Typography>
                    <Button
                      size="small"
                      onClick={() => void navigate({ to: "/projects", search: { tab: "orders" } as never })}
                    >
                      {t("Открыть заказы")}
                    </Button>
                  </Stack>
                  <Grid container spacing={2}>
                    <Grid size={{ xs: 6, md: 3 }}>
                      <KpiItem
                        label={activeOrderLabel}
                        value={num(a.orders.active)}
                        alertSub={
                          a.orders.overdue > overdueRows.length
                            ? t("просрочено {{count}}", { count: a.orders.overdue })
                            : undefined
                        }
                        onAlertClick={
                          a.orders.overdue > 0
                            ? () => void navigate({ to: "/projects", search: { tab: "orders", filter: "overdue" } as never })
                            : undefined
                        }
                      />
                    </Grid>
                    <Grid size={{ xs: 6, md: 3 }}>
                      <KpiItem label={t("Ожидают оплаты")} value={money(a.orders.balance_due, a.currency)} />
                    </Grid>
                    <Grid size={{ xs: 6, md: 3 }}>
                      <KpiItem
                        label={hasFact ? t("Прибыль по факту") : t("Прибыль")}
                        value={hasFact ? money(a.orders.profit_fact, a.currency) : "—"}
                        sub={hasPlan ? t("ещё {{sum}} по плану", { sum: money(a.orders.profit_planned, a.currency) }) : undefined}
                      />
                    </Grid>
                    <Grid size={{ xs: 6, md: 3 }}>
                      <KpiItem label={t("Получено за период")} value={money(a.orders.paid, a.currency)} />
                    </Grid>
                  </Grid>
                  {overdueRows.length > 0 && (
                    <Stack spacing={0.75} sx={{ mt: 2 }}>
                      {overdueRows.map((ord) => (
                        <Box
                          key={`ov-${ord.id}`}
                          component="button"
                          type="button"
                          onClick={() => void navigate({ to: "/projects", search: { tab: "orders", filter: "overdue" } as never })}
                          sx={{
                            border: 0,
                            px: 1.25,
                            py: 0.75,
                            borderRadius: "12px",
                            bgcolor: theme.md3.errorContainer,
                            fontFamily: "inherit",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 1,
                            width: "100%",
                            textAlign: "left",
                            cursor: "pointer",
                            color: theme.md3.onErrorContainer,
                            fontSize: "0.75rem",
                            lineHeight: 1.4,
                            "&:hover": { filter: "brightness(0.97)" },
                          }}
                        >
                          <Box component="span" sx={{ minWidth: 0 }}>
                            {t("orders.overdue")}:{" "}
                            <Box component="span" sx={{ fontWeight: 600 }}>
                              {ord.client_name}
                            </Box>
                            {ord.deadline && (
                              <Box component="span" sx={{ whiteSpace: "nowrap" }}>
                                {" — "}{dateRu(ord.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}
                              </Box>
                            )}
                            {ord.balance_due != null && Number(ord.balance_due) > 0 && (
                              <Box component="span" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                                {", "}{t("долг")}{"\u00A0"}{money(ord.balance_due, a.currency)}
                              </Box>
                            )}
                          </Box>
                          <ChevronRightIcon fontSize="small" sx={{ flexShrink: 0 }} />
                        </Box>
                      ))}
                    </Stack>
                  )}
                  <DetailsToggle label={t("Подробнее")} open={showDetails} onToggle={() => setShowDetails((v) => !v)}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary">
                        {t("Прибыль: цена заказа минус материалы и работа. Завершённые изделия считаем по факту, остальные по плану. Учтены заказы, созданные за период. Заказы без изделия сюда не входят.")}
                      </Typography>
                      {[
                        [t("Заказы за период"), money(a.orders.revenue, a.currency)],
                        [t("Сумма активных заказов"), money(a.orders.active_revenue, a.currency)],
                        [t("Рабочее время"), durationRu(a.total_work_seconds || 0)],
                        ...(hasFact ? [[t("Прибыль по завершённым изделиям"), money(a.orders.profit_fact, a.currency)]] : []),
                        ...(hasPlan ? [[t("Прибыль по плану, изделия не завершены"), money(a.orders.profit_planned, a.currency)]] : []),
                        ...[...payMethods, ["", t("Способ не указан")]]
                          .filter(([k]) => byMethod[k])
                          .map(([k, label]) => [`${t("Получено")}: ${label.toLocaleLowerCase()}`, money(byMethod[k], a.currency)]),
                      ].map(([label, value]) => (
                        <Stack key={label} direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="caption" color="text.secondary">{label}</Typography>
                          <Typography variant="caption" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>{value}</Typography>
                        </Stack>
                      ))}
                      {allPayments.length > 0 && (
                        <>
                          <Typography variant="subtitle2" sx={{ fontWeight: 600, pt: 1 }}>{t("Оплаты за период")}</Typography>
                          {payKinds.length > 1 && (
                            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                              {[[null, t("Все")] as const, ...payKinds.map(([k, label]) => [k, label] as const)].map(([k, label]) => (
                                <Chip
                                  key={k ?? "all"}
                                  size="small"
                                  clickable
                                  label={label}
                                  aria-pressed={payKind === k}
                                  color={payKind === k ? "primary" : "default"}
                                  onClick={() => setPayFilter(k)}
                                />
                              ))}
                            </Stack>
                          )}
                          {payments.map((pay) => (
                            <Box
                              key={pay.id}
                              component="button"
                              type="button"
                              onClick={() => void navigate({ to: "/projects", search: { tab: "orders", orderId: pay.order_id } as never })}
                              sx={{
                                border: 0, p: 0, minHeight: 32, width: "100%", bgcolor: "transparent", color: "inherit", fontFamily: "inherit", textAlign: "left", cursor: "pointer",
                                display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, "&:hover": { textDecoration: "underline" },
                              }}
                            >
                              <Typography variant="caption" color="text.secondary">
                                {[
                                  dateRu(pay.paid_at),
                                  `${pay.client_name}${pay.number != null ? ` №${pay.number}` : ""}`,
                                  Number(pay.amount) < 0 ? t("возврат") : "",
                                  (payMethods.find(([k]) => k === pay.method)?.[1] ?? t("Способ не указан")).toLocaleLowerCase(),
                                  pay.author && t("приём: {{name}}", { name: pay.author }),
                                ].filter(Boolean).join(", ")}
                              </Typography>
                              <Typography variant="caption" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>{money(pay.amount, a.currency)}</Typography>
                            </Box>
                          ))}
                          {payments.length === 100 && (
                            <Typography variant="caption" color="text.secondary">{t("Показаны последние 100, все оплаты есть в экспорте таблиц")}</Typography>
                          )}
                        </>
                      )}
                      {unplanned > 0 && (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => void navigate({ to: "/projects", search: { tab: "orders", filter: "unplanned" } as never })}
                          sx={{ alignSelf: "flex-start", ml: -1 }}
                        >
                          {isRu
                            ? `${unplanned} ${pluralRu(unplanned, "заказ", "заказа", "заказов")} без изделия`
                            : `${unplanned} ${unplanned === 1 ? "order" : "orders"} without project`} ›
                        </Button>
                      )}
                  {hasPlan && a.orders.planned_profit_missing_hours && (
                    <Box
                      sx={{
                        mt: 1.25,
                        px: 1.25,
                        py: 0.75,
                        borderRadius: "12px",
                        bgcolor: theme.md3.surfaceContainerLow,
                        color: "text.secondary",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 1,
                        flexWrap: "wrap",
                      }}
                    >
                      <Typography variant="caption" sx={{ lineHeight: 1.35, color: "text.secondary", flex: 1, minWidth: 180 }}>
                        {t("Прибыль по активным предварительная: будущие часы работы ещё не вычтены.")}
                      </Typography>
                      <Box
                        className="tap"
                        component="button"
                        type="button"
                        onClick={() => {
                          const pid = a.orders.planned_profit_missing_hours_project_id;
                          if (pid) {
                            void navigate({ to: "/projects/$id", params: { id: pid } });
                          } else {
                            void navigate({ to: "/projects", search: { tab: "projects" } as never });
                          }
                        }}
                        sx={{
                          border: 0,
                          p: 0,
                          bgcolor: "transparent",
                          fontFamily: "inherit",
                          fontSize: "0.75rem",
                          fontWeight: 600,
                          color: "primary.main",
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                          "&:hover": { textDecoration: "underline" },
                        }}
                      >
                        {t("Задать часы")} ›
                      </Box>
                    </Box>
                  )}
                      {issuedRows.map((ord) => (
                        <Box
                          key={ord.id}
                          component="button"
                          type="button"
                          onClick={() => void navigate({ to: "/projects", search: { tab: "orders" } as never })}
                          sx={{
                            border: 0,
                            px: 1.25,
                            py: 0.75,
                            borderRadius: "12px",
                            bgcolor: theme.md3.surfaceContainerLow,
                            fontFamily: "inherit",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 1,
                            width: "100%",
                            textAlign: "left",
                            cursor: "pointer",
                            color: "text.secondary",
                            fontSize: "0.75rem",
                            lineHeight: 1.4,
                            "&:hover": { color: "primary.main" },
                          }}
                        >
                          <Box component="span" sx={{ minWidth: 0 }}>
                            {t("Выдан:")}{" "}
                            <Box component="span" sx={{ color: "text.primary", fontWeight: 500 }}>
                              {ord.client_name}
                            </Box>
                            {ord.total_price != null && (
                              <>
                                {" — "}
                                <Box component="span" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                                  {money(ord.total_price, a.currency)}
                                </Box>
                              </>
                            )}
                            {ord.profit != null && (
                              <>
                                {","}{" "}
                                <Box component="span" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                                  {ord.profit_basis === "snapshot" ? t("прибыль") : t("прибыль по плану")}{"\u00A0"}{money(ord.profit, a.currency)}
                                </Box>
                              </>
                            )}
                          </Box>
                          <ChevronRightIcon fontSize="small" sx={{ flexShrink: 0, color: "text.secondary" }} />
                        </Box>
                      ))}
                    </Stack>
                  </DetailsToggle>
                </CardContent>
              </Card>
            </Grid>
          );
        })()}

        <Grid size={{ xs: 12 }} sx={{ "&:empty": { display: "none" } }}>
          <PieceworkCard />
        </Grid>

        {showRest && (<>
        <Grid size={{ xs: 12, md: 6 }}>
          <Card sx={{ height: "100%", display: "flex", flexDirection: "column" }}>
            <CardContent sx={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="h3">
                  {t("Запасы")}
                </Typography>
                <Button size="small" onClick={() => void navigate({ to: "/" })}>
                  {t("Открыть каталог")}
                </Button>
              </Stack>
              <Grid container spacing={2}>
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("Стоимость запасов")} value={money(a.inventory_value, a.currency)} />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem
                    label={t("Отложено")}
                    value={money(a.reserved_value, a.currency)}
                    sub={Number(a.fabric_reserved_metres) > 0 ? `${num(a.fabric_reserved_metres)} ${t("units.m")}` : undefined}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem
                    label={t("Ткани на складе")}
                    value={`${num(a.fabric_metres)} ${t("units.m")}`}
                    sub={
                      Number(a.fabric_reserved_metres) > 0
                        ? `${t("свободно")} ${num(a.fabric_free_metres)} ${t("units.m")}`
                        : undefined
                    }
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem
                    label={
                      isRu
                        ? pluralRu(Number(a.materials_total || 0), "материал", "материала", "материалов")
                        : Number(a.materials_total) === 1
                          ? "material"
                          : "materials"
                    }
                    value={num(a.materials_total)}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("Свободно на складе")} value={money(a.free_inventory_value, a.currency)} />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("Нет в наличии")} value={num(a.out_of_stock_count)} />
                </Grid>
              </Grid>
              <Box sx={{ mt: "auto", pt: 1.5 }}>
                <Box
                  sx={{ pt: 1.25, borderTop: `1px solid ${theme.md3.outlineVariant}` }}
                >
                  <Box
                    component="button"
                    type="button"
                    onClick={onOpenShopping}
                    sx={{
                      border: 0,
                      px: 1.25,
                      py: 0.75,
                      borderRadius: "12px",
                      bgcolor: theme.md3.surfaceContainerLow,
                      fontFamily: "inherit",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 1,
                      width: "100%",
                      textAlign: "left",
                      cursor: "pointer",
                      color: "text.primary",
                      fontSize: "0.75rem",
                      fontWeight: 500,
                      lineHeight: 1.4,
                      "&:hover": { color: "primary.main" },
                    }}
                  >
                    <Box component="span">{t("Список покупок")}</Box>
                    <ChevronRightIcon fontSize="small" sx={{ flexShrink: 0, color: "text.secondary" }} />
                  </Box>
                </Box>
              </Box>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Card sx={{ height: "100%", display: "flex", flexDirection: "column" }}>
            <CardContent sx={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="h3">
                  {t("Работа и изделия")}
                </Typography>
                <Button
                  size="small"
                  onClick={() => void navigate({ to: "/projects", search: { tab: "projects" } as never })}
                >
                  {t("Открыть изделия")}
                </Button>
              </Stack>
              <Grid container spacing={2}>
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("В работе")} value={num(a.active_projects)} />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("Завершено")} value={num(a.completed_projects)} />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem
                    label={t("Средняя себестоимость")}
                    value={a.avg_project_cost != null ? money(a.avg_project_cost, a.currency) : "—"}
                    sub={
                      Number(a.completed_projects || 0) > 0
                        ? isRu
                          ? `по ${a.completed_projects} ${pluralRu(a.completed_projects, "завершённому изделию", "завершённым изделиям", "завершённым изделиям")}`
                          : `across ${a.completed_projects} finished`
                        : undefined
                    }
                  />
                </Grid>
                {!hasOrders && (
                  <Grid size={{ xs: 6 }}>
                    <KpiItem label={t("Рабочее время")} value={durationRu(a.total_work_seconds || 0)} />
                  </Grid>
                )}
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("Списано материалов")} value={money(a.consumed_material_value, a.currency)} />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <KpiItem label={t("Стоимость своего труда")} value={money(a.labor_value, a.currency)} />
                </Grid>
              </Grid>
              {(a.completed_projects_summary || []).length > 0 && (
                <Stack spacing={0.75} sx={{ mt: "auto", pt: 1.5 }}>
                  <Box sx={{ pt: 1.25, borderTop: `1px solid ${theme.md3.outlineVariant}` }}>
                    {(a.completed_projects_summary as AnyRec[]).map((pr) => (
                      <Box
                        key={pr.id}
                        component="button"
                        type="button"
                        onClick={() => void navigate({ to: "/projects/$id", params: { id: pr.id } })}
                        sx={{
                          border: 0,
                          px: 1.25,
                          py: 0.75,
                          borderRadius: "12px",
                          bgcolor: theme.md3.surfaceContainerLow,
                          fontFamily: "inherit",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 1,
                          width: "100%",
                          textAlign: "left",
                          cursor: "pointer",
                          color: "text.secondary",
                          fontSize: "0.75rem",
                          lineHeight: 1.4,
                          "&:hover": { color: "primary.main" },
                        }}
                      >
                        <Box component="span" sx={{ minWidth: 0 }}>
                          {t("Завершено:")}{" "}
                          <Box component="span" sx={{ color: "text.primary", fontWeight: 500 }}>
                            {pr.name}
                          </Box>{" "}
                          <Box component="span" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                            {" — "}{money(pr.total_cost, a.currency)}
                          </Box>{" "}
                          <Box component="span" sx={{ display: "inline-block", whiteSpace: "nowrap" }}>
                            ({t("ткань")}{"\u00A0"}{money(pr.material_cost, a.currency)}, {t("работа")}{"\u00A0"}{money(pr.labor_cost, a.currency)})
                          </Box>
                        </Box>
                        <ChevronRightIcon fontSize="small" sx={{ flexShrink: 0, color: "text.secondary" }} />
                      </Box>
                    ))}
                  </Box>
                </Stack>
              )}
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, lg: 6 }}>
          <Card sx={{ height: "100%" }}>
            <CardContent>
              <Typography variant="h3" sx={{ mb: 1.5 }}>
                {t("Покупки по месяцам, {{currency}}", { currency: curSym })}
              </Typography>
              {purchases.length ? (
                <PurchasesBarChart data={purchases} currency={a.currency} />
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {t("Покупок за этот период пока нет")}
                </Typography>
              )}
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, lg: 6 }}>
          <Card sx={{ height: "100%" }}>
            <CardContent>
              <Typography variant="h3" sx={{ mb: 1.5 }}>
                {t("Время по этапам, ч")}
              </Typography>
              {stages.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("Записей таймера за этот период пока нет")}
                </Typography>
              ) : (
                <Stack spacing={1.5}>
                  {stages.map((s) => (
                    <Box key={s.name}>
                      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                        <Typography variant="body2">{t(s.name)}</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }} className="tabular-nums">
                          {durationRu(s.seconds)}
                        </Typography>
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={Math.min(100, (s.seconds / maxStageSec) * 100)}
                        sx={{ height: 6, bgcolor: theme.md3.surfaceContainer }}
                      />
                    </Box>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Grid>
        </>)}
      </Grid>

      {showRest && (a.stale_materials || []).length > 0 && (
        <Box>
          <Typography variant="h3" sx={{ mb: 1.5 }}>
            {t("Давно без использования")}
          </Typography>
          <Grid container spacing={1.5}>
            {a.stale_materials.map((m: AnyRec) => (
              <Grid key={m.id} size={{ xs: 6, sm: 4, md: 3 }}>
                <Card>
                  <CardActionArea onClick={() => void navigate({ to: "/materials/$id", params: { id: m.id } })}>
                    <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="4 / 5" />
                    <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                      <Typography variant="subtitle2" noWrap sx={{ fontWeight: 600 }}>
                        {m.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("не использовалась")} {num(m.days_unused)} {t("дн.")}
                      </Typography>
                    </CardContent>
                  </CardActionArea>
                  <Box sx={{ px: 1.25, pb: 1.25 }}>
                    <Button
                      startIcon={<ContentCutOutlinedIcon />}
                      size="small"
                      variant="outlined"
                      fullWidth
                      onClick={() =>
                        void navigate({
                          to: "/projects",
                          search: { tab: "projects", add: "project", materialId: m.id } as never,
                        })
                      }
                    >
                      {t("Создать изделие")}
                    </Button>
                  </Box>
                </Card>
              </Grid>
            ))}
          </Grid>
        </Box>
      )}
    </Stack>
  );
}

type DeficitState = { qty: string; cost: string; reserve: boolean; width: string; materialType: string; file: File | null };

function defaultDeficitState(d: AnyRec): DeficitState {
  const matType = d.material_type || (d.unit === "m" ? "fabric" : "accessory");
  const width = d.width_mm ? String(Math.round(Number(d.width_mm) / 10)) : d.unit === "m" && matType === "fabric" ? "150" : "";
  return { qty: formatEditableDecimal(d.qty), cost: formatEditableDecimal(d.unit_cost, 4), reserve: true, width, materialType: matType, file: null };
}

function ShoppingTab({ fromProject }: { fromProject?: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const curSym = currencySymbol();
  const q = useQuery({ queryKey: ["shopping"], queryFn: () => get<AnyRec>("/api/v1/shopping") });

  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("m");
  const [cost, setCost] = useState("");
  const [nameErr, setNameErr] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [buyState, setBuyState] = useState<Record<string, DeficitState>>({});
  const [expandedDeficits, setExpandedDeficits] = useState<Record<string, boolean>>({});
  const [priceAsk, setPriceAsk] = useState<{ name: string; unit: string; buy: (cost: number) => Promise<void> } | null>(null);
  const [askedPrice, setAskedPrice] = useState("");
  const [askedPriceErr, setAskedPriceErr] = useState("");
  const { isPending: isDeletePending, scheduleDelete } = useUndoDelete();

  const invalidate = (projectId?: string | null) => {
    qc.invalidateQueries({ queryKey: ["shopping"] });
    qc.invalidateQueries({ queryKey: ["materials"] });
    qc.invalidateQueries({ queryKey: ["material"] });
    qc.invalidateQueries({ queryKey: ["projects"] });
    if (projectId) qc.invalidateQueries({ queryKey: ["project", projectId] });
    if (fromProject && fromProject !== projectId) qc.invalidateQueries({ queryKey: ["project", fromProject] });
  };

  // Без цены покупка выпадает из себестоимости и завышает прибыль, поэтому цену всегда спрашиваем
  const buyWithPrice = (name: string, unit: string, rawCost: string | number | null | undefined, buy: (cost: number) => Promise<void>) => {
    const known = parseDecimal(rawCost);
    if (known !== null && known >= 0) return buy(known);
    setAskedPrice("");
    setAskedPriceErr("");
    setPriceAsk({ name, unit, buy });
    return Promise.resolve();
  };

  const buyDeficit = async (d: AnyRec, st: DeficitState, cost: number) => {
    if (badNumber(st.qty, st.width)) return;
    const showWidth = st.materialType === "fabric" && d.unit === "m";
    try {
      const res = await mutateOfflineSafe<AnyRec>(
        "POST",
        "/api/v1/shopping/purchase-deficit",
        {
          material_id: d.material_id || null,
          name: d.name,
          qty: String(parseDecimal(st.qty) || d.qty),
          unit: d.unit,
          unit_cost: String(cost),
          project_id: d.project_id || null,
          reserve_for_project: st.reserve,
          width_mm: showWidth && parseDecimal(st.width) ? Math.round((parseDecimal(st.width) || 0) * 10) : null,
          material_type: st.materialType,
        },
        t("queue.buyMaterial", { name: d.name }),
      );
      // Куплено не всё: остаток считаем заново, а не показываем прошлое количество
      setBuyState(({ [d.auto_key]: _bought, ...rest }) => rest);
      if (res.queued) {
        toast(st.file ? t("queue.savedPhotoSkipped") : t("queue.savedOffline"), "info");
      } else {
        const complete =
          !st.file ||
          !res.data?.material?.id ||
          (await attachFiles([{ file: st.file, ownerType: "material", ownerId: res.data.material.id }], () =>
            invalidate(d.project_id),
          ));
        if (complete) toast(t("Материал добавлен на склад"));
      }
      invalidate(d.project_id);
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };

  const buyManual = async (i: AnyRec, cost: number) => {
    try {
      const res = await mutateOfflineSafe(
        "POST",
        `/api/v1/shopping/${i.id}/purchase`,
        {
          name: i.name,
          qty: String(i.qty || 1),
          unit: i.unit,
          unit_cost: String(cost),
          project_id: i.project_id || null,
          material_type: i.unit === "m" ? "fabric" : "accessory",
        },
        t("queue.buyMaterial", { name: i.name }),
      );
      toast(res.queued ? t("queue.savedOffline") : t("Материал добавлен на склад"), res.queued ? "info" : "success");
      invalidate(i.project_id);
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };

  if (q.isPending) return <Skeleton variant="rectangular" height={160} sx={{ borderRadius: "16px" }} />;
  if (!q.data) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => void q.refetch()}>
            {t("common.retry")}
          </Button>
        }
      >
        {t("Ошибка загрузки")}
      </Alert>
    );
  }

  const rawDeficits: AnyRec[] = q.data?.deficit || [];
  const deficits: AnyRec[] = fromProject
    ? [...rawDeficits].sort((a, b) => {
        const aMatch = (a.project_links || []).some((pl: AnyRec) => pl.id === fromProject) || a.project_id === fromProject;
        const bMatch = (b.project_links || []).some((pl: AnyRec) => pl.id === fromProject) || b.project_id === fromProject;
        return Number(bMatch) - Number(aMatch);
      })
    : rawDeficits;
  const manualItems: AnyRec[] = (q.data?.items || []).filter((i: AnyRec) => !isDeletePending(`shop:${i.id}`));

  const submitAskedPrice = () => {
    const cost = parseDecimal(askedPrice);
    if (!priceAsk || cost === null || cost < 0) {
      setAskedPriceErr(t("orders.badMoney"));
      return;
    }
    const { buy } = priceAsk;
    setPriceAsk(null);
    void buy(cost);
  };

  return (
    <Stack spacing={2.5}>
      <ResponsiveSheet
        open={!!priceAsk}
        onClose={() => setPriceAsk(null)}
        title={t("Сколько стоило?")}
        maxWidth="xs"
        footer={
          <Button variant="contained" fullWidth onClick={submitAskedPrice}>
            {t("Куплено")}
          </Button>
        }
      >
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography variant="subtitle2">{priceAsk?.name}</Typography>
          <TextField
            autoFocus
            label={`${t("Цена за единицу, {{currency}}", { currency: curSym })} (${UNITS[priceAsk?.unit || ""] || priceAsk?.unit || ""})`}
            value={askedPrice}
            onChange={(e) => {
              setAskedPrice(e.target.value);
              setAskedPriceErr("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAskedPrice();
            }}
            error={!!askedPriceErr}
            helperText={askedPriceErr || t("Цена нужна для себестоимости. Если досталось бесплатно, укажите 0.")}
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
            fullWidth
          />
        </Stack>
      </ResponsiveSheet>
      {fromProject && (
        <Box>
          <Button
            startIcon={<ArrowBackIcon />}
            size="small"
            onClick={() => void navigate({ to: "/projects/$id", params: { id: fromProject } })}
            sx={{ ml: -0.5 }}
          >
            {t("Вернуться к изделию")}
          </Button>
        </Box>
      )}
      <Box>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Typography variant="h3">{t("Не хватает для изделий")}</Typography>
          {(deficits.length > 0 || manualItems.some((i) => i.status !== "purchased")) && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<ShareOutlinedIcon fontSize="small" />}
              onClick={() =>
                void shareOrCopy(
                  t("Список покупок"),
                  buildShoppingShareText(deficits, manualItems),
                  t("Список покупок скопирован"),
                )
              }
              sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
            >
              {t("Поделиться")}
            </Button>
          )}
        </Stack>
        {deficits.length === 0 ? (
          <Card>
            <CardContent>
              <Typography variant="body2" color="text.secondary">
                {t("Всего хватает: материалы по плану есть на складе")}
              </Typography>
            </CardContent>
          </Card>
        ) : (
          <Stack spacing={1.5}>
            {deficits.map((d) => {
              const st = buyState[d.auto_key] || defaultDeficitState(d);
              const setSt = (p: Partial<DeficitState>) => setBuyState({ ...buyState, [d.auto_key]: { ...st, ...p } });
              const showWidth = st.materialType === "fabric" && d.unit === "m";
              const expanded = Boolean(expandedDeficits[d.auto_key]);
              const defSt = defaultDeficitState(d);
              const hasCustom = Boolean(st.cost !== defSt.cost || st.file || st.qty !== defSt.qty);
              return (
                <Card key={d.auto_key}>
                  <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
                          {d.name}
                        </Typography>
                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
                          <Typography variant="caption" className="tabular-nums" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                            {num(st.qty || d.qty)} {unitFor(st.qty || d.qty, d.unit)}
                            {parseDecimal(st.cost) !== null &&
                              ` ${t("по {{price}}/{{unit}}", { price: money(parseDecimal(st.cost) ?? 0), unit: UNITS[d.unit] || d.unit })}`}
                          </Typography>
                          {((d.project_links || []) as AnyRec[]).length > 0
                            ? (d.project_links as AnyRec[]).map((pl) => (
                                <Chip
                                  key={pl.id}
                                  size="small"
                                  clickable
                                  label={pl.qty ? `${pl.name}, ${num(pl.qty)} ${unitFor(pl.qty, d.unit)}` : pl.name}
                                  onClick={() => void navigate({ to: "/projects/$id", params: { id: pl.id } })}
                                  />
                              ))
                            : d.project_id && (d.projects || []).length > 0
                              ? (
                                  <Chip
                                    size="small"
                                    clickable
                                    label={(d.projects || []).join(", ")}
                                    onClick={() => void navigate({ to: "/projects/$id", params: { id: d.project_id } })}
                                    />
                                )
                              : null}
                        </Stack>
                      </Box>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
                        <IconButton
                          size="small"
                          aria-label={t("Уточнить")}
                          title={t("Уточнить")}
                          color={expanded || hasCustom ? "primary" : "default"}
                          onClick={() =>
                            setExpandedDeficits((prev) => ({
                              ...prev,
                              [d.auto_key]: !prev[d.auto_key],
                            }))
                          }
                        >
                          <EditOutlinedIcon fontSize="small" />
                        </IconButton>
                        <Button
                          className="tap"
                          size="small"
                          variant="contained"
                          sx={{ whiteSpace: "nowrap" }}
                          onClick={() => void buyWithPrice(d.name, d.unit, st.cost, (cost) => buyDeficit(d, st, cost))}
                        >
                          {t("Куплено")}
                        </Button>
                      </Stack>
                    </Stack>

                    {expanded && (
                      <Box sx={{ mt: 1.5, pt: 1.5, borderTop: `1px solid ${theme.md3.outlineVariant}` }}>
                        <Grid container spacing={1}>
                          {!d.material_id && (
                            <Grid size={{ xs: 12, sm: 4 }}>
                              <FormControl size="small" fullWidth>
                                <InputLabel>{t("Тип")}</InputLabel>
                                <Select
                                  label={t("Тип")}
                                  value={st.materialType}
                                  onChange={(e) => setSt({ materialType: String(e.target.value) })}
                                >
                                  {Object.entries(MATERIAL_TYPES).map(([k, v]) => (
                                    <MenuItem key={k} value={k}>
                                      {v}
                                    </MenuItem>
                                  ))}
                                </Select>
                              </FormControl>
                            </Grid>
                          )}
                          <Grid size={{ xs: 6, sm: 3 }}>
                            <TextField size="small" label={t("Кол-во")} value={st.qty} onChange={(e) => setSt({ qty: e.target.value })} slotProps={{ htmlInput: { inputMode: "decimal" } }} fullWidth />
                          </Grid>
                          <Grid size={{ xs: 6, sm: 3 }}>
                            <TextField size="small" label={t("За ед., {{currency}}", { currency: curSym })} value={st.cost} onChange={(e) => setSt({ cost: e.target.value })} slotProps={{ htmlInput: { inputMode: "decimal" } }} fullWidth />
                          </Grid>
                          {showWidth && (
                            <Grid size={{ xs: 6, sm: 3 }}>
                              <TextField size="small" label={t("Ширина, см")} value={st.width} onChange={(e) => setSt({ width: e.target.value })} slotProps={{ htmlInput: { inputMode: "decimal" } }} fullWidth />
                            </Grid>
                          )}
                        </Grid>
                        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} sx={{ mt: 1.25 }}>
                          <FormControlLabel
                            control={<Checkbox size="small" checked={st.reserve} onChange={(e) => setSt({ reserve: e.target.checked })} />}
                            label={<Typography variant="body2">{t("Отложить под изделие")}</Typography>}
                          />
                          <Button component="label" size="small" variant="outlined" startIcon={<PhotoCameraOutlinedIcon />}>
                            {st.file ? st.file.name.slice(0, 12) : t("Фото")}
                            <input type="file" accept="image/*" hidden onChange={(e) => setSt({ file: e.target.files?.[0] || null })} />
                          </Button>
                        </Stack>
                      </Box>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </Stack>
        )}
      </Box>

      {/* Компактная 2-строчная форма ручной покупки */}
      <Card>
        <CardContent>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: manualOpen || manualItems.length ? 1.5 : 0 }}>
            <Typography variant="h3">{t("Свои покупки")}</Typography>
            {!manualOpen && (
              <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setManualOpen(true)}>
                {t("Добавить")}
              </Button>
            )}
          </Stack>
          {manualOpen && <Grid container spacing={1} sx={{ mb: manualItems.length ? 2 : 0 }}>
            <Grid size={{ xs: 12, sm: 5 }}>
              <TextField
                size="small"
                label={t("Название")}
                autoFocus
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameErr("");
                }}
                error={!!nameErr}
                helperText={nameErr}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 4, sm: 2 }}>
              <TextField size="small" label={t("Кол-во")} value={qty} onChange={(e) => setQty(e.target.value)} slotProps={{ htmlInput: { inputMode: "decimal" } }} fullWidth />
            </Grid>
            <Grid size={{ xs: 4, sm: 2 }}>
              <FormControl size="small" fullWidth>
                <InputLabel>{t("Единица")}</InputLabel>
                <Select label={t("Единица")} value={unit} onChange={(e) => setUnit(String(e.target.value))}>
                  {Object.entries(UNITS).map(([k, v]) => (
                    <MenuItem key={k} value={k}>
                      {v}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 4, sm: 3 }}>
              <TextField size="small" label={t("За ед., {{currency}}", { currency: curSym })} value={cost} onChange={(e) => setCost(e.target.value)} slotProps={{ htmlInput: { inputMode: "decimal" } }} fullWidth />
            </Grid>
            <Grid size={{ xs: 12 }} sx={{ display: "flex", justifyContent: "flex-end" }}>
              <Button
                variant="contained"
                size="small"
                onClick={async () => {
                  if (!name.trim()) {
                    setNameErr(t("Укажите название"));
                    return;
                  }
                  if (badNumber(qty, cost)) return;
                  try {
                    const res = await mutateOfflineSafe(
                      "POST",
                      "/api/v1/shopping",
                      {
                        name: name.trim(),
                        qty: parseDecimal(qty) != null ? String(parseDecimal(qty)) : null,
                        unit,
                        estimated_cost: parseDecimal(cost) != null ? String(parseDecimal(cost)) : null,
                      },
                      t("queue.addShopping", { name: name.trim() }),
                    );
                    setName("");
                    setQty("");
                    setCost("");
                    if (res.queued) {
                      toast(t("queue.savedOffline"), "info");
                    } else {
                      toast(t("Позиция добавлена в список"));
                    }
                    invalidate();
                  } catch (e) {
                    toastError(e, t("common.error"));
                  }
                }}
              >
                {t("В список")}
              </Button>
            </Grid>
          </Grid>}

          <ListMotion ids={manualItems.map((i) => String(i.id))} />
          {manualItems.length > 0 && (
            <Stack spacing={0.75}>
              {manualItems.map((i) => {
                const removeShopItem = () =>
                  scheduleDelete({
                    key: `shop:${i.id}`,
                    message: t("Покупка «{{name}}» удалена", { name: i.name }),
                    commit: async () => {
                      await del(`/api/v1/shopping/${i.id}`);
                      invalidate();
                    },
                  });
                return (
                  <SwipeToDeleteCard key={i.id} motionId={String(i.id)} deleteLabel={t("Удалить")} borderRadius={12} onDelete={removeShopItem}>
                    <Box
                      sx={{
                        px: 1.25,
                        py: 1,
                        borderRadius: "12px",
                        bgcolor: "background.paper",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 1,
                      }}
                    >
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
                          {i.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>
                          {[
                            i.qty ? `${num(i.qty)} ${UNITS[i.unit] || i.unit}` : "",
                            i.estimated_cost != null ? t("по {{price}}/{{unit}}", { price: money(i.estimated_cost), unit: UNITS[i.unit] || i.unit }) : "",
                            i.status === "purchased" ? t("куплено") : t("нужно купить"),
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
                        {i.status !== "purchased" && (
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => void buyWithPrice(i.name, i.unit, i.estimated_cost, (cost) => buyManual(i, cost))}
                          >
                            {t("Куплено")}
                          </Button>
                        )}
                        <IconButton
                          size="small"
                          color="default"
                          aria-label={t("Удалить покупку {{name}}", { name: i.name })}
                          onClick={removeShopItem}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Box>
                  </SwipeToDeleteCard>
                );
              })}
            </Stack>
          )}
        </CardContent>
      </Card>
    </Stack>
  );
}

function PatternsTab() {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["patterns"], queryFn: () => get<AnyRec[]>("/api/v1/patterns") });

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [searchQ, setSearchQ] = useState("");
  const [patternMenu, setPatternMenu] = useState<{ anchor: HTMLElement; pattern: AnyRec } | null>(null);
  const { isPending: isPatternPending, scheduleDelete: schedulePatternDelete } = useUndoDelete();

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (p: AnyRec) => {
    setEditing(p);
    setFormOpen(true);
  };

  if (q.isPending) return <Skeleton variant="rectangular" height={180} sx={{ borderRadius: "16px" }} />;
  if (!q.data) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => void q.refetch()}>
            {t("common.retry")}
          </Button>
        }
      >
        {t("Ошибка загрузки")}
      </Alert>
    );
  }
  const allPatterns = q.data.filter((p) => !isPatternPending(`pat:${p.id}`));
  const visiblePatterns = searchQ.trim()
    ? allPatterns.filter((p) => {
        const hay = `${p.name} ${p.project_type || ""} ${p.sizes || ""} ${p.author || ""} ${p.notes || ""}`.toLowerCase();
        return hay.includes(searchQ.trim().toLowerCase());
      })
    : allPatterns;

  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5}>
        <Typography variant="body2" color="text.secondary">
          {t("Храните фото, PDF, расход и запускайте изделия прямо из выкройки.")}
        </Typography>
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={openCreate} sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
          {t("Выкройка")}
        </Button>
      </Stack>

      {allPatterns.length > 4 && (
        <TextField
          size="small"
          placeholder={t("Поиск выкроек…")}
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          slotProps={{
            htmlInput: { "aria-label": t("Поиск выкроек…") },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
            },
          }}
        />
      )}

      {visiblePatterns.length === 0 ? (
        <Card>
          <CardContent>
            <Typography variant="body2" color="text.secondary">
              {searchQ.trim() ? t("Ничего не найдено") : t("Выкроек пока нет")}
            </Typography>
          </CardContent>
        </Card>
      ) : (
        <Grid container spacing={1.5}>
          {visiblePatterns.map((p) => {
            const pdfUrl = p.pdf_media_url || (p.primary_media_kind === "pdf" ? p.primary_media_content_url : null);
            const hasCover = Boolean(p.primary_media_url && p.primary_media_kind !== "pdf");
            const specs = [p.sizes ? `${t("Разм.")} ${p.sizes}` : "", p.recommended_usage || ""].filter(Boolean).join(", ");
            return (
              <Grid key={p.id} size={{ xs: 6, sm: 4, md: 3 }}>
                <Card sx={{ height: "100%", display: "flex", flexDirection: "column" }}>
                  <CardActionArea
                    onClick={() => setDetailId(p.id)}
                    sx={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "stretch", justifyContent: "flex-start" }}
                  >
                    <Box sx={{ position: "relative" }}>
                      <SwatchImage
                        src={hasCover ? p.primary_media_url : null}
                        alt={p.name}
                        aspectRatio="4 / 5"
                        isPdf={!hasCover && Boolean(pdfUrl)}
                      />
                      {pdfUrl && hasCover && (
                        <Chip
                          size="small"
                          icon={<PictureAsPdfOutlinedIcon />}
                          label="PDF"
                          sx={{
                            position: "absolute",
                            top: 8,
                            left: 8,
                            height: 20,
                            fontSize: "0.6875rem",
                            fontWeight: 600,
                            bgcolor: theme.palette.background.paper,
                            color: theme.md3.onSurface,
                          }}
                        />
                      )}
                      {Number(p.projects_count) > 0 && (
                        <Chip
                          size="small"
                          icon={<ContentCutOutlinedIcon />}
                          label={String(p.projects_count)}
                          sx={{
                            position: "absolute",
                            top: 8,
                            right: 8,
                            height: 20,
                            fontSize: "0.6875rem",
                            fontWeight: 600,
                            fontVariantNumeric: "tabular-nums",
                            bgcolor: theme.palette.background.paper,
                            color: theme.md3.onSurface,
                          }}
                        />
                      )}
                    </Box>
                    <Box sx={{ p: 1.25, pb: 0.5, flex: 1, display: "flex", flexDirection: "column" }}>
                      <Typography
                        variant="subtitle2"
                        sx={{
                          fontWeight: 600,
                          lineHeight: 1.25,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {p.name}
                      </Typography>
                      <Stack
                        direction="row"
                        alignItems="baseline"
                        justifyContent="space-between"
                        spacing={0.75}
                        sx={{ mt: "auto", pt: 0.5, minWidth: 0 }}
                      >
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                          {specs || t(p.project_type || "") || p.author || t("Нажмите для просмотра")}
                        </Typography>
                        {p.purchase_cost != null && (
                          <Typography
                            variant="caption"
                            className="tabular-nums"
                            sx={{ fontWeight: 600, flexShrink: 0, whiteSpace: "nowrap" }}
                          >
                            {money(p.purchase_cost)}
                          </Typography>
                        )}
                      </Stack>
                    </Box>
                  </CardActionArea>
                  <Stack direction="row" spacing={0.25} sx={{ px: 0.75, pb: 0.75 }} alignItems="center">
                    {pdfUrl && (
                      <IconButton
                        size="small"
                        aria-label={t("Открыть PDF")}
                        onClick={() => openExternal(apiUrl(pdfUrl))}
                      >
                        <OpenInNewIcon fontSize="small" />
                      </IconButton>
                    )}
                    <Box sx={{ flex: 1 }} />
                    <IconButton
                      size="small"
                      aria-label={t("Действия")}
                      onClick={(e) => setPatternMenu({ anchor: e.currentTarget, pattern: p })}
                    >
                      <MoreVertIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}

      <Menu
        anchorEl={patternMenu?.anchor || null}
        open={Boolean(patternMenu)}
        onClose={() => setPatternMenu(null)}
      >
        <MenuItem
          onClick={() => {
            const target = patternMenu?.pattern;
            setPatternMenu(null);
            if (target) openEdit(target);
          }}
        >
          <ListItemIcon>
            <EditOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("common.edit")}</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            const target = patternMenu?.pattern;
            setPatternMenu(null);
            if (!target) return;
            schedulePatternDelete({
              key: `pat:${target.id}`,
              message: t("Выкройка «{{name}}» в архиве", { name: target.name }),
              commit: async () => {
                await del(`/api/v1/patterns/${target.id}`);
                qc.invalidateQueries({ queryKey: ["patterns"] });
              },
            });
          }}
        >
          <ListItemIcon>
            <ArchiveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("orders.archive")}</ListItemText>
        </MenuItem>
      </Menu>

      <PatternFormSheet
        open={formOpen}
        editing={editing}
        onClose={() => setFormOpen(false)}
      />

      <PatternDetailSheet
        patternId={detailId}
        onClose={() => setDetailId(null)}
        onEdit={(pat) => openEdit(pat)}
      />
    </Stack>
  );
}

// Служебные комментарии сервера повторяют тип операции, в списке они лишние
const AUTO_COMMENTS = ["Поступление", "Резервирование", "Фактический расход"];

function HistoryTab() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["movements"], queryFn: () => get<AnyRec>("/api/v1/stock-movements?page_size=100") });
  const labels: Record<string, string> = {
    receipt: t("Поступление"),
    consumption: t("Списание на изделие"),
    reserve: t("Отложено"),
    release_reserve: t("Возврат отложенного"),
    adjustment: t("Корректировка"),
    damage: t("Списание порчи"),
    waste: t("Отходы"),
    return: t("Возврат"),
  };

  if (q.isPending) return <Skeleton variant="rectangular" height={180} sx={{ borderRadius: "16px" }} />;
  if (!q.data) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => void q.refetch()}>
            {t("common.retry")}
          </Button>
        }
      >
        {t("Ошибка загрузки")}
      </Alert>
    );
  }
  const items: AnyRec[] = q.data.items || [];

  if (!items.length) {
    return (
      <Card>
        <CardContent>
          <Typography variant="body2" color="text.secondary">
            {t("Операций пока нет")}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <List disablePadding>
        {items.map((mv, i) => (
          <ListItemButton
            key={mv.id}
            divider={i < items.length - 1}
            disabled={!mv.material_id}
            onClick={() => mv.material_id && void navigate({ to: "/materials/$id", params: { id: mv.material_id } })}
          >
            <ListItemText
              primary={
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {mv.material_name || t("Материал")}
                  </Typography>
                  <Chip size="small" label={labels[mv.type] || mv.type} />
                </Stack>
              }
              secondary={[
                dateRu(mv.created_at),
                mv.project_name || "",
                mv.comment && mv.comment !== labels[mv.type] && !AUTO_COMMENTS.includes(mv.comment) ? mv.comment : "",
              ]
                .filter(Boolean)
                .join(", ")}
            />
            <Box sx={{ textAlign: "right", flexShrink: 0, ml: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }} className="tabular-nums">
                {num(mv.qty)} {unitFor(mv.qty, mv.unit)}
              </Typography>
              {mv.unit_cost_snapshot != null && (
                <Typography variant="caption" color="text.secondary" className="tabular-nums">
                  {money(Math.abs(Number(mv.qty)) * Number(mv.unit_cost_snapshot), mv.currency)}
                </Typography>
              )}
            </Box>
          </ListItemButton>
        ))}
      </List>
    </Card>
  );
}

const isBigBackup = (status?: AnyRec) => (status?.media_used_bytes ?? 0) > 100 * 1024 * 1024;

async function downloadBackup(status?: AnyRec): Promise<boolean> {
  const big = isBigBackup(status);
  const ok = await downloadWithAuth("/api/v1/backup/export", "lapka-backup.zip", big);
  if (big) toast(i18n.t("Скачивание началось. Дождитесь, пока файл сохранится целиком"));
  return ok;
}

function ImportTodoDialog({ todo, onClose }: { todo: ImportTodo | null; onClose: () => void }) {
  const { t } = useTranslation();
  const lines = todo
    ? [
        todo.staff.length > 0 && t("Задайте новые пароли помощникам: {{names}}. До этого войти они не смогут.", { names: todo.staff.join(", ") }),
        todo.staff_taken.length > 0 && t("Логины уже заняты, заведите помощников под другими: {{names}}.", { names: todo.staff_taken.join(", ") }),
        todo.mcp.length > 0 && t("Подключите ИИ заново: {{names}}.", { names: todo.mcp.join(", ") }),
        todo.pinterest && t("Войдите в Pinterest снова, чтобы обновлялись закрытые доски."),
      ].filter((x): x is string => !!x)
    : [];
  return (
    <Dialog open={!!todo} onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="import-todo-title">
      <DialogTitle id="import-todo-title">{t("Копия восстановлена, осталось немного")}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {lines.map((line) => (
            <Typography key={line} variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {line}
            </Typography>
          ))}
          <Typography variant="body2" color="text.secondary">
            {t("Пароли и ключи в копию не попадают, чтобы через неё никто не вошёл в вашу мастерскую.")}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button variant="contained" onClick={onClose}>
          {t("Понятно")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DeleteAccountDialog({ open, onClose, onDeleted }: { open: boolean; onClose: () => void; onDeleted: () => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const status = useQuery({ queryKey: ["backup-status"], queryFn: () => get<AnyRec>("/api/v1/backup/status"), staleTime: 30_000 });
  const close = () => {
    if (busy) return;
    setPassword("");
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} maxWidth="xs" fullWidth aria-labelledby="delete-account-title">
      <Box
        component="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await post("/api/v1/auth/delete-account", { password });
            onDeleted();
          } catch {
            setBusy(false); // ошибку уже показал api()
          }
        }}
      >
        <DialogTitle id="delete-account-title">{t("Удалить аккаунт?")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} alignItems="flex-start">
            <Typography variant="body2">
              {t("Сразу и навсегда удалятся все ткани, изделия, заказы, клиенты, фото и входы помощников. Вернуть их будет нельзя, поэтому сначала скачайте копию.")}
            </Typography>
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadOutlinedIcon />}
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                await downloadBackup(status.data).finally(() => setSaving(false));
              }}
            >
              {t("Скачать копию")}
            </Button>
            <TextField
              label={t("settings.currentPassword")}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={close} color="inherit" disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="contained" color="error" disabled={busy || saving || !password}>
            {busy ? t("Удаление…") : t("Удалить навсегда")}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function SettingsTab({ onLogout, onDeleted }: { onLogout: () => void; onDeleted: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const { setMode, seed, setSeed } = useAppTheme();
  const keepAwake = useKeepAwake();
  const categories = useCategories();
  const stages = useStages();
  const storage = useStorageLocations();

  const s = me.data?.settings || {};
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [currency, setCurrencyVal] = useState<string | null>(null);
  const [rate, setRate] = useState<string | null>(null);
  const [workModeVal, setWorkModeVal] = useState<string | null>(null);
  const [themeVal, setThemeVal] = useState<string | null>(null);
  const [tz, setTz] = useState<string | null>(null);
  const [warnH, setWarnH] = useState<string | null>(null);
  const [typesText, setTypesText] = useState<string | null>(null);

  const [moreOpen, setMoreOpen] = useState(false);
  // После входа через Pinterest возвращаемся сюда же, раздел должен быть раскрыт
  const [pinterestReturned] = useState(() => new URLSearchParams(window.location.search).has("pinterest"));

  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const backupStatus = useQuery({
    queryKey: ["backup-status"],
    queryFn: () => get<AnyRec>("/api/v1/backup/status"),
    staleTime: 30_000,
  });

  const [newCat, setNewCat] = useState("");
  const [catParent, setCatParent] = useState("");
  const [newStage, setNewStage] = useState("");
  const [newLoc, setNewLoc] = useState("");
  const { isPending: isSettingPending, scheduleDelete: scheduleSettingDelete } = useUndoDelete();
  const visibleCats = (categories.data || []).filter((c: AnyRec) => !isSettingPending(`category:${c.id}`));
  const visibleStages = (stages.data || []).filter((st: AnyRec) => !isSettingPending(`stage:${st.id}`));
  const visibleStorage = (storage.data || []).filter((l: AnyRec) => !isSettingPending(`storage:${l.id}`));
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem("swatch.backup.lastExportedAt");
    } catch {
      return null;
    }
  });
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const trashSummary = useQuery({
    queryKey: ["trash"],
    queryFn: () => get<{ items: AnyRec[]; total: number; counts: Record<string, number> }>("/api/v1/trash"),
    staleTime: 30_000,
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["me"] });
    qc.invalidateQueries({ queryKey: ["categories"] });
    qc.invalidateQueries({ queryKey: ["work-stages"] });
    qc.invalidateQueries({ queryKey: ["storage"] });
  };

  const [importing, setImporting] = useState(false);
  const [importTodo, setImportTodo] = useState<ImportTodo | null>(null);
  useWakeLock(importing);
  const doImport = async (file: File) => {
    setImporting(true);
    try {
      const todo = await importBackup(file);
      if (todo.staff.length || todo.staff_taken.length || todo.mcp.length || todo.pinterest) setImportTodo(todo);
      else toast(t("Резервная копия импортирована"));
    } catch {
      /* ошибку уже показал importBackup */
    } finally {
      setImporting(false);
      await qc.invalidateQueries();
    }
  };

  const activeCurrency = currency ?? s.currency ?? "KZT";
  const curSym = currencySymbol();

  // Автокопия раз в сутки: старше трёх дней считаем остановившейся и снова просим копию на устройство
  const autoAt: string | undefined = backupStatus.data?.last_auto_backup_at;
  const autoFresh = !!autoAt && Date.now() - new Date(autoAt).getTime() < 3 * 86_400_000;
  const autoLine = autoAt
    ? t(backupStatus.data?.offsite_backup_enabled ? "settings.autoBackupWithS3At" : "settings.autoBackupAt", { date: dateRu(autoAt) })
    : `${t("Автокопия:")} ${
        backupStatus.data?.auto_backup_enabled
          ? t("включена на сервере (база и фото, раз в сутки); первой копии на сервере пока нет.")
          : t("не подключена на сервере — сохраняйте копию кнопкой выше.")
      }`;
  const deviceLine = lastBackupAt
    ? `${t("Последняя копия:")} ${dateRu(lastBackupAt)} (${relativeDaysLabel(lastBackupAt)})`
    : t("Копии на устройстве ещё нет — сохраняйте раз в неделю для защиты от сбоя сервера.");

  return (
    <Stack spacing={2}>
      <Card>
        <CardContent>
          <Typography variant="h3" sx={{ mb: 2 }}>
            {t("Профиль и деньги")}
          </Typography>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t("Имя")}
                value={displayName ?? me.data?.display_name ?? ""}
                onChange={(e) => setDisplayName(e.target.value)}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t("settings.email")}
                type="email"
                value={email ?? me.data?.email ?? ""}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <FormControl fullWidth>
                <InputLabel id="set-currency-label">{t("Основная валюта")}</InputLabel>
                <Select
                  labelId="set-currency-label"
                  label={t("Основная валюта")}
                  value={activeCurrency}
                  onChange={(e) => {
                    const next = String(e.target.value);
                    setCurrencyVal(next);
                  }}
                >
                  {[
                    ["KZT", t("KZT — Тенге (₸)")],
                    ["RUB", t("RUB — Рубль (₽)")],
                    ["USD", t("USD — Доллар ($)")],
                    ["EUR", t("EUR — Евро (€)")],
                    ["UZS", t("UZS — Сум")],
                    ["KGS", t("KGS — Сом")],
                  ].map(([c, label]) => (
                    <MenuItem key={c} value={c}>
                      {label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t("Почасовая ставка по умолчанию, {{currency}}/ч", { currency: curSym })}
                value={rate ?? (s.hourly_rate ?? "")}
                onChange={(e) => setRate(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <FormControl fullWidth>
                <InputLabel id="set-workmode-label">{t("Режим работы")}</InputLabel>
                <Select
                  labelId="set-workmode-label"
                  label={t("Режим работы")}
                  value={workModeVal ?? s.work_mode ?? "both"}
                  onChange={(e) => setWorkModeVal(String(e.target.value))}
                >
                  <MenuItem value="self">{t("onboarding.modeSelf")}</MenuItem>
                  <MenuItem value="orders">{t("onboarding.modeOrders")}</MenuItem>
                  <MenuItem value="both">{t("onboarding.modeBoth")}</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <FormControl fullWidth>
                <InputLabel id="set-theme-label">{t("Тема")}</InputLabel>
                <Select
                  labelId="set-theme-label"
                  label={t("Тема")}
                  value={themeVal ?? s.theme ?? "system"}
                  onChange={(e) => {
                    const next = String(e.target.value) as ThemeMode;
                    setThemeVal(next);
                    // Мгновенный предпросмотр темы сразу при выборе!
                    setMode(next);
                  }}
                >
                  <MenuItem value="light">{t("Светлая")}</MenuItem>
                  <MenuItem value="dark">{t("Тёмная")}</MenuItem>
                  <MenuItem value="system">{t("Системная")}</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            {wakeLockSupported() && (
              <Grid size={{ xs: 12 }}>
                <FormControlLabel
                  sx={{ ml: -1 }}
                  control={<Switch checked={keepAwake} onChange={(e) => setKeepAwake(e.target.checked)} />}
                  label={t("Не гасить экран, пока идёт таймер")}
                />
                <Typography variant="body2" color="text.secondary">
                  {t("Только на этом устройстве. Батарея садится быстрее")}
                </Typography>
              </Grid>
            )}
            <Grid size={{ xs: 12, sm: 6 }}>
              <FormControl fullWidth>
                <InputLabel id="set-lang-label">{t("settings.language")}</InputLabel>
                <Select
                  labelId="set-lang-label"
                  label={t("settings.language")}
                  value={i18n.language.startsWith("ru") ? "ru" : "en"}
                  onChange={(e) => changeLanguage(String(e.target.value))}
                >
                  <MenuItem value="ru">Русский</MenuItem>
                  <MenuItem value="en">English</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 12 }}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t("Основной цвет темы")}
              </Typography>
              <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap alignItems="center">
                {SEED_PRESETS.map((p) => {
                  const active = seed.toLowerCase() === p.hex.toLowerCase();
                  return (
                    <Box
                      key={p.hex}
                      component="button"
                      type="button"
                      aria-label={t(p.name)}
                      title={t(p.name)}
                      onClick={() => setSeed(p.hex)}
                      sx={{
                        width: 36,
                        height: 36,
                        borderRadius: "50%",
                        border: 0,
                        bgcolor: p.hex,
                        cursor: "pointer",
                        outline: active ? `2px solid ${theme.palette.text.primary}` : "none",
                        outlineOffset: 2,
                      }}
                    />
                  );
                })}
                <Box sx={{ position: "relative", width: 36, height: 36 }}>
                  <Box
                    component="input"
                    type="color"
                    className="color-dot"
                    value={seed}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSeed(e.target.value)}
                    aria-label={t("Свой цвет")}
                    sx={{
                      width: 36,
                      height: 36,
                      borderRadius: "50%",
                      cursor: "pointer",
                      border: `1px solid ${theme.md3.outlineVariant}`,
                    }}
                  />
                  <PaletteOutlinedIcon
                    sx={{ position: "absolute", inset: 0, m: "auto", fontSize: 18, color: "common.white", pointerEvents: "none" }}
                  />
                </Box>
              </Stack>
            </Grid>
          </Grid>
          <DetailsToggle label={t("Дополнительно")} open={moreOpen} onToggle={() => setMoreOpen((v) => !v)}>
            <Grid container spacing={2} sx={{ pt: 1 }}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t("Часовой пояс")}
                value={tz ?? s.timezone ?? "Asia/Almaty"}
                onChange={(e) => setTz(e.target.value)}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t("Предупреждать о сессии длиннее, часов")}
                value={warnH ?? (s.long_session_warn_hours ?? 8)}
                onChange={(e) => setWarnH(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "numeric" } }}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <TextField
                label={t("Типы изделий (каждый с новой строки)")}
                multiline
                rows={4}
                value={typesText ?? (s.project_types || []).map((x: string) => t(x)).join("\n")}
                onChange={(e) => setTypesText(e.target.value)}
                fullWidth
              />
            </Grid>
            </Grid>
          </DetailsToggle>

          <Stack direction="row" spacing={1.25} justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ mt: 2.5 }}>
            <Button
              variant="text"
              onClick={() => window.dispatchEvent(new Event("swatch-show-onboarding"))}
              sx={{ whiteSpace: "nowrap" }}
            >
              {t("onboarding.showAgain")}
            </Button>
            <Button
              variant="contained"
              sx={{ whiteSpace: "nowrap" }}
              onClick={async () => {
                if (badNumber(rate, warnH)) return;
                try {
                  await patch("/api/v1/settings", {
                    display_name: displayName ?? me.data?.display_name ?? "",
                    email: email === null ? (me.data?.email ?? null) : email.trim() || "",
                    currency: activeCurrency.slice(0, 8),
                    timezone: tz ?? s.timezone,
                    hourly_rate: rate === null ? s.hourly_rate : !String(rate).trim() ? null : String(parseDecimal(rate)),
                    work_mode: workModeVal ?? s.work_mode ?? "both",
                    theme: themeVal ?? s.theme,
                    long_session_warn_hours: parseDecimal(warnH) ?? s.long_session_warn_hours,
                    project_types:
                      typesText === null
                        ? s.project_types
                        : typesText
                            .split("\n")
                            .map((x) => x.trim())
                            .filter(Boolean)
                            // Переведённые стандартные типы храним под прежним именем: на нём держатся изделия
                            .map((x) => (s.project_types || []).find((o: string) => t(o) === x) ?? x),
                    length_unit: s.length_unit,
                    width_unit: s.width_unit,
                  });
                  invalidateAll();
                  toast(t("Настройки сохранены"));
                } catch (e) {
                  toastError(e, t("common.error"));
                }
              }}
            >
              {t("Сохранить настройки")}
            </Button>
          </Stack>
        </CardContent>
      </Card>

      {/* Карточка доверия и резервной копии */}
      <Card>
        <CardContent>
          <Typography variant="h3" sx={{ mb: 1 }}>
            {t("Данные и резервная копия")}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mb: 2 }}>
            {autoFresh || lastBackupAt ? (
              <CheckCircleOutlineIcon fontSize="small" sx={{ color: theme.md3.success, flexShrink: 0 }} />
            ) : (
              <InfoOutlinedIcon fontSize="small" color="primary" sx={{ flexShrink: 0 }} />
            )}
            <Typography variant="body2">{autoFresh ? autoLine : deviceLine}</Typography>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<ShareOutlinedIcon />}
                sx={{ whiteSpace: "nowrap" }}
                onClick={async () => {
                  if (isBigBackup(backupStatus.data)) return void downloadBackup(backupStatus.data);
                  const res = await shareOrDownloadBackup("/api/v1/backup/export", "lapka-backup.zip", true);
                  if (res === "shared" || res === "downloaded") {
                    const iso = new Date().toISOString();
                    setLastBackupAt(iso);
                    try {
                      localStorage.setItem("swatch.backup.lastExportedAt", iso);
                    } catch {
                      /* noop */
                    }
                    toast(res === "shared" ? t("Копия отправлена") : t("Резервная копия скачана (данные и фото)"));
                  }
                }}
              >
                {t("Отправить")}
              </Button>
            )}
            <Button
              variant="contained"
              size="small"
              startIcon={<DownloadOutlinedIcon />}
              sx={{ whiteSpace: "nowrap" }}
              onClick={async () => {
                const ok = await downloadBackup(backupStatus.data);
                if (ok) {
                  const iso = new Date().toISOString();
                  setLastBackupAt(iso);
                  try {
                    localStorage.setItem("swatch.backup.lastExportedAt", iso);
                  } catch {
                    /* noop */
                  }
                  if (!isBigBackup(backupStatus.data)) toast(t("Резервная копия скачана (данные и фото)"));
                }
              }}
            >
              {t("Скачать копию")}
            </Button>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1, ml: -1 }}>
            <Button
              variant="text"
              size="small"
              startIcon={<RestoreFromTrashOutlinedIcon />}
              onClick={() => setTrashOpen(true)}
              sx={{ whiteSpace: "nowrap", minHeight: 40 }}
            >
              {t("Корзина")}{trashSummary.data?.total ? ` (${trashSummary.data.total})` : ""}
            </Button>
            <Button component="label" disabled={importing} variant="text" size="small" startIcon={<FileUploadOutlinedIcon />} sx={{ whiteSpace: "nowrap", minHeight: 40 }}>
              {t("Импортировать")}
              <input
                type="file"
                accept=".zip,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void doImport(f);
                  e.target.value = "";
                }}
              />
            </Button>
          </Stack>
          {backupStatus.data?.import_pending && !importing && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t("Загрузка копии не закончена. Выберите тот же файл ещё раз, и она продолжится.")}
            </Typography>
          )}
          <ImportTodoDialog todo={importTodo} onClose={() => setImportTodo(null)} />
          <DetailsToggle label={t("Как хранятся данные")} open={showTechDetails} onToggle={() => setShowTechDetails((v) => !v)}>
            <Stack spacing={1}>
              {[
                [t("Хранение:"), String(backupStatus.data?.storage_engine || "").toLowerCase().includes("postgres")
                  ? t("settings.storagePlainPostgres")
                  : t("settings.storagePlain")],
                [t("Удаление:"), t("всё уходит в «Корзину» — отмена за 5 сек. или восстановление позже.")],
                [t("Без сети:"), t("settings.offlineQueueDesc")],
                [t("Копия:"), t("один файл с записями и фото; импорт не стирает.")],
                ...(backupStatus.data?.media_quota_bytes
                  ? [[t("Фото и файлы:"), t("занято {{used}} из {{total}} МБ.", {
                      used: Math.ceil(backupStatus.data.media_used_bytes / 1048576),
                      total: Math.round(backupStatus.data.media_quota_bytes / 1048576),
                    })]]
                  : []),
                ["", autoLine],
                ...(autoFresh ? [["", deviceLine]] : []),
              ].map(([label, text]) => (
                <Typography key={text} variant="caption" color="text.secondary">
                  {label && <Box component="span" sx={{ fontWeight: 500, color: "text.primary" }}>{label} </Box>}
                  {text}
                </Typography>
              ))}
              <Typography variant="caption" color="text.secondary">
                {backupStatus.data
                  ? t("settings.storageTechLive", {
                      engine:
                        backupStatus.data.storage_engine === "postgresql"
                          ? "PostgreSQL"
                          : "SQLite WAL (synchronous=FULL)",
                      media: backupStatus.data.media_dir || "/data/media",
                      count: backupStatus.data.backup_count ?? 0,
                      last: autoAt ? dateRu(autoAt) : t("settings.autoBackupNone"),
                    })
                  : t("SQLite WAL, synchronous=FULL (полная запись коммитов), резервная копия ZIP (JSON-таблицы + оригинальные WebP/PDF).")}
              </Typography>
            </Stack>
          </DetailsToggle>
        </CardContent>
      </Card>
      <TrashSheet open={trashOpen} onClose={() => setTrashOpen(false)} />

      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Stack direction="row" spacing={1} alignItems="center">
            <LockOutlinedIcon fontSize="small" color="action" />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {t("settings.securityTitle")}
            </Typography>
          </Stack>
        </AccordionSummary>
        <AccordionDetails>
          <Box
            component="form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!curPw || newPw.length < 8) {
                toast(t("login.passwordMin"), "error");
                return;
              }
              if (newPw !== confirmPw) {
                toast(t("login.passwordMismatch"), "error");
                return;
              }
              setPwBusy(true);
              try {
                await post("/api/v1/auth/change-password", {
                  current_password: curPw,
                  new_password: newPw,
                });
                setCurPw("");
                setNewPw("");
                setConfirmPw("");
                toast(t("settings.passwordChanged"));
              } catch (err) {
                toastError(err, t("common.error"));
              } finally {
                setPwBusy(false);
              }
            }}
            noValidate
          >
            <Stack spacing={2}>
              <TextField
                label={t("settings.currentPassword")}
                type="password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                autoComplete="current-password"
                fullWidth
              />
              <TextField
                label={t("settings.newPassword")}
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                helperText={t("login.passwordMin")}
                autoComplete="new-password"
                fullWidth
              />
              <TextField
                label={t("settings.confirmNewPassword")}
                type="password"
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                autoComplete="new-password"
                fullWidth
              />
              <Stack direction="row" justifyContent="flex-end">
                <Button type="submit" variant="contained" disabled={pwBusy || !curPw || !newPw || !confirmPw}>
                  {pwBusy ? t("Сохранение…") : t("settings.changePassword")}
                </Button>
              </Stack>
            </Stack>
          </Box>
          <Divider sx={{ my: 2 }} />
          <Button color="error" startIcon={<DeleteOutlineIcon />} onClick={() => setDeleteOpen(true)} sx={{ ml: -1 }}>
            {t("Удалить аккаунт")}
          </Button>
          <DeleteAccountDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} onDeleted={onDeleted} />
        </AccordionDetails>
      </Accordion>

      <Accordion slotProps={{ transition: { unmountOnExit: true } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Помощники")}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <StaffPanel />
        </AccordionDetails>
      </Accordion>

      {/* Справочники свёрнуты в чистые аккордеоны, категории в порядке дерева! */}
      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Категории")} ({(categories.data || []).length})
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <List disablePadding sx={{ mb: 2 }}>
            {visibleCats.map((c: AnyRec, i: number) => (
              <ListItem
                key={c.id}
                divider={i < visibleCats.length - 1}
                disableGutters
                sx={{ pl: c.parent_id ? 3 : 0 }}
                secondaryAction={
                  <IconButton
                    size="small"
                    color="default"
                    aria-label={t("Удалить категорию {{name}}", { name: t(c.name) })}
                    onClick={() =>
                      scheduleSettingDelete({
                        key: `category:${c.id}`,
                        message: t("«{{name}}» удалено", { name: t(c.name) }),
                        commit: async () => {
                          await del(`/api/v1/categories/${c.id}`);
                          invalidateAll();
                        },
                      })
                    }
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                }
              >
                <ListItemText
                  primary={t(c.name)}
                  slotProps={{
                    primary: {
                      sx: { fontWeight: c.parent_id ? 400 : 600, color: c.parent_id ? "text.secondary" : "text.primary" },
                    },
                  }}
                />
              </ListItem>
            ))}
          </List>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <TextField size="small" label={t("Новая категория")} value={newCat} onChange={(e) => setNewCat(e.target.value)} fullWidth />
            <FormControl size="small" sx={{ minWidth: 230 }}>
              <InputLabel>{t("Родительская категория")}</InputLabel>
              <Select label={t("Родительская категория")} value={catParent} onChange={(e) => setCatParent(String(e.target.value))}>
                <MenuItem value="">{t("Верхний уровень")}</MenuItem>
                {(categories.data || [])
                  .filter((c: AnyRec) => !c.parent_id)
                  .map((c: AnyRec) => (
                    <MenuItem key={c.id} value={c.id}>
                      {t(c.name)}
                    </MenuItem>
                  ))}
              </Select>
            </FormControl>
            <Button
              variant="contained"
              disabled={!newCat.trim()}
              onClick={async () => {
                await post("/api/v1/categories", { name: newCat.trim(), parent_id: catParent || null });
                setNewCat("");
                setCatParent("");
                invalidateAll();
              }}
            >
              {t("Добавить")}
            </Button>
          </Stack>
        </AccordionDetails>
      </Accordion>

      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Этапы работы")} ({(stages.data || []).length})
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <List disablePadding sx={{ mb: 2 }}>
            {visibleStages.map((st: AnyRec, i: number) => (
              <ListItem
                key={st.id}
                divider={i < visibleStages.length - 1}
                disableGutters
                secondaryAction={
                  <IconButton
                    size="small"
                    color="default"
                    aria-label={t("Удалить этап {{name}}", { name: t(st.name) })}
                    onClick={() =>
                      scheduleSettingDelete({
                        key: `stage:${st.id}`,
                        message: t("«{{name}}» удалено", { name: t(st.name) }),
                        commit: async () => {
                          await del(`/api/v1/work-stages/${st.id}`);
                          invalidateAll();
                        },
                      })
                    }
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                }
              >
                <ListItemText primary={t(st.name)} />
              </ListItem>
            ))}
          </List>
          <Stack direction="row" spacing={1}>
            <TextField size="small" label={t("Новый этап")} value={newStage} onChange={(e) => setNewStage(e.target.value)} fullWidth />
            <Button
              variant="contained"
              disabled={!newStage.trim()}
              onClick={async () => {
                await post("/api/v1/work-stages", { name: newStage.trim() });
                setNewStage("");
                invalidateAll();
              }}
            >
              {t("Добавить")}
            </Button>
          </Stack>
        </AccordionDetails>
      </Accordion>

      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Места хранения")} ({(storage.data || []).length})
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <List disablePadding sx={{ mb: 2 }}>
            {visibleStorage.map((l: AnyRec, i: number) => (
              <ListItem
                key={l.id}
                divider={i < visibleStorage.length - 1}
                disableGutters
                secondaryAction={
                  <IconButton
                    size="small"
                    color="default"
                    aria-label={t("Удалить место хранения {{name}}", { name: t(l.name) })}
                    onClick={() =>
                      scheduleSettingDelete({
                        key: `storage:${l.id}`,
                        message: t("«{{name}}» удалено", { name: t(l.name) }),
                        commit: async () => {
                          await del(`/api/v1/storage-locations/${l.id}`);
                          invalidateAll();
                        },
                      })
                    }
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                }
              >
                <ListItemText primary={t(l.name)} />
              </ListItem>
            ))}
          </List>
          <Stack direction="row" spacing={1}>
            <TextField size="small" label={t("Новое место хранения")} value={newLoc} onChange={(e) => setNewLoc(e.target.value)} fullWidth />
            <Button
              variant="contained"
              disabled={!newLoc.trim()}
              onClick={async () => {
                await post("/api/v1/storage-locations", { name: newLoc.trim() });
                setNewLoc("");
                invalidateAll();
                toast(t("Место хранения добавлено"));
              }}
            >
              {t("Добавить")}
            </Button>
          </Stack>
        </AccordionDetails>
      </Accordion>

      <Typography variant="overline" color="text.secondary" sx={{ pt: 1, px: 0.5, letterSpacing: "0.08em" }}>
        {t("Интеграции и экспорт")}
      </Typography>

      <Accordion defaultExpanded={pinterestReturned} slotProps={{ transition: { unmountOnExit: true } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Интеграция с Pinterest")}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <PinterestIntegrationPanel
            returnTo="/profile?tab=settings"
            onOpenCollection={(cid) => void navigate({ to: "/collections/$id", params: { id: cid } })}
          />
        </AccordionDetails>
      </Accordion>

      <Accordion slotProps={{ transition: { unmountOnExit: true } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Подключение ИИ (Claude / MCP)")}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <McpIntegrationPanel />
        </AccordionDetails>
      </Accordion>

      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t("Экспорт таблиц (CSV)")}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
            <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={() => void downloadWithAuth("/api/v1/export/orders.csv", "orders.csv")}>
              {t("Заказы")}
            </Button>
            <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={() => void downloadWithAuth("/api/v1/export/payments.csv", "payments.csv")}>
              {t("Оплаты")}
            </Button>
            <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={() => void downloadWithAuth("/api/v1/export/materials.csv", "materials.csv")}>
              {t("Материалы")}
            </Button>
            <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={() => void downloadWithAuth("/api/v1/export/stock-movements.csv", "stock-movements.csv")}>
              {t("Операции склада")}
            </Button>
            <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={() => void downloadWithAuth("/api/v1/export/projects.csv", "projects.csv")}>
              {t("Изделия")}
            </Button>
          </Stack>
        </AccordionDetails>
      </Accordion>

      <Button variant="outlined" startIcon={<LogoutOutlinedIcon />} onClick={onLogout} sx={{ alignSelf: "center" }}>
        {t("Выйти")}
      </Button>
    </Stack>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: string; fromProject?: string };
  const me = useMe();
  const staff = useIsStaff();

  const validTab = (v?: string) => {
    const idx = TABS.findIndex(([k]) => k === v);
    return idx >= 0 ? idx : 0;
  };
  const [tabIdx, setTabIdx] = useState<number>(() => validTab(search.tab));

  useEffect(() => {
    if (search.tab) setTabIdx(validTab(search.tab));
  }, [search.tab]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pinState = params.get("pinterest");
    if (!pinState) return;
    if (pinState === "connected") {
      toast(t("Аккаунт Pinterest подключён"));
      void queryClient.invalidateQueries({ queryKey: ["pinterest-status"] });
      void queryClient.invalidateQueries({ queryKey: ["pinterest-boards"] });
    } else if (pinState === "cancelled") {
      toast(t("Подключение Pinterest отменено"));
    } else {
      toast(t("Не удалось подключить Pinterest"), "error");
    }
    params.delete("pinterest");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, [t]);

  const leave = () => {
    void clearMediaCaches();
    clearDrafts().catch(() => {});
    clearKeys();
    queryClient.clear();
    void navigate({ to: "/login" });
  };
  const logout = useMutation({
    mutationFn: () => api("/api/v1/auth/logout", { method: "POST" }),
    onSuccess: leave,
  });

  const activeKey = TABS[tabIdx]?.[0] || "stats";

  if (staff) {
    return (
      <Stack spacing={2.5} sx={{ maxWidth: 480 }}>
        <Box>
          <Typography variant="h1">{t("Профиль")}</Typography>
          <Typography variant="body2" color="text.secondary">
            {me.data?.display_name || me.data?.username}
          </Typography>
        </Box>
        <Typography variant="body2">{t("Вам открыты заказы, клиенты и приём оплаты. Остальное, в том числе новый пароль, у владельца мастерской.")}</Typography>
        <FormControl fullWidth>
          <InputLabel id="staff-lang-label">{t("settings.language")}</InputLabel>
          <Select
            labelId="staff-lang-label"
            label={t("settings.language")}
            value={i18n.language.startsWith("ru") ? "ru" : "en"}
            onChange={(e) => changeLanguage(String(e.target.value))}
          >
            <MenuItem value="ru">Русский</MenuItem>
            <MenuItem value="en">English</MenuItem>
          </Select>
        </FormControl>
        <Button variant="outlined" startIcon={<LogoutOutlinedIcon />} onClick={() => logout.mutate()} sx={{ alignSelf: "flex-start" }}>
          {t("Выйти")}
        </Button>
      </Stack>
    );
  }

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5} sx={{ mb: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h1">{t("Профиль")}</Typography>
          <Typography variant="body2" className="tabular-nums" color="text.secondary" noWrap>
            {me.data?.display_name || me.data?.username || t("Владелец мастерской")}
            {me.data?.settings?.hourly_rate ? `, ${t("ставка")} ${money(me.data.settings.hourly_rate)}${t("/ч")}` : ""}
          </Typography>
        </Box>
      </Stack>

      <Tabs
        value={tabIdx}
        onChange={(_e, next) => setTabIdx(next)}
        variant="fullWidth"
        aria-label={t("Разделы профиля")}
        sx={{
          mb: 2.5,
          "& .MuiTab-root": {
            px: { xs: 0.5, sm: 2 },
            fontSize: { xs: "0.75rem", sm: "0.875rem" },
          },
        }}
      >
        {TABS.map(([k, label]) => (
          <Tab key={k} label={t(label)} />
        ))}
      </Tabs>

      {activeKey === "stats" && <StatsTab onOpenShopping={() => setTabIdx(validTab("shopping"))} />}
      {activeKey === "shopping" && <ShoppingTab fromProject={search.fromProject} />}
      {activeKey === "patterns" && <PatternsTab />}
      {activeKey === "history" && <HistoryTab />}
      {activeKey === "settings" && <SettingsTab onLogout={() => logout.mutate()} onDeleted={leave} />}
    </Box>
  );
}
