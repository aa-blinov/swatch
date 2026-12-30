import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PauseIcon from "@mui/icons-material/Pause";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import SearchIcon from "@mui/icons-material/Search";
import StarIcon from "@mui/icons-material/Star";
import StopIcon from "@mui/icons-material/Stop";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import InputLabel from "@mui/material/InputLabel";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "../../lib/i18n";

import { MobileBottomBar } from "../../components/MobileBottomBar";
import { PatternFormSheet } from "../patterns/PatternFormSheet";

import { Lightbox } from "../../components/Lightbox";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { SwipeToDeleteCard } from "../../components/SwipeToDeleteCard";
import { del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { currencySymbol } from "../../lib/currency";
import { formatEditableDecimal, mmToCm, parseDecimal } from "../../lib/decimal";
import {
  ALLOWED_PROJECT_TRANSITIONS,
  ORDER_STATUSES,
  PROJECT_STATUSES,
  UNITS,
  clock,
  dateRu,
  durationRu,
  money,
  num,
} from "../../lib/format";
import { toast, toastError, useMe, useStages } from "../../lib/hooks";
import { mutateOfflineSafe } from "../../lib/offline";
import { preloadImage } from "../../lib/imagePreload";
import { useUndoDelete } from "../../lib/useUndoDelete";
import { apiUrl, openExternal } from "../../platform";
import { useActiveSession, useNowTicking } from "../timer/useTimer";

const SESSION_STATUS: Record<string, string> = {
  completed: "Завершено",
  running: "В работе",
  paused: "Пауза",
};

function AddMaterialDialog({
  projectId,
  open,
  onClose,
  projectCompleted = false,
  existingMaterialIds = [],
}: {
  projectId: string;
  open: boolean;
  onClose: () => void;
  projectCompleted?: boolean;
  existingMaterialIds?: string[];
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const curSym = currencySymbol();

  const catalog = useQuery({
    queryKey: ["materials-picker-all"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=200"),
    enabled: open,
  });

  const [mode, setMode] = useState<"catalog" | "temp">("catalog");
  const [selected, setSelected] = useState<AnyRec | null>(null);
  const [pickerQ, setPickerQ] = useState("");
  const [onlyStock, setOnlyStock] = useState(false);
  const [qty, setQty] = useState("");
  const [reserve, setReserve] = useState(true);
  const [tempName, setTempName] = useState("");
  const [tempCost, setTempCost] = useState("");
  const [tempUnit, setTempUnit] = useState("m");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const existingSet = useMemo(() => new Set(existingMaterialIds.map(String)), [existingMaterialIds]);

  const reset = () => {
    setSelected(null);
    setQty("");
    setTempName("");
    setTempCost("");
    setPickerQ("");
    setReserve(true);
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["project", projectId] });
    qc.invalidateQueries({ queryKey: ["projects"] });
    qc.invalidateQueries({ queryKey: ["shopping"] });
    qc.invalidateQueries({ queryKey: ["materials"] });
    qc.invalidateQueries({ queryKey: ["materials-picker-all"] });
    qc.invalidateQueries({ queryKey: ["orders"] });
    qc.invalidateQueries({ queryKey: ["analytics"] });
  };

  const filteredItems = useMemo(() => {
    const list = ((catalog.data?.items || []) as AnyRec[]).slice();
    const needle = pickerQ.trim().toLocaleLowerCase();
    return list
      .filter((m) => {
        if (onlyStock && Number(m.free_qty || 0) <= 0) return false;
        if (!needle) return true;
        return [m.name, ...(m.colors || []), ...(m.tags || [])].join(" ").toLocaleLowerCase().includes(needle);
      })
      .sort((a, b) => {
        const aIn = Number(a.free_qty || 0) > 0 ? 0 : 1;
        const bIn = Number(b.free_qty || 0) > 0 ? 0 : 1;
        if (aIn !== bIn) return aIn - bIn;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
  }, [catalog.data, pickerQ, onlyStock]);

  const noFreeStock = !!selected && Number(selected.free_qty || 0) <= 0;

  return (
    <ResponsiveSheet
      open={open}
      onClose={() => {
        onClose();
        reset();
      }}
      title={t("Добавить материал")}
    >
      <Stack spacing={2}>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          value={mode}
          onChange={(_e, next) => {
            if (next) setMode(next);
          }}
        >
          <ToggleButton value="catalog">{t("Из каталога")}</ToggleButton>
          <ToggleButton value="temp">{t("Пока нет в каталоге")}</ToggleButton>
        </ToggleButtonGroup>

        {mode === "catalog" ? (
          !selected ? (
            <Stack spacing={1.5}>
              <TextField
                size="small"
                placeholder={t("Поиск материала…")}
                value={pickerQ}
                onChange={(e) => setPickerQ(e.target.value)}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon fontSize="small" color="action" />
                      </InputAdornment>
                    ),
                  },
                }}
              />
              <Chip
                label={t("Только в наличии")}
                clickable
                color={onlyStock ? "primary" : "default"}
                variant={onlyStock ? "filled" : "outlined"}
                onClick={() => setOnlyStock((v) => !v)}
                sx={{ alignSelf: "flex-start" }}
              />
              <Grid container spacing={1} sx={{ maxHeight: "48dvh", overflowY: "auto" }}>
                {filteredItems.map((m) => {
                  const empty = Number(m.free_qty || 0) <= 0;
                  const alreadyIn = existingSet.has(String(m.id));
                  return (
                    <Grid key={m.id} size={{ xs: 4 }}>
                      <Card sx={{ height: "100%", opacity: alreadyIn ? 0.6 : 1 }}>
                        <CardActionArea
                          disabled={alreadyIn}
                          onClick={() => {
                            if (alreadyIn) return;
                            setSelected(m);
                            setReserve(Number(m.free_qty || 0) > 0);
                          }}
                        >
                          <Box sx={{ position: "relative" }}>
                            <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="4 / 5" />
                            {alreadyIn ? (
                              <Chip
                                size="small"
                                label={t("Уже в изделии")}
                                sx={{
                                  position: "absolute",
                                  top: 4,
                                  left: 4,
                                  height: 20,
                                  fontSize: "0.625rem",
                                  fontWeight: 600,
                                  bgcolor: theme.md3.primaryContainer,
                                  color: theme.md3.onPrimaryContainer,
                                }}
                              />
                            ) : empty ? (
                              <Chip
                                size="small"
                                label={t("нет в наличии")}
                                sx={{
                                  position: "absolute",
                                  top: 4,
                                  left: 4,
                                  height: 20,
                                  fontSize: "0.65rem",
                                  bgcolor: theme.md3.errorContainer,
                                  color: theme.md3.onErrorContainer,
                                }}
                              />
                            ) : null}
                          </Box>
                          <Box sx={{ p: 0.75 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, display: "block" }} noWrap>
                              {m.name}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" noWrap>
                              {num(m.free_qty)} {UNITS[m.base_unit] || m.base_unit}
                            </Typography>
                          </Box>
                        </CardActionArea>
                      </Card>
                    </Grid>
                  );
                })}
                {filteredItems.length === 0 && (
                  <Grid size={{ xs: 12 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 3 }}>
                      {t("Ничего не найдено")}
                    </Typography>
                  </Grid>
                )}
              </Grid>
            </Stack>
          ) : (
            <Stack spacing={2}>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {selected.name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("Фактически:")} {num(selected.actual_qty)} {UNITS[selected.base_unit]} - {t("свободно:")}{" "}
                  {num(selected.free_qty)} {UNITS[selected.base_unit]}
                  {selected.unit_cost ? ` - ${money(selected.unit_cost)}/${UNITS[selected.base_unit]}` : ""}
                </Typography>
              </Box>
              <TextField
                label={t("Нужное количество, {{unit}}", { unit: UNITS[selected.base_unit] || selected.base_unit })}
                placeholder={t("Например, 2,2")}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              {noFreeStock && (
                <Alert severity="warning">
                  {t("Нет свободного остатка — позиция попадёт в список покупок как дефицит")}
                </Alert>
              )}
              <FormControlLabel
                control={
                  <Checkbox
                    checked={reserve && !noFreeStock}
                    disabled={noFreeStock}
                    onChange={(e) => setReserve(e.target.checked)}
                  />
                }
                label={projectCompleted ? t("Сразу списать со склада в расход") : t("Зарезервировать под это изделие")}
              />
              <Stack direction="row" spacing={1.25}>
                <Button variant="outlined" fullWidth onClick={() => setSelected(null)}>
                  {t("Выбрать другой")}
                </Button>
                <Button
                  variant="contained"
                  fullWidth
                  disabled={submitting || !parseDecimal(qty)}
                  onClick={async () => {
                    if (submittingRef.current) return;
                    const qVal = parseDecimal(qty);
                    if (qVal === null || qVal <= 0) return;
                    submittingRef.current = true;
                    setSubmitting(true);
                    try {
                      const pm = await post<AnyRec>(`/api/v1/projects/${projectId}/materials`, {
                        material_id: selected.id,
                        planned_qty: String(qVal),
                        unit: selected.base_unit,
                        planned_unit_cost: selected.unit_cost || null,
                      });
                      if (reserve && Number(selected.free_qty || 0) > 0) {
                        const takeQty = Math.min(qVal, Number(selected.free_qty));
                        if (projectCompleted) {
                          await post(`/api/v1/projects/${projectId}/consumptions`, {
                            material_id: selected.id,
                            project_material_id: pm.id,
                            actual_qty: String(takeQty),
                            unit: selected.base_unit,
                            idempotency_key: crypto.randomUUID(),
                          }).catch((err: Error) => toast(err.message, "error"));
                        } else {
                          await post("/api/v1/reservations", {
                            project_id: projectId,
                            material_id: selected.id,
                            qty: String(takeQty),
                            unit: selected.base_unit,
                            project_material_id: pm.id,
                          }).catch((err: Error) => toast(err.message, "error"));
                        }
                      }
                      reset();
                      invalidate();
                      onClose();
                      toast(projectCompleted ? t("Материал добавлен, себестоимость обновлена") : t("Материал добавлен в изделие"));
                    } finally {
                      submittingRef.current = false;
                      setSubmitting(false);
                    }
                  }}
                >
                  {submitting ? t("Сохранение…") : t("Добавить")}
                </Button>
              </Stack>
            </Stack>
          )
        ) : (
          <Stack spacing={2}>
            <TextField
              label={t("Название будущей ткани/фурнитуры")}
              placeholder={t("Например, молния потайная 60 см")}
              value={tempName}
              onChange={(e) => setTempName(e.target.value)}
              fullWidth
            />
            <Stack direction="row" spacing={1.5}>
              <TextField
                label={t("Количество")}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              <FormControl sx={{ width: 130 }}>
                <InputLabel id="temp-unit-label">{t("Единица")}</InputLabel>
                <Select
                  labelId="temp-unit-label"
                  label={t("Единица")}
                  value={tempUnit}
                  onChange={(e) => setTempUnit(String(e.target.value))}
                >
                  {Object.entries(UNITS).map(([k, v]) => (
                    <MenuItem key={k} value={k}>
                      {v}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Stack>
            <TextField
              label={t("Ожидаемая цена за единицу, {{currency}}", { currency: curSym })}
              value={tempCost}
              onChange={(e) => setTempCost(e.target.value)}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
            <Button
              variant="contained"
              fullWidth
              disabled={submitting || !tempName.trim()}
              onClick={async () => {
                if (submittingRef.current) return;
                submittingRef.current = true;
                setSubmitting(true);
                try {
                  const qVal = parseDecimal(qty) ?? 0;
                  const cVal = parseDecimal(tempCost);
                  await post(`/api/v1/projects/${projectId}/materials`, {
                    temp_name: tempName.trim(),
                    planned_qty: String(qVal),
                    unit: tempUnit,
                    planned_unit_cost: cVal !== null && cVal >= 0 ? String(cVal) : null,
                  });
                  reset();
                  invalidate();
                  onClose();
                  toast(t("Временная позиция добавлена и попадёт в список покупок"));
                } finally {
                  submittingRef.current = false;
                  setSubmitting(false);
                }
              }}
            >
              {submitting ? t("Сохранение…") : t("Добавить")}
            </Button>
          </Stack>
        )}
      </Stack>
    </ResponsiveSheet>
  );
}

export function ProjectDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useMe();
  const stages = useStages();
  const curSym = currencySymbol();

  const query = useQuery({
    queryKey: ["project", id],
    queryFn: () => get<AnyRec>(`/api/v1/projects/${id}`),
  });
  const mediaQuery = useQuery({
    queryKey: ["project-media", id],
    queryFn: () => get<AnyRec[]>(`/api/v1/media?owner_type=project&owner_id=${id}`),
  });
  const patternsQuery = useQuery({
    queryKey: ["patterns"],
    queryFn: () => get<AnyRec[]>("/api/v1/patterns"),
  });

  const p = query.data;
  const gallery: AnyRec[] = mediaQuery.data || [];
  const { session: activeSession, act: actTimer } = useActiveSession();
  const mine = activeSession && activeSession.project_id === id ? activeSession : null;
  const now = useNowTicking(mine?.status === "running");
  const elapsedNow = mine
    ? mine.status === "running" && mine.started_at
      ? mine.accumulated_seconds + Math.max(0, Math.floor((now - new Date(mine.started_at).getTime()) / 1000))
      : mine.accumulated_seconds
    : 0;

  const [tab, setTab] = useState(0);
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<AnyRec | null>(null);
  const [addMatOpen, setAddMatOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completeQtys, setCompleteQtys] = useState<Record<string, string>>({});
  const [completeCuts, setCompleteCuts] = useState<Record<string, string>>({});
  const completeKeysRef = useRef<Record<string, string>>({});
  const [completing, setCompleting] = useState(false);
  const [postCompleteOrder, setPostCompleteOrder] = useState<AnyRec | null>(null);
  const [closeOrderDebt, setCloseOrderDebt] = useState(true);
  const [updatingOrder, setUpdatingOrder] = useState(false);
  const [linkOrderOpen, setLinkOrderOpen] = useState(false);
  const [linkingOrderId, setLinkingOrderId] = useState<string | null>(null);

  const [rowAction, setRowAction] = useState<{ kind: "plan" | "reserve" | "consume"; pm: AnyRec } | null>(null);
  const [rowQty, setRowQty] = useState("");
  const [rowWaste, setRowWaste] = useState("");
  const [rowBatchId, setRowBatchId] = useState("");
  const [rowCutId, setRowCutId] = useState("");
  const [matMenu, setMatMenu] = useState<{ anchor: HTMLElement; pm: AnyRec } | null>(null);

  const [stageId, setStageId] = useState("");
  const [manualStageId, setManualStageId] = useState("");
  const [manH, setManH] = useState("");
  const [manM, setManM] = useState("");
  const [savingManual, setSavingManual] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [rateInput, setRateInput] = useState("");
  const [editSid, setEditSid] = useState<string | null>(null);
  const [editMin, setEditMin] = useState("");

  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [patternId, setPatternId] = useState("");
  const [patternShare, setPatternShare] = useState("");
  const [patternPickerOpen, setPatternPickerOpen] = useState(false);
  const [newPatternOpen, setNewPatternOpen] = useState(false);
  const [editPatternLink, setEditPatternLink] = useState<AnyRec | null>(null);
  const [editPatternShareVal, setEditPatternShareVal] = useState("");

  const [journalText, setJournalText] = useState("");
  const [coverUpload, setCoverUpload] = useState<{ url: string; percent: number; phase: "uploading" | "processing" } | null>(null);
  const [pendingGallery, setPendingGallery] = useState<{ id: string; url: string; percent: number; phase: "uploading" | "processing" }[]>([]);
  const [journalUpload, setJournalUpload] = useState<{ percent: number; phase: "uploading" | "processing" } | null>(null);
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);
  const [journalLightbox, setJournalLightbox] = useState<number | null>(null);
  const { isPending: isUndoPending, flushAll: flushPendingDeletes, scheduleDelete } = useUndoDelete();

  // Загружаем детали выбранного материала при резерве и списании, чтобы дать выбор партии/отреза
  const consumeMatQuery = useQuery({
    queryKey: ["material", rowAction?.pm?.material_id],
    queryFn: () => get<AnyRec>(`/api/v1/materials/${rowAction?.pm?.material_id}`),
    enabled: (rowAction?.kind === "consume" || rowAction?.kind === "reserve") && !!rowAction?.pm?.material_id,
  });
  const activeCutsForConsume: AnyRec[] = (consumeMatQuery.data?.all_cuts || []).filter(
    (c: AnyRec) => c.status === "active",
  );
  const availableBatchesForReserve: AnyRec[] = (consumeMatQuery.data?.batches || []).filter(
    (b: AnyRec) => Number(b.remaining_qty ?? b.qty_received) - Number(b.reserved_qty || 0) > 0,
  );

  const activeOrdersForLinkQuery = useQuery({
    queryKey: ["orders", "", "", "", "deadline"],
    queryFn: () => get<AnyRec>("/api/v1/orders?page_size=100&sort=deadline"),
    enabled: linkOrderOpen,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["project", id] });
    qc.invalidateQueries({ queryKey: ["projects"] });
    qc.invalidateQueries({ queryKey: ["materials"] });
    qc.invalidateQueries({ queryKey: ["shopping"] });
    qc.invalidateQueries({ queryKey: ["orders"] });
    qc.invalidateQueries({ queryKey: ["analytics"] });
    qc.invalidateQueries({ queryKey: ["active-session"] });
  };

  const consumedByPm = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of p?.consumptions || []) {
      if (c.project_material_id) {
        map[c.project_material_id] = (map[c.project_material_id] || 0) + Number(c.actual_qty);
      }
    }
    return map;
  }, [p]);

  const journalImages = useMemo(
    () =>
      (p?.journal || []).flatMap((j: AnyRec) =>
        (j.media_ids || []).map((mid: string) => ({
          mid,
          src: `/api/v1/media/${mid}/content`,
          thumbSrc: `/api/v1/media/${mid}/content?variant=thumb`,
          alt: t("Этап пошива"),
        })),
      ),
    [p, t],
  );

  const galleryImages = useMemo(
    () =>
      gallery
        .filter((x: AnyRec) => !isUndoPending(`gal:${x.id}`))
        .map((x: AnyRec) => ({
          id: x.id,
          src: `/api/v1/media/${x.id}/content`,
          thumbSrc: `/api/v1/media/${x.id}/content?variant=thumb`,
          width: x.width ?? null,
          height: x.height ?? null,
          alt: p?.name || "",
        })),
    [gallery, isUndoPending, p?.name],
  );

  const projectTypes: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types
    : ["Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Аксессуары", "Прочее"];

  const openComplete = () => {
    if (!p) return;
    flushPendingDeletes();
    const init: Record<string, string> = {};
    const cutsInit: Record<string, string> = {};
    for (const pm of p.materials || []) {
      if (!pm.material_id) continue;
      const done = consumedByPm[pm.id] || 0;
      const rest = Math.max(0, Number(pm.planned_qty || 0) - done);
      const maxAvailable = Math.max(0, Number(pm.actual_qty || 0));
      // Не предзаполняем 0-остатки и убираем IEEE-754 хвост вроде 1.7000000000000002
      init[pm.id] = rest > 0 && maxAvailable > 0 ? formatEditableDecimal(Math.min(rest, maxAvailable)) : "";
      cutsInit[pm.id] = "";
      if (!completeKeysRef.current[pm.id]) completeKeysRef.current[pm.id] = crypto.randomUUID();
    }
    setCompleteQtys(init);
    setCompleteCuts(cutsInit);
    setCompleteOpen(true);
  };

  if (query.isPending) {
    return (
      <Stack spacing={2}>
        <Skeleton width={160} height={32} />
        <Skeleton variant="rectangular" height={180} sx={{ borderRadius: 4 }} />
        <Skeleton variant="rectangular" height={240} sx={{ borderRadius: 4 }} />
      </Stack>
    );
  }

  if (query.isError || !p) {
    return <Alert severity="error">{t("Изделие не найдено")}</Alert>;
  }

  const cost = p.cost;
  const finished = p.status === "completed";
  const readOnly = p.status === "archived" || p.status === "cancelled";
  const canEdit = !readOnly;
  const allowedNext = ALLOWED_PROJECT_TRANSITIONS[p.status] || [];
  const statusChoices = [p.status, ...allowedNext].filter((v, i, arr) => arr.indexOf(v) === i);

  const manualTotalSeconds = Math.round(((parseDecimal(manH) || 0) * 60 + (parseDecimal(manM) || 0)) * 60);

  const addQuickMinutes = (deltaMin: number) => {
    const currentTotal = Math.round((parseDecimal(manH) || 0) * 60 + (parseDecimal(manM) || 0));
    const nextTotal = Math.max(0, currentTotal + deltaMin);
    const hrs = Math.floor(nextTotal / 60);
    const mins = nextTotal % 60;
    setManH(hrs > 0 ? String(hrs) : "");
    setManM(mins > 0 ? String(mins) : "");
  };

  const submitManualTime = async () => {
    if (manualTotalSeconds <= 0 || savingManual) {
      if (manualTotalSeconds <= 0) toast(t("Укажите продолжительность"), "error");
      return;
    }
    setSavingManual(true);
    try {
      await post("/api/v1/work-sessions/manual", {
        project_id: id,
        duration_seconds: manualTotalSeconds,
        stage_id: manualStageId || null,
      });
      setManH("");
      setManM("");
      invalidate();
      toast(finished ? t("Время добавлено, себестоимость обновлена") : t("Время добавлено"));
    } catch (e) {
      toastError(e, t("Не удалось добавить время"));
    } finally {
      setSavingManual(false);
    }
  };

  const deleteMaterialWithUndo = (pm: AnyRec) => {
    const pmId = String(pm.id);
    const done = consumedByPm[pmId] || 0;
    const reservedVal = Number(pm.reserved_qty || 0);
    const unitLabel = UNITS[pm.unit] || pm.unit;
    const label = pm.material_name || pm.temp_name || t("Материал");
    const message = done > 0
      ? t("{{name}} убран — {{qty}} {{unit}} вернутся на склад", {
          name: label,
          qty: num(done),
          unit: unitLabel,
        })
      : reservedVal > 0
        ? t("{{name}} убран — отложенное вернётся на склад", { name: label })
        : t("{{name}} убран из изделия", { name: label });
    scheduleDelete({
      key: `mat:${pmId}`,
      message,
      onError: t("Не удалось удалить материал"),
      commit: async () => {
        await del(`/api/v1/projects/${id}/materials/${pmId}`);
        invalidate();
      },
    });
  };

  const visibleMaterials: AnyRec[] = (p.materials || []).filter(
    (pm: AnyRec) => !isUndoPending(`mat:${pm.id}`),
  );
  const visibleSessions: AnyRec[] = (p.sessions || []).filter(
    (s: AnyRec) => !isUndoPending(`sess:${s.id}`),
  );
  const visibleExpenses: AnyRec[] = (p.expenses || []).filter(
    (ex: AnyRec) => !isUndoPending(`exp:${ex.id}`),
  );
  const visiblePatternLinks: AnyRec[] = (p.pattern_links || []).filter(
    (l: AnyRec) => !isUndoPending(`pat:${l.id}`),
  );
  const visibleGallery: AnyRec[] = gallery.filter((x: AnyRec) => !isUndoPending(`gal:${x.id}`));
  const visibleJournal: AnyRec[] = (p.journal || []).filter(
    (j: AnyRec) => !isUndoPending(`jrn:${j.id}`),
  );

  // Живой предварительный итог в окне завершения изделия (с учётом введённых значений!)
  const extraConsumedCost = (p.materials || []).reduce((sum: number, pm: AnyRec) => {
    const qVal = parseDecimal(completeQtys[pm.id]);
    const unitCost = pm.unit_cost ?? pm.planned_unit_cost;
    if (!qVal || qVal <= 0 || unitCost == null) return sum;
    return sum + qVal * Number(unitCost);
  }, 0);
  const livePreviewTotal = Number(cost.actual_total || 0) + extraConsumedCost;

  const startTimerForThis = async () => {
    try {
      if (activeSession && activeSession.project_id !== id) {
        await actTimer("complete", { session_id: activeSession.id }, null);
      }
      const localId = crypto.randomUUID();
      await actTimer(
        "start",
        { project_id: id, stage_id: stageId || null, __local_id: localId },
        {
          id: localId,
          project_id: id,
          project_name: p.name,
          status: "running",
          accumulated_seconds: 0,
          started_at: new Date().toISOString(),
          stage_name: (stages.data || []).find((s: AnyRec) => s.id === stageId)?.name || "",
          hourly_rate: p.hourly_rate ?? null,
        },
      );
      invalidate();
      toast(
        !navigator.onLine
          ? t("timer.savedOffline")
          : activeSession && activeSession.project_id !== id
            ? t("Таймер переключён на это изделие")
            : t("Таймер запущен"),
        !navigator.onLine ? "info" : "success",
      );
    } catch (e) {
      toastError(e, t("Не удалось запустить таймер"));
    }
  };

  const pauseOrResumeMine = async () => {
    if (!mine) return;
    try {
      if (mine.status === "running") {
        await actTimer(
          "pause",
          { session_id: mine.id },
          { ...mine, status: "paused", started_at: null, accumulated_seconds: elapsedNow },
        );
      } else {
        await actTimer(
          "resume",
          { session_id: mine.id },
          { ...mine, status: "running", started_at: new Date().toISOString() },
        );
      }
      invalidate();
      if (!navigator.onLine) toast(t("timer.savedOffline"), "info");
    } catch (e) {
      toastError(e, t("timer.actionFailed"));
    }
  };

  const doComplete = async () => {
    if (completing) return;
    setCompleting(true);
    try {
      if (mine) {
        await actTimer("complete", { session_id: mine.id }, null);
      }
      const consumptions = (p.materials || [])
        .filter((pm: AnyRec) => {
          const v = parseDecimal(completeQtys[pm.id]);
          return pm.material_id && v !== null && v > 0;
        })
        .map((pm: AnyRec) => ({
          material_id: pm.material_id,
          project_material_id: pm.id,
          actual_qty: String(parseDecimal(completeQtys[pm.id])),
          unit: pm.unit,
          cut_id: completeCuts[pm.id] || null,
          idempotency_key: completeKeysRef.current[pm.id],
        }));
      await post(`/api/v1/projects/${id}/complete`, { consumptions });
      setCompleteOpen(false);
      const linkedOrder = p.order;
      invalidate();
      if (linkedOrder && !linkedOrder.archived && !["issued", "cancelled"].includes(linkedOrder.status)) {
        setCloseOrderDebt(Number(linkedOrder.balance_due || 0) > 0);
        setPostCompleteOrder(linkedOrder);
      } else {
        toast(t("Изделие завершено, себестоимость зафиксирована"));
      }
    } catch (e) {
      toastError(e, t("Не удалось завершить изделие"));
    } finally {
      setCompleting(false);
    }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Button
          startIcon={<ArrowBackIcon />}
          color="inherit"
          onClick={() => void navigate({ to: "/projects" })}
          sx={{ ml: -1 }}
        >
          {t("Изделия")}
        </Button>
        <IconButton aria-label={t("Действия с изделием")} onClick={(e) => setMenuAnchor(e.currentTarget)}>
          <MoreVertIcon />
        </IconButton>
        <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setEditForm({
                name: p.name || "",
                project_type: p.project_type || projectTypes[0],
                size: p.size || "",
                description: p.description || "",
                notes: p.notes || "",
                planned_hours: p.planned_duration_seconds
                  ? formatEditableDecimal(p.planned_duration_seconds / 3600, 1)
                  : "",
              });
              setEditOpen(true);
            }}
          >
            <ListItemIcon>
              <EditOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Редактировать изделие")}</ListItemText>
          </MenuItem>
          <MenuItem
            onClick={async () => {
              setMenuAnchor(null);
              const copy = await post<AnyRec>(`/api/v1/projects/${id}/duplicate`, {});
              qc.invalidateQueries({ queryKey: ["projects"] });
              void navigate({ to: "/projects/$id", params: { id: copy.id } });
            }}
          >
            <ListItemIcon>
              <ContentCopyOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Повторить изделие")}</ListItemText>
          </MenuItem>
          {!p.order && canEdit && p.status !== "cancelled" && p.status !== "archived" && (
            <MenuItem
              onClick={() => {
                setMenuAnchor(null);
                setLinkOrderOpen(true);
              }}
            >
              <ListItemIcon>
                <ReceiptLongOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Привязать к заказу")}</ListItemText>
            </MenuItem>
          )}
          {p.status === "archived" && (
            <MenuItem
              onClick={async () => {
                setMenuAnchor(null);
                await patch(`/api/v1/projects/${id}`, { status: "in_progress" });
                invalidate();
                toast(t("Изделие восстановлено из архива"));
              }}
            >
              <ListItemIcon>
                <RestoreFromTrashOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Восстановить из архива")}</ListItemText>
            </MenuItem>
          )}
          {!finished && p.status !== "cancelled" && p.status !== "archived" && (
            <MenuItem
              onClick={async () => {
                setMenuAnchor(null);
                await patch(`/api/v1/projects/${id}`, { status: "cancelled" });
                invalidate();
                toast(t("Изделие отменено, резервы освобождены"));
              }}
            >
              <ListItemIcon>
                <CancelOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Отменить проект")}</ListItemText>
            </MenuItem>
          )}
          {p.status !== "archived" && (
            <MenuItem
              sx={{ color: "error.main" }}
              onClick={async () => {
                setMenuAnchor(null);
                await patch(`/api/v1/projects/${id}`, { status: "archived" });
                invalidate();
                toast(t("Изделие в архиве"));
              }}
            >
              <ListItemIcon sx={{ color: "error.main" }}>
                <ArchiveOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Архивировать")}</ListItemText>
            </MenuItem>
          )}
        </Menu>
      </Stack>

      {/* Компактная шапка изделия: на телефоне минимизирована высота, чтобы видеть 2 карточки материалов сразу */}
      <Card sx={{ mb: { xs: 1.25, md: 2 } }}>
        <CardContent sx={{ p: { xs: 1.25, md: 3 }, "&:last-child": { pb: { xs: 1.25, md: 3 } } }}>
          <Stack direction="row" spacing={{ xs: 1.25, md: 3 }} alignItems="flex-start">
            <Box
              component="label"
              sx={{
                position: "relative",
                width: { xs: 56, md: 116 },
                flexShrink: 0,
                cursor: "pointer",
                display: "block",
              }}
              title={t("Добавить фото изделия")}
            >
              <SwatchImage
                src={p.primary_media_url}
                alt={p.name}
                aspectRatio={isDesktop ? "4 / 5" : "1 / 1"}
                compact
                borderRadius="14px"
              />
              {coverUpload && (
                <Box
                  sx={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: "14px",
                    overflow: "hidden",
                    zIndex: 2,
                  }}
                >
                  <Box component="img" src={coverUpload.url} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  <Box
                    sx={{
                      position: "absolute",
                      inset: 0,
                      bgcolor: "rgba(0,0,0,0.45)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <CircularProgress
                      size={isDesktop ? 32 : 24}
                      thickness={4.5}
                      variant={coverUpload.phase === "processing" ? "indeterminate" : "determinate"}
                      value={coverUpload.percent}
                      sx={{ color: "#fff" }}
                    />
                  </Box>
                </Box>
              )}
              <Box
                sx={{
                  position: "absolute",
                  bottom: 3,
                  right: 3,
                  zIndex: 3,
                  width: { xs: 20, md: 30 },
                  height: { xs: 20, md: 30 },
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  bgcolor: theme.md3.onSurface,
                  color: theme.palette.background.paper,
                }}
              >
                <PhotoCameraOutlinedIcon sx={{ fontSize: { xs: 12, md: 16 } }} />
              </Box>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={!!coverUpload}
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  const previewUrl = URL.createObjectURL(f);
                  setCoverUpload({ url: previewUrl, percent: 0, phase: "uploading" });
                  try {
                    await uploadMedia(f, "project", id, (prog) => {
                      setCoverUpload((prev) => (prev ? { ...prev, ...prog } : null));
                    });
                    invalidate();
                    qc.invalidateQueries({ queryKey: ["project-media", id] });
                  } finally {
                    setCoverUpload(null);
                    try {
                      URL.revokeObjectURL(previewUrl);
                    } catch {
                      /* noop */
                    }
                  }
                }}
              />
            </Box>

            <Box sx={{ flex: 1, minWidth: 0 }}>
              {isDesktop ? (
                <>
                  <Typography variant="h1" sx={{ fontSize: "1.75rem", lineHeight: 1.2 }}>
                    {p.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {[
                      p.project_type,
                      p.size ? t(", размер {{size}}", { size: p.size }).replace(/^,\s*/, "") : "",
                      `${t("от")} ${dateRu(p.created_at)}`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </Typography>
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                    <Chip
                      label={PROJECT_STATUSES[p.status] || p.status}
                      clickable
                      onClick={() => setStatusOpen(true)}
                      color={p.status === "in_progress" ? "primary" : "default"}
                      size="small"
                      sx={{ fontWeight: 600 }}
                    />
                    {finished && (
                      <Chip
                        size="small"
                        icon={<CheckCircleOutlineIcon sx={{ fontSize: 15 }} />}
                        label={dateRu(p.completed_at)}
                        sx={{ bgcolor: theme.md3.successContainer, color: theme.md3.onSuccessContainer, fontWeight: 600 }}
                      />
                    )}
                    {finished && p.cost_snapshot && (
                      <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 700 }}>
                        {money(p.cost_snapshot.total_cost, p.cost_snapshot.currency)}
                      </Typography>
                    )}
                  </Stack>
                </>
              ) : (
                <>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Typography variant="h1" sx={{ fontSize: "1.18rem", lineHeight: 1.2, minWidth: 0 }}>
                      {p.name}
                    </Typography>
                    <Chip
                      label={PROJECT_STATUSES[p.status] || p.status}
                      clickable
                      onClick={() => setStatusOpen(true)}
                      color={p.status === "in_progress" ? "primary" : "default"}
                      size="small"
                      sx={{ fontWeight: 600, flexShrink: 0, height: 24 }}
                    />
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                    {[
                      p.project_type,
                      p.size ? t(", размер {{size}}", { size: p.size }).replace(/^,\s*/, "") : "",
                      `${t("от")} ${dateRu(p.created_at)}`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </Typography>
                  {finished && (
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                      <Chip
                        size="small"
                        icon={<CheckCircleOutlineIcon sx={{ fontSize: 15 }} />}
                        label={dateRu(p.completed_at)}
                        sx={{ bgcolor: theme.md3.successContainer, color: theme.md3.onSuccessContainer, fontWeight: 600 }}
                      />
                      {p.cost_snapshot && (
                        <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 700 }}>
                          {money(p.cost_snapshot.total_cost, p.cost_snapshot.currency)}
                        </Typography>
                      )}
                    </Stack>
                  )}
                </>
              )}

              {/* На десктопе кнопки справа от заголовка — главное действие крайнее правое */}
              <Stack direction="row" spacing={1.25} justifyContent="flex-end" sx={{ mt: 2, display: { xs: "none", md: "flex" } }}>
                {!finished ? (
                  <>
                    <Button
                      variant="outlined"
                      aria-label={t("Завершить изделие")}
                      onClick={openComplete}
                      sx={{ whiteSpace: "nowrap" }}
                    >
                      {t("Завершить изделие")}
                    </Button>
                    {!mine ? (
                      <Button
                        variant="contained"
                        startIcon={<PlayArrowIcon />}
                        onClick={() => void startTimerForThis()}
                        sx={{ whiteSpace: "nowrap" }}
                      >
                        {activeSession ? t("Переключить таймер") : t("Запустить таймер")}
                      </Button>
                    ) : (
                      <Button
                        variant="contained"
                        startIcon={mine.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                        onClick={() => void pauseOrResumeMine()}
                        sx={{ whiteSpace: "nowrap" }}
                      >
                        <span className="tabular-nums">{clock(elapsedNow)}</span>
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    variant="contained"
                    startIcon={<ContentCopyOutlinedIcon />}
                    onClick={async () => {
                      const copy = await post<AnyRec>(`/api/v1/projects/${id}/duplicate`, {});
                      qc.invalidateQueries({ queryKey: ["projects"] });
                      void navigate({ to: "/projects/$id", params: { id: copy.id } });
                    }}
                  >
                    {t("Повторить изделие")}
                  </Button>
                )}
              </Stack>
            </Box>
          </Stack>

          {/* Баннер заказа — мягкая тональная строка без обводки */}
          {p.order && (
            <Box
              component="button"
              type="button"
              aria-label={`${t("Заказ")}: ${p.order.client_name}`}
              onClick={() => void navigate({ to: "/projects", search: { tab: "orders", orderId: p.order.id } as never })}
              sx={{
                mt: { xs: 1, md: 1.5 },
                width: "100%",
                border: 0,
                borderRadius: "14px",
                py: { xs: 0.75, md: 1 },
                px: { xs: 1.25, md: 1.5 },
                bgcolor: theme.md3.surfaceContainerLow,
                color: "inherit",
                display: "flex",
                alignItems: "center",
                gap: 1,
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <ReceiptLongOutlinedIcon color="primary" sx={{ flexShrink: 0, fontSize: { xs: 20, md: 24 } }} />
              {isDesktop ? (
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("Заказ")}: {p.order.client_name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {ORDER_STATUSES[p.order.status] || p.order.status}
                    {p.order.deadline ? `, ${t("срок")} ${dateRu(p.order.deadline)}` : ""}
                  </Typography>
                </Box>
              ) : (
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap sx={{ minWidth: 0, fontWeight: 500 }}>
                    {p.order.client_name}
                  </Typography>
                  {p.order.deadline && (
                    <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                      {t("срок")} {dateRu(p.order.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}
                    </Typography>
                  )}
                </Stack>
              )}
              <ChevronRightIcon color="action" sx={{ flexShrink: 0 }} />
            </Box>
          )}
        </CardContent>
      </Card>

      {/* 4 чистые вкладки — все 4 помещаются на 390px без обрезки */}
      <Tabs
        value={tab}
        onChange={(_e, v) => setTab(v)}
        variant="fullWidth"
        sx={{
          mb: { xs: 1.25, md: 2 },
          px: { xs: 0.25, sm: 0 },
          "& .MuiTab-root": {
            minWidth: 0,
            px: { xs: 0.5, sm: 2 },
            fontSize: { xs: "0.75rem", sm: "0.875rem" },
            whiteSpace: "nowrap",
          },
        }}
      >
        <Tab label={t("Материалы")} />
        <Tab label={t("Время")} />
        <Tab label={t("Себестоимость")} />
        <Tab label={t("Дневник")} />
      </Tabs>

      {/* TAB 0: Материалы */}
      {tab === 0 && (
        <Stack spacing={1.75}>
          {canEdit && (
            <Stack spacing={0.5}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="h3">{t("Материалы изделия")}</Typography>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<AddIcon />}
                  onClick={() => {
                    flushPendingDeletes();
                    setAddMatOpen(true);
                  }}
                >
                  {t("Добавить")}
                </Button>
              </Stack>
              {finished && (
                <Typography variant="caption" color="text.secondary">
                  {t("Можно добавлять и убирать материалы (свайп влево) — остатки и себестоимость пересчитаются.")}
                </Typography>
              )}
            </Stack>
          )}
          {!finished && visibleMaterials.some((pm: AnyRec) => Number(pm.planned_qty || 0) <= 0) && (
            <Alert severity="warning">
              {t("Укажите плановый расход материалов, чтобы рассчитать предварительную себестоимость и список покупок.")}
            </Alert>
          )}
          {visibleMaterials.length === 0 ? (
            <Card>
              <CardContent>
                <Typography variant="body2" color="text.secondary">
                  {t("Материалов пока нет. Добавьте ткань из каталога или временную позицию для списка покупок.")}
                </Typography>
              </CardContent>
            </Card>
          ) : (
            visibleMaterials.map((pm: AnyRec) => {
              const done = consumedByPm[pm.id] || 0;
              const unitLabel = UNITS[pm.unit] || pm.unit;
              const isTemp = !pm.material_id;
              const plannedVal = Number(pm.planned_qty || 0);
              const reservedVal = Number(pm.reserved_qty || 0);
              const freeVal = Number(pm.free_qty || 0);
              const actualVal = Number(pm.actual_qty || 0);
              const uncovered = Math.max(0, plannedVal - reservedVal - done);
              const deficit = !isTemp ? Math.max(0, uncovered - freeVal) : 0;
              const canReserve = !finished && !isTemp && uncovered > 0 && freeVal > 0;
                return (
                  <SwipeToDeleteCard
                    key={pm.id}
                    disabled={!canEdit}
                    deleteLabel={t("Удалить")}
                    onDelete={() => deleteMaterialWithUndo(pm)}
                  >
                  <Card>
                    <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
                      <Stack direction="row" spacing={1.5} alignItems={{ xs: "flex-start", md: "center" }}>
                        <Box
                          sx={{
                            width: 48,
                            flexShrink: 0,
                            cursor: pm.material_id ? "pointer" : "default",
                          }}
                          onClick={() => {
                            if (pm.material_id) {
                              void navigate({ to: "/materials/$id", params: { id: pm.material_id } });
                            }
                          }}
                        >
                          <SwatchImage
                            src={pm.primary_media_url}
                            alt={pm.material_name || pm.temp_name}
                            aspectRatio="1 / 1"
                            compact
                            borderRadius="10px"
                          />
                        </Box>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography
                            variant="subtitle2"
                            sx={{ fontWeight: 600, cursor: pm.material_id ? "pointer" : "default" }}
                            noWrap
                            onClick={() => {
                              if (pm.material_id) {
                                void navigate({ to: "/materials/$id", params: { id: pm.material_id } });
                              }
                            }}
                          >
                            {pm.material_name || pm.temp_name}
                          </Typography>
                          {!finished && (
                            <Box sx={{ mt: 0.5 }}>
                              {isTemp ? (
                                plannedVal > 0 ? (
                                  <Chip
                                    size="small"
                                    clickable
                                    label={`${t("Нет в каталоге")} ›`}
                                    onClick={() => void navigate({ to: "/profile", search: { tab: "shopping", fromProject: id } as never })}
                                    sx={{ height: 24, fontWeight: 500, bgcolor: theme.md3.surfaceContainer }}
                                  />
                                ) : (
                                  <Chip size="small" label={t("Нет в каталоге")} sx={{ height: 24, fontWeight: 500, bgcolor: theme.md3.surfaceContainer }} />
                                )
                              ) : deficit > 0 ? (
                                <Chip
                                  size="small"
                                  clickable
                                  label={`${t("Докупить")} ${num(deficit)} ${unitLabel} ›`}
                                  onClick={() => void navigate({ to: "/profile", search: { tab: "shopping", fromProject: id } as never })}
                                  sx={{
                                    height: 24,
                                    fontWeight: 600,
                                    bgcolor: theme.md3.warningContainer,
                                    color: theme.md3.onWarningContainer,
                                  }}
                                />
                              ) : uncovered > 0 ? (
                                <Chip
                                  size="small"
                                  label={
                                    reservedVal > 0
                                      ? t("Осталось отложить {{qty}} {{unit}}", { qty: num(uncovered), unit: unitLabel })
                                      : t("Хватает на складе")
                                  }
                                  sx={{
                                    height: 24,
                                    fontWeight: 500,
                                    bgcolor: theme.md3.surfaceContainer,
                                    color: theme.md3.onSurface,
                                  }}
                                />
                              ) : plannedVal > 0 ? (
                                <Chip
                                  size="small"
                                  label={t("Отложено полностью")}
                                  sx={{
                                    height: 24,
                                    fontWeight: 600,
                                    bgcolor: theme.md3.successContainer,
                                    color: theme.md3.onSuccessContainer,
                                  }}
                                />
                              ) : null}
                            </Box>
                          )}
                          <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.5, rowGap: 0.5, mt: 0.75 }}>
                            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.3 }}>
                              {t("План")}{" "}
                              <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                {num(plannedVal)} {unitLabel}
                              </Box>
                            </Typography>
                            {!isTemp && (
                              <>
                                <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.3 }}>
                                  {t("Отложено")}{" "}
                                  <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                    {num(reservedVal)} {unitLabel}
                                  </Box>
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.3 }}>
                                  {t("Всего свободно")}{" "}
                                  <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                    {num(freeVal)} {unitLabel}
                                  </Box>
                                  {pm.max_free_piece != null &&
                                    Number(pm.pieces_count || 0) > 1 &&
                                    Number(pm.max_free_piece) > 0 &&
                                    Number(pm.max_free_piece) < freeVal && (
                                      <Box component="span" sx={{ color: "text.secondary" }}>
                                        {" "}({t("до")} {num(pm.max_free_piece)} {unitLabel} {t("куском")})
                                      </Box>
                                    )}
                                </Typography>
                                {freeVal > 0 && pm.unit_cost != null && (() => {
                                  const hasRange =
                                    pm.min_unit_cost != null &&
                                    pm.max_unit_cost != null &&
                                    Number(pm.min_unit_cost) !== Number(pm.max_unit_cost);
                                  return (
                                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.3 }}>
                                      {hasRange ? t("Списание по") : t("Цена")}{" "}
                                      <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                        {money(pm.unit_cost)}/{unitLabel}
                                      </Box>
                                      {hasRange ? ` (${t("партии")} ${num(pm.min_unit_cost)}–${num(pm.max_unit_cost)})` : ""}
                                    </Typography>
                                  );
                                })()}
                                {actualVal <= 0 && (
                                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.3 }}>
                                    {t("Нет на складе - сначала покупка")}
                                  </Typography>
                                )}
                                {done > 0 && (
                                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.3 }}>
                                    {t("Потрачено")}{" "}
                                    <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                      {num(done)} {unitLabel}
                                    </Box>
                                  </Typography>
                                )}
                              </>
                            )}
                          </Box>
                        </Box>
                        {canEdit && (
                          <Stack direction="row" spacing={0.75} sx={{ display: { xs: "none", md: "flex" }, flexShrink: 0, alignItems: "center", justifyContent: "flex-end" }}>
                            <Button
                              size="small"
                              variant="outlined"
                              sx={{
                                minWidth: 0,
                                px: 1.5,
                                whiteSpace: "nowrap",
                                bgcolor: "transparent",
                                color: "text.primary",
                                border: `1px solid ${theme.md3.outlineVariant}`,
                                "&:hover": { bgcolor: theme.md3.surfaceContainerLow, borderColor: theme.md3.outline },
                              }}
                              onClick={() => {
                                setRowAction({ kind: "plan", pm });
                                setRowQty(pm.planned_qty ? formatEditableDecimal(pm.planned_qty) : "");
                                setRowWaste("");
                                setRowBatchId("");
                                setRowCutId("");
                              }}
                            >
                              {t("Изменить план")}
                            </Button>
                            {pm.material_id && actualVal > 0 && (
                              <Button
                                size="small"
                                variant="outlined"
                                aria-label={t("Записать расход")}
                                sx={{
                                  minWidth: 0,
                                  px: 1.5,
                                  whiteSpace: "nowrap",
                                  border: "none",
                                  bgcolor: theme.md3.surfaceContainer,
                                  color: theme.md3.onSurface,
                                  "&:hover": { bgcolor: theme.md3.surfaceContainerHigh, border: "none" },
                                }}
                                onClick={() => {
                                  setRowAction({ kind: "consume", pm });
                                  setRowQty(reservedVal > 0 ? formatEditableDecimal(reservedVal) : "");
                                  setRowWaste("");
                                  setRowBatchId("");
                                  setRowCutId("");
                                }}
                              >
                                {reservedVal > 0 ? `${t("Списать")} ${num(reservedVal)} ${unitLabel}` : t("Списать")}
                              </Button>
                            )}
                            {pm.material_id && !finished && freeVal > 0 && (() => {
                              const reserveRest = Math.max(0, Math.min(plannedVal - reservedVal, freeVal));
                              const reserveLabel = reserveRest > 0
                                ? `${t("Отложить")} ${num(reserveRest)} ${unitLabel}`
                                : t("Отложить");
                              return (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  aria-label={t("Отложить")}
                                  sx={{
                                    minWidth: 0,
                                    px: 1.5,
                                    whiteSpace: "nowrap",
                                    border: "none",
                                    boxShadow: "none",
                                    ...(canReserve
                                      ? {
                                          bgcolor: theme.md3.primaryContainer,
                                          color: theme.md3.onPrimaryContainer,
                                          "&:hover": { bgcolor: theme.md3.primaryContainer, boxShadow: "none" },
                                        }
                                      : {
                                          bgcolor: theme.md3.surfaceContainer,
                                          color: theme.md3.onSurface,
                                          "&:hover": { bgcolor: theme.md3.surfaceContainerHigh },
                                        }),
                                  }}
                                  onClick={() => {
                                    setRowAction({ kind: "reserve", pm });
                                    setRowQty(reserveRest > 0 ? formatEditableDecimal(reserveRest) : "");
                                    setRowWaste("");
                                    setRowBatchId("");
                                    setRowCutId("");
                                  }}
                                >
                                  {reserveLabel}
                                </Button>
                              );
                            })()}
                          </Stack>
                        )}
                        {canEdit && (
                          <IconButton
                            size="small"
                            color="default"
                            aria-label={t("Действия с материалом")}
                            onClick={(e) => setMatMenu({ anchor: e.currentTarget, pm })}
                          >
                            <MoreVertIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>

                      {canEdit && (() => {
                        const openRowAction = (kind: "plan" | "reserve" | "consume") => {
                          setRowAction({ kind, pm });
                          if (kind === "plan") {
                            setRowQty(pm.planned_qty ? formatEditableDecimal(pm.planned_qty) : "");
                          } else if (kind === "reserve") {
                            const rest = Math.max(0, plannedVal - reservedVal);
                            setRowQty(rest > 0 ? formatEditableDecimal(Math.min(rest, freeVal)) : "");
                          } else {
                            setRowQty(reservedVal > 0 ? formatEditableDecimal(reservedVal) : "");
                          }
                          setRowWaste("");
                          setRowBatchId("");
                          setRowCutId("");
                        };
                        const planBtnSx = {
                          minWidth: 0,
                          minHeight: 34,
                          px: 1.25,
                          fontSize: "0.75rem",
                          whiteSpace: "nowrap",
                          bgcolor: "transparent",
                          color: "text.primary",
                          border: `1px solid ${theme.md3.outlineVariant}`,
                          "&:hover": { bgcolor: theme.md3.surfaceContainerLow, borderColor: theme.md3.outline },
                        };
                        const consumeLabel = reservedVal > 0
                          ? `${t("Списать")} ${num(reservedVal)} ${unitLabel}`
                          : t("Списать");
                        const reserveRest = Math.max(0, Math.min(plannedVal - reservedVal, freeVal));
                        const reserveLabel = reserveRest > 0
                          ? `${t("Отложить")} ${num(reserveRest)} ${unitLabel}`
                          : t("Отложить");
                        if (finished) {
                          const canConsume = !isTemp && actualVal > 0;
                          return (
                            <Stack direction="row" spacing={0} flexWrap="wrap" justifyContent="flex-end" sx={{ mt: 1.25, gap: 1, display: { xs: "flex", md: "none" } }}>
                              {(isTemp || !canConsume) ? (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  onClick={() => openRowAction("plan")}
                                  sx={planBtnSx}
                                >
                                  {t("Изменить план")}
                                </Button>
                              ) : (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  aria-label={t("Записать расход")}
                                  onClick={() => openRowAction("consume")}
                                  sx={{
                                    minWidth: 0,
                                    minHeight: 34,
                                    px: 1.25,
                                    fontSize: "0.75rem",
                                    whiteSpace: "nowrap",
                                    border: "none",
                                    ...(done === 0
                                      ? {
                                          bgcolor: theme.md3.primaryContainer,
                                          color: theme.md3.onPrimaryContainer,
                                          "&:hover": { bgcolor: theme.md3.primaryContainer },
                                        }
                                      : {
                                          bgcolor: theme.md3.surfaceContainer,
                                          color: theme.md3.onSurface,
                                          "&:hover": { bgcolor: theme.md3.surfaceContainerHigh },
                                        }),
                                  }}
                                >
                                  {consumeLabel}
                                </Button>
                              )}
                            </Stack>
                          );
                        }
                        const showConsumeAndReserve = !isTemp && canReserve && actualVal > 0;
                        const showConsumeOnly = !isTemp && !canReserve && actualVal > 0 && reservedVal > 0;
                        const showReserveOnly = !isTemp && canReserve && actualVal <= 0;
                        return (
                          <Stack direction="row" spacing={0} flexWrap="wrap" justifyContent="flex-end" sx={{ mt: 1.25, gap: 1, display: { xs: "flex", md: "none" } }}>
                            {showConsumeAndReserve ? (
                              <>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  onClick={() => openRowAction("plan")}
                                  sx={planBtnSx}
                                >
                                  {t("Изменить план")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  aria-label={t("Записать расход")}
                                  onClick={() => openRowAction("consume")}
                                  sx={{
                                    minWidth: 0,
                                    minHeight: 34,
                                    px: 1.25,
                                    fontSize: "0.75rem",
                                    whiteSpace: "nowrap",
                                    border: "none",
                                    bgcolor: theme.md3.surfaceContainer,
                                    color: theme.md3.onSurface,
                                    "&:hover": { bgcolor: theme.md3.surfaceContainerHigh },
                                  }}
                                >
                                  {consumeLabel}
                                </Button>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  aria-label={t("Отложить")}
                                  onClick={() => openRowAction("reserve")}
                                  sx={{
                                    minWidth: 0,
                                    minHeight: 34,
                                    px: 1.25,
                                    fontSize: "0.75rem",
                                    whiteSpace: "nowrap",
                                    bgcolor: theme.md3.primaryContainer,
                                    color: theme.md3.onPrimaryContainer,
                                    border: "none",
                                    "&:hover": { bgcolor: theme.md3.primaryContainer },
                                  }}
                                >
                                  {reserveLabel}
                                </Button>
                              </>
                            ) : showReserveOnly ? (
                              <>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  onClick={() => openRowAction("plan")}
                                  sx={planBtnSx}
                                >
                                  {t("Изменить план")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  aria-label={t("Отложить")}
                                  onClick={() => openRowAction("reserve")}
                                  sx={{
                                    minWidth: 0,
                                    minHeight: 34,
                                    px: 1.25,
                                    fontSize: "0.75rem",
                                    whiteSpace: "nowrap",
                                    bgcolor: theme.md3.primaryContainer,
                                    color: theme.md3.onPrimaryContainer,
                                    border: "none",
                                    "&:hover": { bgcolor: theme.md3.primaryContainer },
                                  }}
                                >
                                  {reserveLabel}
                                </Button>
                              </>
                            ) : showConsumeOnly ? (
                              <>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  onClick={() => openRowAction("plan")}
                                  sx={planBtnSx}
                                >
                                  {t("Изменить план")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  aria-label={t("Записать расход")}
                                  onClick={() => openRowAction("consume")}
                                  sx={{
                                    minWidth: 0,
                                    minHeight: 34,
                                    px: 1.25,
                                    fontSize: "0.75rem",
                                    whiteSpace: "nowrap",
                                    bgcolor: theme.md3.primaryContainer,
                                    color: theme.md3.onPrimaryContainer,
                                    border: "none",
                                    "&:hover": { bgcolor: theme.md3.primaryContainer },
                                  }}
                                >
                                  {consumeLabel}
                                </Button>
                              </>
                            ) : (
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={() => openRowAction("plan")}
                                sx={planBtnSx}
                              >
                                {t("Изменить план")}
                              </Button>
                            )}
                          </Stack>
                        );
                      })()}
                    </CardContent>
                  </Card>
                  </SwipeToDeleteCard>
                );
            })
          )}

          {/* Компактная карточка выкройки прямо на 1-й вкладке «Материалы» */}
          <Card>
            <CardContent sx={{ p: { xs: 1.5, md: 2 }, "&:last-child": { pb: { xs: 1.5, md: 2 } } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: visiblePatternLinks.length > 0 ? 1 : 0 }}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <PictureAsPdfOutlinedIcon fontSize="small" color={visiblePatternLinks.length > 0 ? "primary" : "action"} />
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    {t("Выкройка")}
                  </Typography>
                </Stack>
                {canEdit && (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<AddIcon fontSize="small" />}
                    onClick={() => setPatternPickerOpen(true)}
                    sx={{ whiteSpace: "nowrap" }}
                  >
                    {t("Выкройка")}
                  </Button>
                )}
              </Stack>
              {visiblePatternLinks.length === 0 ? (
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                  {t("Привяжите выкройку, чтобы PDF и расход всегда были под рукой во время пошива.")}
                </Typography>
              ) : (
                <Stack spacing={1}>
                  {visiblePatternLinks.map((l: AnyRec) => {
                    const patMeta = (patternsQuery.data || []).find((x: AnyRec) => x.id === l.pattern_id);
                    const patName = l.pattern_name || patMeta?.name || t("Выкройка");
                    const pdfUrl = l.pdf_media_url || patMeta?.pdf_media_url || null;
                    const extUrl = l.url || patMeta?.url || "";
                    const specs = [
                      l.sizes || patMeta?.sizes ? `${t("Разм.")} ${l.sizes || patMeta?.sizes}` : "",
                      l.recommended_usage || patMeta?.recommended_usage || "",
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <Box
                        key={l.id}
                        sx={{
                          p: 1,
                          borderRadius: "12px",
                          bgcolor: theme.md3.surfaceContainerLow,
                          display: "flex",
                          alignItems: "center",
                          gap: 1,
                        }}
                      >
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                            {patName}
                          </Typography>
                          {specs && (
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                              {specs}
                            </Typography>
                          )}
                        </Box>
                        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
                          {pdfUrl && (
                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<PictureAsPdfOutlinedIcon fontSize="small" />}
                              onClick={() => openExternal(apiUrl(pdfUrl))}
                              sx={{ minHeight: 34, whiteSpace: "nowrap" }}
                            >
                              PDF
                            </Button>
                          )}
                          {extUrl && (
                            <IconButton
                              size="small"
                              aria-label={t("Открыть ссылку")}
                              onClick={() => openExternal(extUrl)}
                            >
                              <OpenInNewIcon fontSize="small" />
                            </IconButton>
                          )}
                        </Stack>
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Stack>
      )}

      {/* TAB 1: Время */}
      {tab === 1 && (
        <Stack spacing={2}>
          <Card>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="h3">{t("Рабочее время")}</Typography>
                <Chip
                  size="small"
                  label={
                    mine?.hourly_rate ?? p.hourly_rate
                      ? `${num(mine?.hourly_rate ?? p.hourly_rate)} ${curSym}${t("/ч")}`
                      : t("ставка не задана")
                  }
                  onClick={
                    canEdit
                      ? () => {
                          setRateInput(p.hourly_rate != null ? formatEditableDecimal(p.hourly_rate) : "");
                          setRateOpen(true);
                        }
                      : undefined
                  }
                />
              </Stack>

              {finished ? (
                <Box sx={{ p: 2, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow, textAlign: "center" }}>
                  <Typography variant="h2" className="tabular-nums">
                    {durationRu(p.total_work_seconds || 0)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t("Всего над изделием")}
                  </Typography>
                </Box>
              ) : (
                <Grid container spacing={1.5} sx={{ mb: 2 }}>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ p: 2, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow, textAlign: "center" }}>
                      <Typography variant="h2" className="tabular-nums">
                        {clock(elapsedNow)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("Текущая сессия")}
                      </Typography>
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ p: 2, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow, textAlign: "center" }}>
                      <Typography variant="h2" className="tabular-nums">
                        {durationRu(p.total_work_seconds || 0)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("Всего над изделием")}
                      </Typography>
                    </Box>
                  </Grid>
                </Grid>
              )}

              {!finished && (
                <Stack spacing={1.5}>
                  <FormControl fullWidth size="small">
                    <InputLabel id="proj-stage-label">{t("Этап работы")}</InputLabel>
                    <Select
                      labelId="proj-stage-label"
                      label={t("Этап работы")}
                      value={stageId}
                      onChange={(e) => setStageId(String(e.target.value))}
                    >
                      <MenuItem value="">{t("Без этапа")}</MenuItem>
                      {(stages.data || []).map((s: AnyRec) => (
                        <MenuItem key={s.id} value={s.id}>
                          {s.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>

                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end">
                    {!mine ? (
                      <Button variant="contained" startIcon={<PlayArrowIcon />} onClick={() => void startTimerForThis()}>
                        {activeSession ? t("Переключить таймер") : t("Начать работу")}
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="contained"
                          startIcon={mine.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                          onClick={() => void pauseOrResumeMine()}
                        >
                          {mine.status === "running" ? t("Пауза") : t("Продолжить")}
                        </Button>
                        <Button
                          variant="outlined"
                          color="error"
                          startIcon={<StopIcon />}
                          onClick={async () => {
                            await actTimer("complete", { session_id: mine.id }, null);
                            invalidate();
                            toast(t("Сессия завершена"));
                          }}
                        >
                          {t("Завершить")}
                        </Button>
                        <Button
                          variant="outlined"
                          onClick={async () => {
                            await actTimer("complete", { session_id: mine.id }, null);
                            await startTimerForThis();
                          }}
                        >
                          {t("Сменить этап")}
                        </Button>
                      </>
                    )}
                  </Stack>
                </Stack>
              )}
            </CardContent>
          </Card>

          {canEdit && (
            <Card>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <Stack spacing={1.5}>
                  <Box>
                    <Typography variant="h4">{t("Записать время без таймера")}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t("Укажите потраченное время напрямую, без запуска таймера")}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1.25}>
                    <TextField
                      size="small"
                      label={t("Часы")}
                      value={manH}
                      onChange={(e) => setManH(e.target.value)}
                      slotProps={{ htmlInput: { inputMode: "decimal" } }}
                      fullWidth
                    />
                    <TextField
                      size="small"
                      label={t("Минуты")}
                      value={manM}
                      onChange={(e) => setManM(e.target.value)}
                      slotProps={{ htmlInput: { inputMode: "numeric" } }}
                      fullWidth
                    />
                  </Stack>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                    {[
                      { label: t("+15 мин"), min: 15 },
                      { label: t("+30 мин"), min: 30 },
                      { label: t("+1 ч"), min: 60 },
                      { label: t("+2 ч"), min: 120 },
                    ].map((chip) => (
                      <Chip
                        key={chip.min}
                        size="small"
                        clickable
                        label={chip.label}
                        onClick={() => addQuickMinutes(chip.min)}
                        sx={{
                          bgcolor: theme.md3.surfaceContainer,
                          color: theme.md3.onSurface,
                          fontWeight: 500,
                        }}
                      />
                    ))}
                  </Stack>
                  <FormControl fullWidth size="small">
                    <InputLabel id="manual-stage-label">{t("Этап работы")}</InputLabel>
                    <Select
                      labelId="manual-stage-label"
                      label={t("Этап работы")}
                      value={manualStageId}
                      onChange={(e) => setManualStageId(String(e.target.value))}
                    >
                      <MenuItem value="">{t("Без этапа")}</MenuItem>
                      {(stages.data || []).map((s: AnyRec) => (
                        <MenuItem key={s.id} value={s.id}>
                          {s.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center">
                    {(manH || manM) && (
                      <Button
                        variant="text"
                        size="small"
                        onClick={() => {
                          setManH("");
                          setManM("");
                        }}
                      >
                        {t("Очистить")}
                      </Button>
                    )}
                    <Button
                      variant="contained"
                      disabled={manualTotalSeconds <= 0 || savingManual}
                      onClick={() => void submitManualTime()}
                    >
                      {savingManual ? t("Сохранение…") : t("Добавить время")}
                    </Button>
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          )}

          {visibleSessions.length > 0 && (
            <Card>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <Typography variant="h4" sx={{ mb: 1 }}>
                  {t("История записей")}
                </Typography>
                <Stack spacing={0.75}>
                  {visibleSessions.map((s: AnyRec) => {
                    const removeSession = () =>
                      scheduleDelete({
                        key: `sess:${s.id}`,
                        message: t("Запись времени удалена"),
                        commit: async () => {
                          await del(`/api/v1/work-sessions/${s.id}`);
                          invalidate();
                        },
                      });
                    return (
                      <SwipeToDeleteCard
                        key={s.id}
                        disabled={!canEdit || s.status !== "completed"}
                        deleteLabel={t("Удалить")}
                        borderRadius={12}
                        onDelete={removeSession}
                      >
                        <Box
                          sx={{
                            px: 1.25,
                            py: 1,
                            borderRadius: "12px",
                            bgcolor: theme.md3.surfaceContainerLow,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 1,
                          }}
                        >
                          <Box sx={{ minWidth: 0, flex: 1 }}>
                            <Typography variant="body2" sx={{ fontWeight: 500 }}>
                              {`${s.stage_name || t("Без этапа")}, ${durationRu(s.elapsed_seconds || s.duration_seconds || 0)}`}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {`${dateRu(s.created_at)}, ${t(SESSION_STATUS[s.status] || s.status)}${s.labor_cost != null ? `, ${money(s.labor_cost)}` : ""}`}
                            </Typography>
                          </Box>
                          {canEdit && s.status === "completed" && (
                            <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                              <IconButton
                                size="small"
                                aria-label={t("Исправить время")}
                                onClick={() => {
                                  setEditSid(s.id);
                                  setEditMin(String(Math.max(1, Math.round((s.duration_seconds || 0) / 60))));
                                }}
                              >
                                <EditOutlinedIcon fontSize="small" />
                              </IconButton>
                              <IconButton
                                size="small"
                                color="default"
                                aria-label={t("Удалить запись рабочего времени?")}
                                onClick={removeSession}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Stack>
                          )}
                        </Box>
                      </SwipeToDeleteCard>
                    );
                  })}
                </Stack>
              </CardContent>
            </Card>
          )}
        </Stack>
      )}

      {/* TAB 2: Себестоимость — мобильно-читаемые строки, Итого строго в самом низу! */}
      {tab === 2 && (
        <Stack spacing={2}>
          <Card>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <Typography variant="h3" sx={{ mb: 1.5 }}>
                {t("Себестоимость")}
              </Typography>
              <Grid container spacing={1.25} sx={{ mb: 1.75 }}>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow, height: "100%" }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      {t("По плану")}
                    </Typography>
                    <Typography variant="h3" className="tabular-nums" sx={{ fontWeight: 700, mt: 0.25 }}>
                      {money(cost.planned_total, cost.currency)}
                    </Typography>
                    {Number(cost.planned_materials || 0) > 0 ? (() => {
                      const otherPlan = Math.max(0, Number(cost.planned_total || 0) - Number(cost.planned_materials || 0));
                      const laborHint = !finished && !cost.planned_duration_seconds && cost.planned_labor_source === "actual";
                      return (
                        <Typography variant="caption" color="text.secondary" className="tabular-nums" sx={{ display: "block", mt: 0.35, lineHeight: 1.3 }}>
                          {t("материалы")}{" "}
                          <Box component="span" sx={{ whiteSpace: "nowrap" }}>
                            {money(cost.planned_materials, cost.currency)}
                          </Box>
                          {otherPlan > 0 && (
                            <>
                              {", "}
                              {laborHint ? t("уже отработанное и прочее") : t("работа и прочее")}{" "}
                              <Box component="span" sx={{ whiteSpace: "nowrap" }}>
                                {money(otherPlan, cost.currency)}
                              </Box>
                            </>
                          )}
                        </Typography>
                      );
                    })() : (
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.35, lineHeight: 1.3 }}>
                        {t("работа, расходы и выкройка")}
                      </Typography>
                    )}
                  </Box>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow, height: "100%" }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      {t("По факту")}
                    </Typography>
                    <Typography variant="h3" className="tabular-nums" sx={{ fontWeight: 700, mt: 0.25 }}>
                      {money(cost.actual_total, cost.currency)}
                    </Typography>
                    {Number(cost.actual_total || 0) > 0 && Number(cost.actual_materials || 0) === 0 && (
                      Number(cost.reserved_materials_value || 0) > 0 ? (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.35, lineHeight: 1.3 }} className="tabular-nums">
                          +{"\u00A0"}{money(cost.reserved_materials_value, cost.currency)} {t("отложено")}
                        </Typography>
                      ) : (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.35, lineHeight: 1.3 }}>
                          {Number(cost.planned_materials || 0) > 0
                            ? t("пока без ткани — учтётся после расхода")
                            : t("работа, расходы и выкройка")}
                        </Typography>
                      )
                    )}
                  </Box>
                </Grid>
              </Grid>
              {!finished && !cost.planned_duration_seconds && (
                <Stack
                  direction="row"
                  alignItems="center"
                  justifyContent="space-between"
                  spacing={1}
                  sx={{
                    px: 1.25,
                    py: 0.75,
                    mb: 1.5,
                    borderRadius: "12px",
                    bgcolor: theme.md3.warningContainer,
                    color: theme.md3.onWarningContainer,
                  }}
                >
                  <Typography variant="caption" sx={{ display: "block", fontWeight: 500, lineHeight: 1.35, minWidth: 0 }}>
                    {Number(cost.actual_duration_seconds || 0) > 0
                      ? t("План часов не задан - в плане учтены только отработанные {{dur}}", {
                          dur: durationRu(cost.actual_duration_seconds),
                        })
                      : t("План часов не задан - задайте плановые часы в параметрах изделия")}
                  </Typography>
                  {canEdit && (
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => {
                        setEditForm({
                          name: p.name || "",
                          project_type: p.project_type || projectTypes[0],
                          size: p.size || "",
                          description: p.description || "",
                          notes: p.notes || "",
                          planned_hours: p.planned_duration_seconds
                            ? formatEditableDecimal(p.planned_duration_seconds / 3600, 1)
                            : "",
                        });
                        setEditOpen(true);
                      }}
                      sx={{
                        height: 30,
                        minHeight: 30,
                        px: 1.25,
                        fontSize: "0.75rem",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        border: "none",
                        bgcolor: theme.palette.background.paper,
                        color: theme.md3.onSurface,
                        boxShadow: "0 1px 2px rgba(35, 28, 29, 0.08)",
                        "&:hover": { bgcolor: theme.md3.surfaceContainer },
                      }}
                    >
                      {t("Задать часы")}
                    </Button>
                  )}
                </Stack>
              )}
              {cost.has_unknown_costs && (
                <Alert severity="warning" sx={{ mb: 1.5 }}>
                  {t("Расчёт неполный: часть цен или почасовой ставки не указана. Неизвестное значение не считается нулём.")}
                </Alert>
              )}

              {/* Фактические затраты сразу на первом экране */}
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600, mb: 0.75 }}>
                {t("Фактические затраты")}
              </Typography>
              <Stack divider={<Divider flexItem />} spacing={0.9}>
                {(cost.actual_material_lines || []).map((l: AnyRec, i: number) => (
                  <Stack key={`ac-${i}`} direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2">
                      {l.name}, {num(l.qty)} {UNITS[l.unit] || l.unit}
                    </Typography>
                    <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 500, flexShrink: 0 }}>
                      {l.total !== null ? money(l.total, cost.currency) : "—"}
                    </Typography>
                  </Stack>
                ))}
                <Stack direction="row" justifyContent="space-between" spacing={1}>
                  <Typography variant="body2">
                    {t("Работа")}{cost.actual_duration_seconds ? `, ${durationRu(cost.actual_duration_seconds)}` : ""}
                  </Typography>
                  <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                    {money(cost.labor_cost, cost.currency)}
                  </Typography>
                </Stack>
                {Number(cost.expenses_total || 0) > 0 && (
                  <Stack direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2">{t("Дополнительные расходы")}</Typography>
                    <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                      {money(cost.expenses_total, cost.currency)}
                    </Typography>
                  </Stack>
                )}
                {!!cost.pattern_cost_share && (
                  <Stack direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2">{t("Доля стоимости выкройки")}</Typography>
                    <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                      {money(cost.pattern_cost_share, cost.currency)}
                    </Typography>
                  </Stack>
                )}
              </Stack>

              {(cost.planned_material_lines || []).length > 0 && (
                <>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600, mt: 2, mb: 0.75 }}>
                    {t("План по материалам")}
                  </Typography>
                  <Stack divider={<Divider flexItem />} spacing={0.9}>
                    {(cost.planned_material_lines || []).map((l: AnyRec, i: number) => (
                      <Stack key={`pl-${i}`} direction="row" justifyContent="space-between" spacing={1}>
                        <Typography variant="body2" color="text.secondary">
                          {l.name}, {num(l.qty)} {UNITS[l.unit] || l.unit}
                        </Typography>
                        <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                          {l.total !== null ? money(l.total, cost.currency) : "—"}
                        </Typography>
                      </Stack>
                    ))}
                    {(() => {
                      const toBuyNames: string[] = [];
                      const toBuyTotal = (p.materials || []).reduce((sum: number, pm: AnyRec) => {
                        const done = consumedByPm[pm.id] || 0;
                        const plannedVal = Number(pm.planned_qty || 0);
                        const reservedVal = Number(pm.reserved_qty || 0);
                        const freeVal = pm.material_id ? Number(pm.free_qty || 0) : 0;
                        const uncovered = Math.max(0, plannedVal - reservedVal - done);
                        const buyQty = pm.material_id ? Math.max(0, uncovered - freeVal) : uncovered;
                        const unitCost = pm.planned_unit_cost ?? pm.unit_cost;
                        if (buyQty <= 0) return sum;
                        const label = String(pm.material_name || pm.temp_name || "").trim();
                        if (label && !toBuyNames.includes(label)) toBuyNames.push(label);
                        if (unitCost == null) return sum;
                        return sum + buyQty * Number(unitCost);
                      }, 0);
                      return toBuyTotal > 0 || toBuyNames.length > 0 ? (
                        <Stack spacing={0.25}>
                          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
                              {t("К докупке по плану:")}
                            </Typography>
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
                              {toBuyTotal > 0 && (
                                <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600 }}>
                                  {money(toBuyTotal, cost.currency)}
                                </Typography>
                              )}
                              <Button
                                size="small"
                                variant="text"
                                onClick={() => void navigate({ to: "/profile", search: { tab: "shopping", fromProject: id } as never })}
                                sx={{ minHeight: 28, px: 0.75, fontSize: "0.78rem", whiteSpace: "nowrap" }}
                              >
                                {t("В покупки")} ›
                              </Button>
                            </Stack>
                          </Stack>
                          {toBuyNames.length > 0 && (
                            <Typography variant="caption" color="text.secondary">
                              {toBuyNames.join(", ")}
                            </Typography>
                          )}
                        </Stack>
                      ) : null;
                    })()}
                  </Stack>
                </>
              )}

              <Divider sx={{ my: 1.5 }} />
              <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                <Typography variant="h3">{t("Итого по факту")}</Typography>
                <Typography variant="h2" className="tabular-nums">
                  {money(cost.actual_total, cost.currency)}
                </Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                {t("План")}: {money(cost.planned_total, cost.currency)}
                {!finished && !cost.planned_duration_seconds ? ` (${t("без плана часов")})` : ""}
              </Typography>
            </CardContent>
          </Card>

          {/* Дополнительные расходы с удалением */}
          <Card>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <Typography variant="h4" sx={{ mb: 1.5 }}>
                {t("Дополнительные расходы")}
              </Typography>
              {visibleExpenses.length > 0 && (
                <List disablePadding sx={{ mb: canEdit ? 1.5 : 0 }}>
                  {visibleExpenses.map((ex: AnyRec, i: number) => (
                    <ListItem
                      key={ex.id}
                      divider={i < visibleExpenses.length - 1}
                      disableGutters
                      secondaryAction={
                        canEdit ? (
                          <IconButton
                            size="small"
                            color="default"
                            aria-label={t("Удалить расход?")}
                            onClick={() =>
                              scheduleDelete({
                                key: `exp:${ex.id}`,
                                message: t("Расход «{{name}}» в корзине", { name: ex.name }),
                                commit: async () => {
                                  await del(`/api/v1/projects/${id}/expenses/${ex.id}`);
                                  void qc.invalidateQueries({ queryKey: ["trash"] });
                                  invalidate();
                                },
                              })
                            }
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        ) : null
                      }
                    >
                      <ListItemText primary={ex.name} secondary={money(ex.amount, ex.currency)} />
                    </ListItem>
                  ))}
                </List>
              )}
              {canEdit && (
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                  <TextField
                    size="small"
                    label={t("Название расхода")}
                    value={expenseName}
                    onChange={(e) => setExpenseName(e.target.value)}
                    fullWidth
                  />
                  <TextField
                    size="small"
                    label={t("Сумма")}
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    slotProps={{ htmlInput: { inputMode: "decimal" } }}
                    sx={{ width: { sm: 140 } }}
                  />
                  <Button
                    variant="contained"
                    disabled={!expenseName.trim() || !(parseDecimal(expenseAmount) || 0)}
                    onClick={async () => {
                      const amt = parseDecimal(expenseAmount);
                      if (!expenseName.trim() || amt === null || amt <= 0) return;
                      await post(`/api/v1/projects/${id}/expenses`, {
                        name: expenseName.trim(),
                        amount: String(amt),
                      });
                      setExpenseName("");
                      setExpenseAmount("");
                      invalidate();
                      toast(t("Расход добавлен"));
                    }}
                    sx={{ flexShrink: 0, alignSelf: { xs: "flex-end", sm: "auto" } }}
                  >
                    {t("Добавить")}
                  </Button>
                </Stack>
              )}
            </CardContent>
          </Card>

          {/* Выкройки с отвязкой и быстрым выбором доли стоимости */}
          <Card>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="h4">{t("Выкройки")}</Typography>
                {canEdit && (
                  <Button
                    size="small"
                    variant="text"
                    startIcon={<AddIcon fontSize="small" />}
                    onClick={() => setNewPatternOpen(true)}
                  >
                    {t("Новая выкройка")}
                  </Button>
                )}
              </Stack>
              {visiblePatternLinks.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  {t("Выкройки не привязаны")}
                </Typography>
              ) : (
                <List disablePadding sx={{ mb: 1.5 }}>
                  {visiblePatternLinks.map((l: AnyRec, i: number) => {
                    const patMeta = (patternsQuery.data || []).find((x: AnyRec) => x.id === l.pattern_id);
                    const patName = l.pattern_name || patMeta?.name || t("Выкройка");
                    return (
                      <ListItem
                        key={l.id}
                        divider={i < visiblePatternLinks.length - 1}
                        disableGutters
                        secondaryAction={
                          canEdit ? (
                            <Stack direction="row" spacing={0.25}>
                              <IconButton
                                size="small"
                                aria-label={t("Изменить долю")}
                                onClick={() => {
                                  setEditPatternLink({ ...l, purchase_cost: l.purchase_cost ?? patMeta?.purchase_cost ?? null, pattern_name: patName });
                                  setEditPatternShareVal(l.cost_share != null ? String(l.cost_share) : "");
                                }}
                              >
                                <EditOutlinedIcon fontSize="small" />
                              </IconButton>
                              <IconButton
                                size="small"
                                color="default"
                                aria-label={t("Отвязать выкройку?")}
                                onClick={() =>
                                  scheduleDelete({
                                    key: `pat:${l.id}`,
                                    message: t("Выкройка «{{name}}» отвязана", { name: patName }),
                                    commit: async () => {
                                      await del(`/api/v1/projects/${id}/patterns/${l.id}`);
                                      invalidate();
                                    },
                                  })
                                }
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Stack>
                          ) : null
                        }
                      >
                        <ListItemText
                          primary={patName}
                          secondary={l.cost_share != null ? money(l.cost_share) : t("без учёта стоимости")}
                        />
                      </ListItem>
                    );
                  })}
                </List>
              )}
              {canEdit && (patternsQuery.data || []).length > 0 && (() => {
                const pickedPat = (patternsQuery.data || []).find((x: AnyRec) => x.id === patternId);
                const fullCost = pickedPat?.purchase_cost != null ? Number(pickedPat.purchase_cost) : 0;
                return (
                  <Stack spacing={1.25}>
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                      <FormControl size="small" fullWidth>
                        <InputLabel id="link-pattern-label">{t("Выкройка")}</InputLabel>
                        <Select
                          labelId="link-pattern-label"
                          label={t("Выкройка")}
                          value={patternId}
                          onChange={(e) => setPatternId(String(e.target.value))}
                        >
                          <MenuItem value="">{t("Выбрать выкройку")}</MenuItem>
                          {(patternsQuery.data || []).map((x: AnyRec) => (
                            <MenuItem key={x.id} value={x.id}>
                              {x.name}
                            </MenuItem>
                          ))}
                        </Select>
                      </FormControl>
                      <TextField
                        size="small"
                        label={t("Доля, {{currency}}", { currency: curSym })}
                        value={patternShare}
                        onChange={(e) => setPatternShare(e.target.value)}
                        slotProps={{ htmlInput: { inputMode: "decimal" } }}
                        sx={{ width: { sm: 140 } }}
                      />
                      <Button
                        variant="outlined"
                        disabled={!patternId}
                        onClick={async () => {
                          const share = parseDecimal(patternShare);
                          await post(`/api/v1/projects/${id}/patterns`, {
                            pattern_id: patternId,
                            cost_share: share !== null && share >= 0 ? String(share) : null,
                          });
                          setPatternId("");
                          setPatternShare("");
                          invalidate();
                          toast(t("Выкройка привязана"));
                        }}
                        sx={{ flexShrink: 0, alignSelf: { xs: "flex-end", sm: "auto" } }}
                      >
                        {t("Привязать")}
                      </Button>
                    </Stack>
                    {patternId && (
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                        <Chip
                          size="small"
                          clickable
                          label={t("0 {{currency}} (своя)", { currency: curSym })}
                          color={patternShare === "0" ? "primary" : "default"}
                          variant={patternShare === "0" ? "filled" : "outlined"}
                          onClick={() => setPatternShare("0")}
                        />
                        {fullCost > 0 && (
                          <>
                            <Chip
                              size="small"
                              clickable
                              label={`${t("Вся")} (${money(fullCost)})`}
                              onClick={() => setPatternShare(String(Math.round(fullCost)))}
                              variant="outlined"
                            />
                            <Chip
                              size="small"
                              clickable
                              label={`½ (${money(Math.round(fullCost / 2))})`}
                              onClick={() => setPatternShare(String(Math.round(fullCost / 2)))}
                              variant="outlined"
                            />
                            <Chip
                              size="small"
                              clickable
                              label={`⅓ (${money(Math.round(fullCost / 3))})`}
                              onClick={() => setPatternShare(String(Math.round(fullCost / 3)))}
                              variant="outlined"
                            />
                          </>
                        )}
                      </Stack>
                    )}
                  </Stack>
                );
              })()}
            </CardContent>
          </Card>
        </Stack>
      )}

      {/* TAB 3: Дневник и фото */}
      {tab === 3 && (
        <Stack spacing={2}>
          <Card>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="h3">{t("Галерея")}</Typography>
                <Button
                  component="label"
                  size="small"
                  variant="outlined"
                  disabled={pendingGallery.length > 0}
                  startIcon={pendingGallery.length > 0 ? <CircularProgress size={16} /> : <PhotoCameraOutlinedIcon />}
                >
                  {pendingGallery.length > 0 ? t("Загрузка…") : t("Добавить фото")}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={pendingGallery.length > 0}
                    hidden
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      e.target.value = "";
                      if (!files.length) return;
                      for (const f of files) {
                        const tempId = crypto.randomUUID();
                        const previewUrl = URL.createObjectURL(f);
                        setPendingGallery((prev) => [...prev, { id: tempId, url: previewUrl, percent: 0, phase: "uploading" }]);
                        try {
                          await uploadMedia(f, "project", id, (prog) => {
                            setPendingGallery((prev) => prev.map((x) => (x.id === tempId ? { ...x, ...prog } : x)));
                          });
                        } finally {
                          setPendingGallery((prev) => prev.filter((x) => x.id !== tempId));
                          try {
                            URL.revokeObjectURL(previewUrl);
                          } catch {
                            /* noop */
                          }
                        }
                      }
                      qc.invalidateQueries({ queryKey: ["project-media", id] });
                      invalidate();
                      toast(t("Фотографии добавлены в галерею"));
                    }}
                  />
                </Button>
              </Stack>
              {visibleGallery.length === 0 && pendingGallery.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("Пока нет фото")}
                </Typography>
              ) : (
                <Grid container spacing={1}>
                  {pendingGallery.map((pg) => (
                    <Grid key={pg.id} size={{ xs: 4, sm: 3 }}>
                      <Box
                        sx={{
                          position: "relative",
                          aspectRatio: "1 / 1",
                          borderRadius: "12px",
                          overflow: "hidden",
                          border: `1px solid ${theme.palette.primary.main}`,
                        }}
                      >
                        <Box component="img" src={pg.url} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
                        <Box
                          sx={{
                            position: "absolute",
                            inset: 0,
                            bgcolor: "rgba(0,0,0,0.48)",
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 0.5,
                          }}
                        >
                          <CircularProgress
                            size={28}
                            thickness={4.5}
                            variant={pg.phase === "processing" ? "indeterminate" : "determinate"}
                            value={pg.percent}
                            sx={{ color: "#fff" }}
                          />
                          <Typography variant="caption" sx={{ color: "#fff", fontWeight: 600 }}>
                            {pg.phase === "processing" ? "…" : `${pg.percent}%`}
                          </Typography>
                        </Box>
                      </Box>
                    </Grid>
                  ))}
                  {visibleGallery.map((x, i) => (
                    <Grid key={x.id} size={{ xs: 4, sm: 3 }}>
                      <Box sx={{ position: "relative" }}>
                        <Box
                          onPointerDown={() => void preloadImage(`/api/v1/media/${x.id}/content`, { priority: "high" })}
                          onMouseEnter={() => void preloadImage(`/api/v1/media/${x.id}/content`, { priority: "high" })}
                          onClick={() => setGalleryIndex(i)}
                          sx={{ cursor: "pointer" }}
                        >
                          <SwatchImage src={`/api/v1/media/${x.id}/content?variant=thumb`} alt={t("Фото изделия")} aspectRatio="1 / 1" borderRadius="12px" />
                        </Box>
                        {p.primary_media_id === x.id && (
                          <Box
                            sx={{
                              position: "absolute",
                              top: 6,
                              left: 6,
                              width: 24,
                              height: 24,
                              borderRadius: "50%",
                              bgcolor: "rgba(0,0,0,0.6)",
                              color: "#fff",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <StarIcon sx={{ fontSize: 14 }} />
                          </Box>
                        )}
                        <IconButton
                          size="small"
                          aria-label={t("Удалить фотографию")}
                          onClick={() =>
                            scheduleDelete({
                              key: `gal:${x.id}`,
                              message: t("Фотография в корзине"),
                              commit: async () => {
                                await del(`/api/v1/media/${x.id}`);
                                void qc.invalidateQueries({ queryKey: ["trash"] });
                                qc.invalidateQueries({ queryKey: ["project-media", id] });
                                invalidate();
                              },
                            })
                          }
                          sx={{
                            position: "absolute",
                            top: 4,
                            right: 4,
                            width: 26,
                            height: 26,
                            minWidth: 26,
                            minHeight: 26,
                            bgcolor: "rgba(0,0,0,0.6)",
                            color: "#fff",
                          }}
                        >
                          <DeleteOutlineIcon sx={{ fontSize: 15 }} />
                        </IconButton>
                      </Box>
                    </Grid>
                  ))}
                </Grid>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <Typography variant="h3" sx={{ mb: 1.5 }}>
                {t("Дневник пошива")}
              </Typography>
              <Stack spacing={1.25} sx={{ mb: 2 }}>
                <TextField
                  size="small"
                  multiline
                  rows={2}
                  label={t("Текст записи дневника")}
                  placeholder={t("Запись: примерка, проблема, изменение выкройки…")}
                  value={journalText}
                  onChange={(e) => setJournalText(e.target.value)}
                  fullWidth
                />
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button
                    component="label"
                    variant="outlined"
                    size="small"
                    disabled={!!journalUpload}
                    startIcon={journalUpload ? <CircularProgress size={16} /> : <PhotoCameraOutlinedIcon />}
                  >
                    {journalUpload
                      ? journalUpload.phase === "processing"
                        ? t("Обработка…")
                        : `${t("Загрузка…")} ${journalUpload.percent}%`
                      : t("Фото этапа")}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={!!journalUpload}
                      hidden
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (!f) return;
                        setJournalUpload({ percent: 0, phase: "uploading" });
                        try {
                          const media = await uploadMedia(f, "project", id, (prog) => {
                            setJournalUpload(prog);
                          });
                          await post(`/api/v1/projects/${id}/journal`, {
                            text: t("Фотография этапа"),
                            kind: "photo",
                            media_ids: [media.id],
                          });
                          qc.invalidateQueries({ queryKey: ["project-media", id] });
                          invalidate();
                        } finally {
                          setJournalUpload(null);
                        }
                      }}
                    />
                  </Button>
                  <Button
                    variant="contained"
                    size="small"
                    disabled={!journalText.trim()}
                    onClick={async () => {
                      await post(`/api/v1/projects/${id}/journal`, { text: journalText.trim(), kind: "note" });
                      setJournalText("");
                      invalidate();
                    }}
                  >
                    {t("В дневник")}
                  </Button>
                </Stack>
              </Stack>

              {visibleJournal.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("Записей пока нет.")}
                </Typography>
              ) : (
                <Stack spacing={1.25}>
                  {visibleJournal.map((j: AnyRec) => (
                    <Box key={j.id} sx={{ p: 1.5, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                        <Typography variant="caption" color="text.secondary">
                          {dateRu(j.created_at)}
                        </Typography>
                        <IconButton
                          size="small"
                          color="default"
                          aria-label={t("Удалить запись дневника?")}
                          onClick={() =>
                            scheduleDelete({
                              key: `jrn:${j.id}`,
                              message: t("Запись дневника в корзине"),
                              commit: async () => {
                                await del(`/api/v1/projects/${id}/journal/${j.id}`);
                                void qc.invalidateQueries({ queryKey: ["trash"] });
                                invalidate();
                              },
                            })
                          }
                          sx={{ mt: -0.75, mr: -0.75 }}
                        >
                          <DeleteOutlineIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Stack>
                      <Typography variant="body2" sx={{ mt: 0.25 }}>
                        {j.text}
                      </Typography>
                      {(j.media_ids || []).length > 0 && (
                        <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: "wrap" }}>
                          {j.media_ids.map((mid: string) => {
                            const idx = journalImages.findIndex((im: { mid: string }) => im.mid === mid);
                            return (
                              <Box
                                key={mid}
                                component="button"
                                type="button"
                                aria-label={t("Открыть фотографию этапа")}
                                onPointerDown={() => void preloadImage(`/api/v1/media/${mid}/content`, { priority: "high" })}
                                onMouseEnter={() => void preloadImage(`/api/v1/media/${mid}/content`, { priority: "high" })}
                                onClick={() => idx >= 0 && setJournalLightbox(idx)}
                                sx={{ border: 0, p: 0, bgcolor: "transparent", cursor: "pointer", width: 120 }}
                              >
                                <SwatchImage
                                  src={`/api/v1/media/${mid}/content?variant=thumb`}
                                  alt={t("Этап пошива")}
                                  aspectRatio="1 / 1"
                                  borderRadius="12px"
                                />
                              </Box>
                            );
                          })}
                        </Stack>
                      )}
                    </Box>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Stack>
      )}

      {/* Диалог статуса: ТОЛЬКО допустимые переходы! */}
      <ResponsiveSheet open={statusOpen} onClose={() => setStatusOpen(false)} title={t("Статус изделия")} maxWidth="xs">
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {statusChoices.map((key) => (
            <Chip
              key={key}
              label={PROJECT_STATUSES[key] || key}
              clickable
              color={p.status === key ? "primary" : "default"}
              variant={p.status === key ? "filled" : "outlined"}
              onClick={async () => {
                if (key === p.status) {
                  setStatusOpen(false);
                  return;
                }
                if (key === "completed") {
                  setStatusOpen(false);
                  openComplete();
                  return;
                }
                await patch(`/api/v1/projects/${id}`, { status: key });
                invalidate();
                setStatusOpen(false);
                toast(t("Статус изменён"));
              }}
            />
          ))}
        </Stack>
      </ResponsiveSheet>

      {/* Редактирование основных полей изделия (частичный PATCH!) */}
      <ResponsiveSheet
        open={editOpen && !!editForm}
        onClose={() => setEditOpen(false)}
        title={t("Редактировать изделие")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={!editForm?.name?.trim()}
            onClick={async () => {
              const plannedH = parseDecimal(editForm.planned_hours);
              await patch(`/api/v1/projects/${id}`, {
                name: editForm.name.trim(),
                project_type: editForm.project_type,
                size: editForm.size.trim(),
                description: editForm.description.trim(),
                notes: editForm.notes.trim(),
                planned_duration_seconds: plannedH !== null && plannedH >= 0 ? Math.round(plannedH * 3600) : null,
              });
              setEditOpen(false);
              invalidate();
              toast(t("Изделие обновлено"));
            }}
          >
            {t("Сохранить")}
          </Button>
        }
      >
        {editForm && (
          <Stack spacing={2}>
            <TextField label={t("Название")} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} fullWidth />
            <Stack direction="row" spacing={1.5}>
              <FormControl fullWidth>
                <InputLabel id="edit-proj-type">{t("Тип изделия")}</InputLabel>
                <Select
                  labelId="edit-proj-type"
                  label={t("Тип изделия")}
                  value={editForm.project_type}
                  onChange={(e) => setEditForm({ ...editForm, project_type: String(e.target.value) })}
                >
                  {projectTypes.map((pt) => (
                    <MenuItem key={pt} value={pt}>
                      {pt}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField label={t("Размер")} value={editForm.size} onChange={(e) => setEditForm({ ...editForm, size: e.target.value })} sx={{ width: 130 }} />
            </Stack>
            <TextField
              label={t("Плановое время, ч")}
              value={editForm.planned_hours}
              onChange={(e) => setEditForm({ ...editForm, planned_hours: e.target.value })}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
            <TextField label={t("Описание")} multiline rows={2} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} fullWidth />
            <TextField label={t("Заметка или комментарий")} multiline rows={2} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} fullWidth />
          </Stack>
        )}
      </ResponsiveSheet>

      {/* Действие над материалом: План / Резерв / Списание (с выбором отреза!) */}
      <ResponsiveSheet
        open={!!rowAction}
        onClose={() => setRowAction(null)}
        title={
          rowAction?.kind === "plan"
            ? t("Плановый расход")
            : rowAction?.kind === "reserve"
              ? t("Зарезервировать")
              : t("Списать факт")
        }
        maxWidth="xs"
        footer={
          rowAction ? (
            <Button
              variant="contained"
              fullWidth
              onClick={async () => {
                const { kind, pm } = rowAction;
                const qVal = parseDecimal(rowQty);
                if (qVal === null || (kind === "plan" ? qVal < 0 : qVal <= 0)) {
                  toast(t("Укажите корректное количество"), "error");
                  return;
                }
                try {
                  const matLabel = pm.material_name || pm.temp_name || "";
                  if (kind === "plan") {
                    const res = await mutateOfflineSafe(
                      "PATCH",
                      `/api/v1/projects/${id}/materials/${pm.id}`,
                      {
                        material_id: pm.material_id || null,
                        temp_name: pm.temp_name || "",
                        planned_qty: String(qVal),
                        unit: pm.unit,
                        planned_unit_cost: pm.planned_unit_cost ?? null,
                      },
                      t("queue.updatePlan", { name: matLabel }),
                    );
                    toast(res.queued ? t("queue.savedOffline") : t("План обновлён"), res.queued ? "info" : "success");
                  } else if (kind === "reserve") {
                    const res = await mutateOfflineSafe(
                      "POST",
                      "/api/v1/reservations",
                      {
                        project_id: id,
                        material_id: pm.material_id,
                        qty: String(qVal),
                        unit: pm.unit,
                        project_material_id: pm.id,
                        batch_id: rowBatchId || null,
                        cut_id: rowCutId || null,
                      },
                      t("queue.reserve", { name: matLabel }),
                    );
                    toast(res.queued ? t("queue.savedOffline") : t("Отложено под изделие"), res.queued ? "info" : "success");
                  } else {
                    const waste = parseDecimal(rowWaste) ?? 0;
                    const res = await mutateOfflineSafe(
                      "POST",
                      `/api/v1/projects/${id}/consumptions`,
                      {
                        material_id: pm.material_id,
                        project_material_id: pm.id,
                        actual_qty: String(qVal),
                        waste_qty: String(Math.max(0, waste)),
                        unit: pm.unit,
                        cut_id: rowCutId || null,
                        idempotency_key: crypto.randomUUID(),
                      },
                      t("queue.consume", { name: matLabel }),
                    );
                    toast(res.queued ? t("queue.savedOffline") : t("Фактический расход записан"), res.queued ? "info" : "success");
                  }
                  setRowAction(null);
                  invalidate();
                } catch (e) {
                  toastError(e, t("common.error"));
                }
              }}
            >
              {t("Сохранить")}
            </Button>
          ) : undefined
        }
      >
        {rowAction && (
          <Stack spacing={2}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {rowAction.pm.material_name || rowAction.pm.temp_name}
            </Typography>
            <TextField
              label={`${t("Количество")} (${UNITS[rowAction.pm.unit] || rowAction.pm.unit})`}
              value={rowQty}
              onChange={(e) => setRowQty(e.target.value)}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
            {rowAction.kind === "reserve" && (availableBatchesForReserve.length > 1 || activeCutsForConsume.length > 0) && (
              <>
                {availableBatchesForReserve.length > 1 && (
                  <FormControl fullWidth>
                    <InputLabel id="reserve-batch-label">{t("Партия")}</InputLabel>
                    <Select
                      labelId="reserve-batch-label"
                      label={t("Партия")}
                      value={rowBatchId}
                      onChange={(e) => setRowBatchId(String(e.target.value))}
                    >
                      <MenuItem value="">{t("Автоматически (сначала ранняя)")}</MenuItem>
                      {availableBatchesForReserve.map((b) => {
                        const bUnit = UNITS[b.unit] || b.unit;
                        const freeB = Math.max(0, Number(b.remaining_qty ?? b.qty_received) - Number(b.reserved_qty || 0));
                        return (
                          <MenuItem key={b.id} value={b.id}>
                            {dateRu(b.purchased_at)}, {num(freeB)} {bUnit}
                            {b.unit_cost != null ? ` (${money(b.unit_cost, b.currency)}/${bUnit})` : ""}
                          </MenuItem>
                        );
                      })}
                    </Select>
                  </FormControl>
                )}
                {activeCutsForConsume.length > 0 && (
                  <FormControl fullWidth>
                    <InputLabel id="reserve-cut-label">{t("Выбрать отрез (необязательно)")}</InputLabel>
                    <Select
                      labelId="reserve-cut-label"
                      label={t("Выбрать отрез (необязательно)")}
                      value={rowCutId}
                      onChange={(e) => setRowCutId(String(e.target.value))}
                    >
                      <MenuItem value="">{t("Автоматически")}</MenuItem>
                      {activeCutsForConsume.map((c) => (
                        <MenuItem key={c.id} value={c.id}>
                          {num(Number((c.remaining_length_mm / 1000).toFixed(2)))} {t("м")} × {mmToCm(c.width_mm)} {t("см")}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
              </>
            )}
            {rowAction.kind === "consume" && (
              <>
                <TextField
                  label={t("Отходы")}
                  value={rowWaste}
                  onChange={(e) => setRowWaste(e.target.value)}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
                {activeCutsForConsume.length > 0 && (
                  <FormControl fullWidth>
                    <InputLabel id="consume-cut-label">{t("Выбрать отрез (необязательно)")}</InputLabel>
                    <Select
                      labelId="consume-cut-label"
                      label={t("Выбрать отрез (необязательно)")}
                      value={rowCutId}
                      onChange={(e) => setRowCutId(String(e.target.value))}
                    >
                      <MenuItem value="">{t("Автоматически")}</MenuItem>
                      {activeCutsForConsume.map((c) => (
                        <MenuItem key={c.id} value={c.id}>
                          {(c.remaining_length_mm / 1000).toFixed(2)} {t("м")} - {mmToCm(c.width_mm)} {t("см")}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
              </>
            )}
          </Stack>
        )}
      </ResponsiveSheet>

      {/* Меню действий над материалом изделия */}
      <Menu
        anchorEl={matMenu?.anchor || null}
        open={Boolean(matMenu)}
        onClose={() => setMatMenu(null)}
      >
        {matMenu?.pm && canEdit && (
          <MenuItem
            onClick={() => {
              const targetPm = matMenu.pm;
              setMatMenu(null);
              setRowAction({ kind: "plan", pm: targetPm });
              setRowQty(targetPm.planned_qty ? formatEditableDecimal(targetPm.planned_qty) : "");
              setRowWaste("");
              setRowBatchId("");
              setRowCutId("");
            }}
          >
            <ListItemIcon>
              <EditOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("План")}</ListItemText>
          </MenuItem>
        )}
        {matMenu?.pm?.material_id && canEdit && !finished && Number(matMenu.pm.free_qty || 0) > 0 && (
          <MenuItem
            onClick={() => {
              const targetPm = matMenu.pm;
              const rest = Math.max(0, Number(targetPm.planned_qty || 0) - Number(targetPm.reserved_qty || 0));
              setMatMenu(null);
              setRowAction({ kind: "reserve", pm: targetPm });
              setRowQty(rest > 0 ? formatEditableDecimal(Math.min(rest, Number(targetPm.free_qty || 0))) : "");
              setRowWaste("");
              setRowBatchId("");
              setRowCutId("");
            }}
          >
            <ListItemIcon>
              <ArchiveOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Отложить")}</ListItemText>
          </MenuItem>
        )}
        {matMenu?.pm?.material_id && canEdit && Number(matMenu.pm.actual_qty || 0) > 0 && (
          <MenuItem
            onClick={() => {
              const targetPm = matMenu.pm;
              setMatMenu(null);
              setRowAction({ kind: "consume", pm: targetPm });
              setRowQty("");
              setRowWaste("");
              setRowBatchId("");
              setRowCutId("");
            }}
          >
            <ListItemIcon>
              <CheckCircleOutlineIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Списать")}</ListItemText>
          </MenuItem>
        )}
        {matMenu?.pm && canEdit && <Divider />}
        <MenuItem
          onClick={() => {
            const targetPm = matMenu?.pm;
            setMatMenu(null);
            if (!targetPm) return;
            deleteMaterialWithUndo(targetPm);
          }}
        >
          <ListItemIcon>
            <DeleteOutlineIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary={t("Убрать из изделия")}
            secondary={
              matMenu?.pm && (consumedByPm[matMenu.pm.id] || 0) > 0
                ? t("Вернёт {{qty}} {{unit}} на склад", {
                    qty: num(consumedByPm[matMenu.pm.id]),
                    unit: UNITS[matMenu.pm.unit] || matMenu.pm.unit,
                  })
                : matMenu?.pm?.material_id && Number(matMenu.pm.reserved_qty || 0) > 0
                  ? t("Отложенное вернётся на склад")
                  : undefined
            }
          />
        </MenuItem>
      </Menu>

      {/* Изменить ставку */}
      <ResponsiveSheet
        open={rateOpen}
        onClose={() => setRateOpen(false)}
        title={t("Ставка изделия, {{currency}}/ч", { currency: curSym })}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            onClick={async () => {
              const val = rateInput.trim() ? parseDecimal(rateInput) : null;
              if (rateInput.trim() && (val === null || val < 0)) {
                toast(t("Ставка должна быть числом"), "error");
                return;
              }
              await patch(`/api/v1/projects/${id}`, { hourly_rate: val });
              setRateOpen(false);
              invalidate();
              toast(t("Ставка изделия сохранена"));
            }}
          >
            {t("Сохранить ставку")}
          </Button>
        }
      >
        <TextField
          label={t("Ставка изделия, {{currency}}/ч", { currency: curSym })}
          value={rateInput}
          onChange={(e) => setRateInput(e.target.value)}
          slotProps={{ htmlInput: { inputMode: "decimal" } }}
          helperText={t("Новые сессии возьмут эту ставку. Уже записанное время и завершённые изделия не изменятся.")}
          fullWidth
        />
      </ResponsiveSheet>

      {/* Исправить завершённую сессию */}
      <ResponsiveSheet
        open={!!editSid}
        onClose={() => setEditSid(null)}
        title={t("Исправить время")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            onClick={async () => {
              const mins = parseDecimal(editMin);
              if (!editSid || mins === null || mins <= 0) return;
              await patch(`/api/v1/work-sessions/${editSid}`, { duration_seconds: Math.round(mins * 60) });
              setEditSid(null);
              invalidate();
              toast(t("Время исправлено"));
            }}
          >
            {t("Сохранить")}
          </Button>
        }
      >
        <TextField
          label={t("Длительность в минутах")}
          value={editMin}
          onChange={(e) => setEditMin(e.target.value)}
          slotProps={{ htmlInput: { inputMode: "numeric" } }}
          fullWidth
        />
      </ResponsiveSheet>

      {/* Завершение изделия с живым итогом, округлёнными числами и защитой от 0-остатков */}
      <ResponsiveSheet
        open={completeOpen}
        onClose={() => setCompleteOpen(false)}
        title={t("Завершение изделия")}
        footer={
          <Button variant="contained" fullWidth disabled={completing} onClick={() => void doComplete()}>
            {completing
              ? t("Сохранение…")
              : mine
                ? t("Остановить таймер и завершить")
                : t("Завершить и зафиксировать")}
          </Button>
        }
      >
        <Stack spacing={2}>
          {mine && (
            <Alert severity="info">
              {t("На изделие действует активный таймер. Остановить его и завершить?")}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary">
            {t("Укажите фактический расход. Неиспользованные резервы освободятся, рабочее время зафиксируется, а себестоимость сохранится снимком.")}
          </Typography>
          {(p.materials || [])
            .filter((pm: AnyRec) => pm.material_id)
            .map((pm: AnyRec) => {
              const outOfStock = Number(pm.actual_qty || 0) <= 0;
              return (
                <TextField
                  key={pm.id}
                  label={t("{{name}} (план {{qty}} {{unit}}, уже списано {{used}})", {
                    name: pm.material_name,
                    qty: num(pm.planned_qty),
                    unit: UNITS[pm.unit] || pm.unit,
                    used: num(consumedByPm[pm.id] || 0),
                  })}
                  value={completeQtys[pm.id] || ""}
                  onChange={(e) => setCompleteQtys({ ...completeQtys, [pm.id]: e.target.value })}
                  helperText={outOfStock ? t("Нет в наличии — списание пропущено") : undefined}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              );
            })}
          <Box sx={{ p: 2, borderRadius: "14px", bgcolor: theme.md3.surfaceContainerLow }}>
            <Stack spacing={0.75}>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Зафиксированное время")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{durationRu(cost.actual_duration_seconds || 0)}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Стоимость работы")}</Typography>
                <Typography variant="body2" className="tabular-nums">{money(cost.labor_cost, cost.currency)}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Материалы (факт)")}</Typography>
                <Typography variant="body2" className="tabular-nums">
                  {money(Number(cost.actual_materials || 0) + extraConsumedCost, cost.currency)}
                </Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Расходы")}</Typography>
                <Typography variant="body2" className="tabular-nums">{money(cost.expenses_total, cost.currency)}</Typography>
              </Stack>
              <Divider sx={{ my: 0.5 }} />
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("Предварительный итог")}</Typography>
                <Typography variant="subtitle1" className="tabular-nums" sx={{ fontWeight: 700 }}>
                  {money(livePreviewTotal, cost.currency)}
                </Typography>
              </Stack>
            </Stack>
          </Box>
        </Stack>
      </ResponsiveSheet>

      <AddMaterialDialog
        projectId={id}
        open={addMatOpen}
        onClose={() => setAddMatOpen(false)}
        projectCompleted={finished}
        existingMaterialIds={visibleMaterials.map((x: AnyRec) => x.material_id).filter(Boolean)}
      />

      {/* После завершения изделия — сразу перевести связанный заказ и закрыть долг */}
      {postCompleteOrder && (() => {
        const balance = Number(postCompleteOrder.balance_due || 0);
        const ordCur = postCompleteOrder.currency || cost.currency || "KZT";
        const updateLinkedOrder = async (nextStatus: "ready" | "issued") => {
          if (updatingOrder) return;
          setUpdatingOrder(true);
          try {
            const body: AnyRec = { status: nextStatus };
            if (nextStatus === "issued" && closeOrderDebt && balance > 0) {
              body.prepayment = postCompleteOrder.total_price;
            }
            await patch(`/api/v1/orders/${postCompleteOrder.id}`, body);
            invalidate();
            setPostCompleteOrder(null);
            toast(nextStatus === "issued" ? t("Заказ отмечен как выданный") : t("Заказ переведён в «Готов»"));
          } catch (e) {
            toastError(e, t("common.error"));
          } finally {
            setUpdatingOrder(false);
          }
        };
        return (
          <ResponsiveSheet
            open
            onClose={() => setPostCompleteOrder(null)}
            title={t("Изделие готово")}
            maxWidth="xs"
            footer={
              <Stack spacing={1}>
                <Button
                  variant="contained"
                  fullWidth
                  disabled={updatingOrder}
                  onClick={() => void updateLinkedOrder("issued")}
                >
                  {t("Выдан клиенту")}
                </Button>
                {postCompleteOrder.status !== "ready" && (
                  <Button
                    variant="outlined"
                    fullWidth
                    disabled={updatingOrder}
                    onClick={() => void updateLinkedOrder("ready")}
                  >
                    {t("Заказ готов")}
                  </Button>
                )}
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button
                    variant="text"
                    size="small"
                    onClick={() => {
                      const oid = postCompleteOrder.id;
                      setPostCompleteOrder(null);
                      void navigate({ to: "/projects", search: { tab: "orders", orderId: oid } as never });
                    }}
                  >
                    {t("Открыть заказ")}
                  </Button>
                  <Button variant="text" size="small" color="inherit" onClick={() => setPostCompleteOrder(null)}>
                    {t("Позже")}
                  </Button>
                </Stack>
              </Stack>
            }
          >
            <Stack spacing={1.25}>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {postCompleteOrder.client_name}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t("Заказ")}: {ORDER_STATUSES[postCompleteOrder.status] || postCompleteOrder.status}
                {" · "}
                {balance > 0
                  ? t("Остаток оплаты: {{sum}}", { sum: money(balance, ordCur) })
                  : t("Оплачен полностью")}
              </Typography>
              {balance > 0 && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={closeOrderDebt}
                      onChange={(e) => setCloseOrderDebt(e.target.checked)}
                    />
                  }
                  label={t("Закрыть долг {{sum}}", { sum: money(balance, ordCur) })}
                />
              )}
            </Stack>
          </ResponsiveSheet>
        );
      })()}

      {/* Привязать изделие к существующему или новому заказу */}
      {linkOrderOpen && (
        <ResponsiveSheet
          open
          onClose={() => setLinkOrderOpen(false)}
          title={t("Привязать к заказу")}
          maxWidth="xs"
          footer={
            <Button
              variant="contained"
              fullWidth
              onClick={() => {
                setLinkOrderOpen(false);
                void navigate({ to: "/projects", search: { tab: "orders", add: "order", projectId: id } as never });
              }}
            >
              {t("Новый заказ")}
            </Button>
          }
        >
          {activeOrdersForLinkQuery.isPending ? (
            <Skeleton variant="rectangular" height={120} sx={{ borderRadius: 3 }} />
          ) : (() => {
            const list = ((activeOrdersForLinkQuery.data?.items || []) as AnyRec[]).filter(
              (o) => !o.archived && !["issued", "cancelled"].includes(o.status),
            );
            if (list.length === 0) {
              return (
                <Typography variant="body2" color="text.secondary">
                  {t("Активных заказов нет. Создайте новый заказ для этого изделия.")}
                </Typography>
              );
            }
            return (
              <Stack spacing={1}>
                {list.map((o) => {
                  const existingIds = (o.project_ids || []).map(String);
                  return (
                    <Card key={o.id} variant="outlined">
                      <CardActionArea
                        disabled={linkingOrderId !== null}
                        onClick={async () => {
                          if (linkingOrderId !== null) return;
                          setLinkingOrderId(o.id);
                          try {
                            const nextIds = existingIds.includes(id) ? existingIds : [...existingIds, id];
                            await patch(`/api/v1/orders/${o.id}`, {
                              project_ids: nextIds,
                              current_project_id: id,
                            });
                            invalidate();
                            setLinkOrderOpen(false);
                            toast(t("orders.projectLinked"));
                          } catch (e) {
                            toastError(e, t("common.error"));
                          } finally {
                            setLinkingOrderId(null);
                          }
                        }}
                      >
                        <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                            <Box sx={{ minWidth: 0 }}>
                              <Typography variant="subtitle2" noWrap sx={{ fontWeight: 600 }}>
                                {o.client_name}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {ORDER_STATUSES[o.status] || o.status}
                                {o.deadline ? ` · ${t("срок")} ${dateRu(o.deadline)}` : ""}
                                {existingIds.length > 0 ? ` · ${t("изделий")}: ${existingIds.length}` : ""}
                              </Typography>
                            </Box>
                            <ChevronRightIcon color="action" fontSize="small" />
                          </Stack>
                        </CardContent>
                      </CardActionArea>
                    </Card>
                  );
                })}
              </Stack>
            );
          })()}
        </ResponsiveSheet>
      )}

      {galleryIndex !== null && galleryImages.length > 0 && (
        <Lightbox
          images={galleryImages}
          index={galleryIndex}
          onClose={() => setGalleryIndex(null)}
          onIndex={setGalleryIndex}
        >
          {visibleGallery[galleryIndex] && p.primary_media_id !== visibleGallery[galleryIndex].id && (
            <Button
              variant="contained"
              onClick={async () => {
                await patch(`/api/v1/projects/${id}`, { primary_media_id: visibleGallery[galleryIndex].id });
                qc.invalidateQueries({ queryKey: ["project-media", id] });
                invalidate();
                toast(t("Главное фото изделия обновлено"));
              }}
            >
              {t("Сделать главным фото")}
            </Button>
          )}
        </Lightbox>
      )}

      {journalLightbox !== null && journalImages.length > 0 && (
        <Lightbox
          images={journalImages}
          index={journalLightbox}
          onClose={() => setJournalLightbox(null)}
          onIndex={setJournalLightbox}
        />
      )}

      {!readOnly && (
        <MobileBottomBar>
          {!finished ? (
            <>
              <Button
                variant="outlined"
                aria-label={t("Завершить изделие")}
                onClick={openComplete}
                sx={{ flex: 1, minHeight: 46, whiteSpace: "nowrap" }}
              >
                {t("Завершить")}
              </Button>
              {!mine ? (
                <Button
                  variant="contained"
                  startIcon={<PlayArrowIcon />}
                  onClick={() => void startTimerForThis()}
                  sx={{ flex: 1.35, minHeight: 46, whiteSpace: "nowrap" }}
                >
                  {activeSession ? t("Переключить таймер") : t("Запустить таймер")}
                </Button>
              ) : (
                <>
                  <Button
                    variant="contained"
                    startIcon={mine.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                    onClick={() => void pauseOrResumeMine()}
                    sx={{ flex: 1.35, minHeight: 46, whiteSpace: "nowrap" }}
                  >
                    <span className="tabular-nums">{clock(elapsedNow)}</span>
                  </Button>
                  <IconButton
                    aria-label={t("timer.stopSession")}
                    onClick={() => void actTimer("complete", { session_id: mine.id }, null)}
                    sx={{
                      width: 46,
                      height: 46,
                      flexShrink: 0,
                      border: `1px solid ${theme.md3.outlineVariant}`,
                      bgcolor: theme.md3.surfaceContainerLow,
                    }}
                  >
                    <StopIcon fontSize="small" />
                  </IconButton>
                </>
              )}
            </>
          ) : (
            <Button
              variant="contained"
              fullWidth
              startIcon={<ContentCopyOutlinedIcon />}
              sx={{ minHeight: 46 }}
              onClick={async () => {
                const copy = await post<AnyRec>(`/api/v1/projects/${id}/duplicate`, {});
                qc.invalidateQueries({ queryKey: ["projects"] });
                void navigate({ to: "/projects/$id", params: { id: copy.id } });
              }}
            >
              {t("Повторить изделие")}
            </Button>
          )}
        </MobileBottomBar>
      )}

      {/* Шторка выбора / создания выкройки (доступна на любой вкладке) */}
      <ResponsiveSheet
        open={patternPickerOpen}
        onClose={() => setPatternPickerOpen(false)}
        title={t("Привязать выкройку")}
        maxWidth="xs"
        footer={
          <Button
            variant="outlined"
            fullWidth
            startIcon={<AddIcon />}
            onClick={() => {
              setPatternPickerOpen(false);
              setNewPatternOpen(true);
            }}
          >
            {t("Новая выкройка")}
          </Button>
        }
      >
        {(patternsQuery.data || []).length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
            {t("Выкроек пока нет — создайте первую прямо сейчас.")}
          </Typography>
        ) : (
          <Stack spacing={0.75}>
            {(patternsQuery.data || []).map((pat: AnyRec) => {
              const alreadyLinked = visiblePatternLinks.some((l: AnyRec) => l.pattern_id === pat.id);
              return (
                <Card key={pat.id} sx={{ bgcolor: theme.md3.surfaceContainerLow, opacity: alreadyLinked ? 0.6 : 1 }}>
                  <CardActionArea
                    disabled={alreadyLinked}
                    onClick={async () => {
                      await post(`/api/v1/projects/${id}/patterns`, {
                        pattern_id: pat.id,
                        cost_share: pat.purchase_cost != null ? String(pat.purchase_cost) : null,
                      });
                      setPatternPickerOpen(false);
                      invalidate();
                      toast(t("Выкройка привязана"));
                    }}
                    sx={{ px: 1.5, py: 1.1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                        {pat.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {[pat.sizes ? `${t("Разм.")} ${pat.sizes}` : "", pat.recommended_usage || ""].filter(Boolean).join(" · ") || t("Выкройка")}
                      </Typography>
                    </Box>
                    {alreadyLinked ? (
                      <Chip size="small" label={t("Привязана")} />
                    ) : pat.purchase_cost != null ? (
                      <Typography variant="caption" className="tabular-nums" sx={{ fontWeight: 600, flexShrink: 0 }}>
                        {money(pat.purchase_cost)}
                      </Typography>
                    ) : null}
                  </CardActionArea>
                </Card>
              );
            })}
          </Stack>
        )}
      </ResponsiveSheet>

      {/* Создание новой выкройки прямо из изделия с автопривязкой */}
      <PatternFormSheet
        open={newPatternOpen}
        editing={null}
        onClose={() => setNewPatternOpen(false)}
        onSaved={async (saved) => {
          if (!saved?.id) return;
          await post(`/api/v1/projects/${id}/patterns`, {
            pattern_id: saved.id,
            cost_share: saved.purchase_cost != null ? String(saved.purchase_cost) : null,
          });
          invalidate();
          toast(t("Выкройка создана и привязана"));
        }}
      />

      {/* Редактирование доли стоимости уже привязанной выкройки */}
      {editPatternLink && (() => {
        const fullCost = editPatternLink.purchase_cost != null ? Number(editPatternLink.purchase_cost) : 0;
        const saveShare = async (rawVal: string) => {
          const parsed = parseDecimal(rawVal);
          await patch(`/api/v1/projects/${id}/patterns/${editPatternLink.id}`, {
            cost_share: parsed !== null && parsed >= 0 ? String(parsed) : null,
          });
          setEditPatternLink(null);
          invalidate();
          toast(t("Доля стоимости обновлена"));
        };
        return (
          <ResponsiveSheet
            open
            onClose={() => setEditPatternLink(null)}
            title={`${t("Доля выкройки")}: ${editPatternLink.pattern_name}`}
            maxWidth="xs"
            footer={
              <Button variant="contained" fullWidth onClick={() => void saveShare(editPatternShareVal)}>
                {t("Сохранить")}
              </Button>
            }
          >
            <Stack spacing={1.5}>
              <TextField
                size="small"
                label={t("Доля, {{currency}}", { currency: curSym })}
                value={editPatternShareVal}
                onChange={(e) => setEditPatternShareVal(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                <Chip size="small" clickable label={t("0 {{currency}} (своя)", { currency: curSym })} onClick={() => void saveShare("0")} variant="outlined" />
                {fullCost > 0 && (
                  <>
                    <Chip size="small" clickable label={`${t("Вся")} (${money(fullCost)})`} onClick={() => void saveShare(String(Math.round(fullCost)))} variant="outlined" />
                    <Chip size="small" clickable label={`½ (${money(Math.round(fullCost / 2))})`} onClick={() => void saveShare(String(Math.round(fullCost / 2)))} variant="outlined" />
                    <Chip size="small" clickable label={`⅓ (${money(Math.round(fullCost / 3))})`} onClick={() => void saveShare(String(Math.round(fullCost / 3)))} variant="outlined" />
                  </>
                )}
              </Stack>
            </Stack>
          </ResponsiveSheet>
        );
      })()}
    </Box>
  );
}

export function ProjectDetailRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <ProjectDetailPage id={id} />;
}
