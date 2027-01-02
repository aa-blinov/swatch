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
import CloseIcon from "@mui/icons-material/Close";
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
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../lib/i18n";
import { celebrate } from "../../lib/motion";

import { LoadFailed } from "../../components/LoadFailed";
import { MobileBottomBar } from "../../components/MobileBottomBar";
import { PatternFormSheet } from "../patterns/PatternFormSheet";

import { DetailsToggle } from "../../components/DetailsToggle";
import { Lightbox } from "../../components/Lightbox";
import { LeaveGuard } from "../../components/LeaveGuard";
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
  dayInput,
  dayIso,
  durationRu,
  money,
  num,
  unitFor,
} from "../../lib/format";
import { DEFAULT_PROJECT_TYPES } from "../../lib/projectTypes";
import { CloseOrderSheet, needsCloseQuestion } from "./CloseOrderSheet";
import { TakePreview } from "./TakePreview";
import { PriceCard, factFromPlanText, fromPlanText, reservedAbovePlan } from "./PriceCard";
import { badNumber, toast, toastError, useMe, useStages } from "../../lib/hooks";
import { mutateOfflineSafe } from "../../lib/offline";
import { useDraft } from "../../lib/useDraft";
import { preloadImage } from "../../lib/imagePreload";
import { fromList } from "../../lib/fromList";
import { useUndoDelete } from "../../lib/useUndoDelete";
import { apiUrl, openExternal } from "../../platform";
import { useActiveSession, useNowTicking } from "../timer/useTimer";
import { PHOTO_DIM, onDark, onPhoto } from "../../theme/overlay";
import { statusColors } from "../../lib/statusColors";

type RowActionKind = "plan" | "reserve" | "consume";

const SESSION_STATUS: Record<string, string> = {
  completed: "Завершено",
  running: "В работе",
  paused: "Пауза",
};

/** Остаток и длина куска: нужны в момент действия, а не в списке. */
function rowActionHint(pm: AnyRec, t: (key: string) => string): string | undefined {
  if (!pm.material_id) return undefined;
  const unit = UNITS[pm.unit] || pm.unit;
  const free = Number(pm.free_qty || 0);
  const piece = Number(pm.max_free_piece || 0);
  const parts = [`${t("Всего свободно")} ${num(free)} ${unit}`];
  if (Number(pm.pieces_count || 0) > 1 && piece > 0 && piece < free) {
    parts[0] += ` (${t("до")} ${num(piece)} ${unit} ${t("куском")})`;
  }
  return parts.join(", ");
}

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
    queryKey: ["materials", "picker-all"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=200"),
    enabled: open,
  });

  const [mode, setMode] = useState<"catalog" | "temp">("catalog");
  const [picked, setSelected] = useState<AnyRec | null>(null);
  // Остаток мог обновиться, пока окно открыто: берём свежую запись
  const selected = picked && (((catalog.data?.items || []) as AnyRec[]).find((x) => x.id === picked.id) ?? picked);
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
    qc.invalidateQueries({ queryKey: ["material"] });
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
            <Stack spacing={1.5} data-draft="off">
              <TextField
                size="small"
                placeholder={t("Поиск материала…")}
                value={pickerQ}
                onChange={(e) => setPickerQ(e.target.value)}
                slotProps={{
                  htmlInput: { "aria-label": t("Поиск материала…") },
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
                                  fontSize: "0.6875rem",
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
                                  fontSize: "0.6875rem",
                                  bgcolor: theme.md3.errorContainer,
                                  color: theme.md3.onErrorContainer,
                                }}
                              />
                            ) : null}
                          </Box>
                          <Box sx={{ p: 0.75 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, lineHeight: 1.25, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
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
                  {t("Фактически:")} {num(selected.actual_qty)} {UNITS[selected.base_unit]} — {t("свободно:")}{" "}
                  {num(selected.free_qty)} {UNITS[selected.base_unit]}
                  {selected.unit_cost ? ` — ${money(selected.unit_cost)}/${UNITS[selected.base_unit]}` : ""}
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
                  {t("Нет свободного остатка — позиция попадёт в список покупок")}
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
                label={projectCompleted ? t("Сразу списать со склада в расход") : t("Отложить под это изделие")}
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
                if (submittingRef.current || badNumber(qty, tempCost)) return;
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

const plannedHours = (p: AnyRec) =>
  p.planned_duration_seconds ? formatEditableDecimal(p.planned_duration_seconds / 3600, 2) : "";
const sessionMinutes = (s?: AnyRec) => String(Math.max(1, Math.round((s?.duration_seconds || 0) / 60)));

function consumedMap(p?: AnyRec): Record<string, number> {
  const map: Record<string, number> = {};
  for (const c of p?.consumptions || []) {
    if (c.project_material_id) {
      map[c.project_material_id] = (map[c.project_material_id] || 0) + Number(c.actual_qty);
    }
  }
  return map;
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
    // Шапка уже есть в списке: показываем сразу, содержимое вкладок догружаем
    placeholderData: () => fromList(qc, "projects", id),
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
  const preview = query.isPlaceholderData;
  const loadFull = async () => (preview ? (await query.refetch({ cancelRefetch: false })).data : p);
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
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState<AnyRec | null>(null);
  const [addMatOpen, setAddMatOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completeQtys, setCompleteQtys] = useState<Record<string, string>>({});
  const [completeCuts, setCompleteCuts] = useState<Record<string, string>>({});
  const completeKeysRef = useRef<Record<string, string>>({});
  const [completing, setCompleting] = useState(false);
  const [postCompleteOrder, setPostCompleteOrder] = useState<AnyRec | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [updatingOrder, setUpdatingOrder] = useState(false);
  const [linkOrderOpen, setLinkOrderOpen] = useState(false);
  const [linkingOrderId, setLinkingOrderId] = useState<string | null>(null);

  const [rowAction, setRowAction] = useState<{ kind: RowActionKind; pm: AnyRec } | null>(null);
  const [rowQty, setRowQty] = useState("");
  const [rowPrice, setRowPrice] = useState("");
  const [rowWaste, setRowWaste] = useState("");
  const [rowBatchId, setRowBatchId] = useState("");
  const [rowCutId, setRowCutId] = useState("");
  const [matMenu, setMatMenu] = useState<{ anchor: HTMLElement; pm: AnyRec } | null>(null);

  const [stageId, setStageId] = useState("");
  const [manualStageId, setManualStageId] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [patternMenu, setPatternMenu] = useState<{ el: HTMLElement; link: AnyRec } | null>(null);
  const [manualDay, setManualDay] = useState(dayInput());
  const [manH, setManH] = useState("");
  const [manM, setManM] = useState("");
  const [savingManual, setSavingManual] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [rateInput, setRateInput] = useState("");
  const [editSid, setEditSid] = useState<string | null>(null);
  const [editMin, setEditMin] = useState("");
  const [editDay, setEditDay] = useState({ was: "", now: "" });
  const [editStageId, setEditStageId] = useState("");

  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [patternPickerOpen, setPatternPickerOpen] = useState(false);
  const [newPatternOpen, setNewPatternOpen] = useState(false);
  const [editPatternLink, setEditPatternLink] = useState<AnyRec | null>(null);
  const [editPatternShareVal, setEditPatternShareVal] = useState("");

  const [journalText, setJournalText] = useState("");
  const [coverUpload, setCoverUpload] = useState<{ url: string; percent: number; phase: "uploading" | "processing" } | null>(null);
  const [pendingGallery, setPendingGallery] = useState<{ id: string; url: string; percent: number; phase: "uploading" | "processing" }[]>([]);
  const [journalPhotos, setJournalPhotos] = useState<{ file: File; url: string; mediaId?: string }[]>([]);
  const [savingJournal, setSavingJournal] = useState(false);
  const journalDraft = useDraft(
    `journal:${id}`,
    { text: journalText, photos: journalPhotos },
    !journalText.trim() && !journalPhotos.length,
    (d) => {
      setJournalText(d.text ?? "");
      // Ссылки на превью живут до перезагрузки, делаем новые
      setJournalPhotos((d.photos ?? []).map((ph) => ({ ...ph, url: URL.createObjectURL(ph.file) })));
    },
  );
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);
  const [costOpen, setCostOpen] = useState(false);
  const [journalLightbox, setJournalLightbox] = useState<number | null>(null);
  const { isPending: isUndoPending, flushAll: flushPendingDeletes, scheduleDelete } = useUndoDelete();

  const completeRows = (project?: AnyRec) =>
    ((project?.materials || []) as AnyRec[])
      .filter((pm) => pm.material_id && (parseDecimal(completeQtys[pm.id]) ?? 0) > 0)
      .map((pm) => ({
        material_id: pm.material_id,
        project_material_id: pm.id,
        actual_qty: String(parseDecimal(completeQtys[pm.id])),
        unit: pm.unit,
        cut_id: completeCuts[pm.id] || null,
        idempotency_key: completeKeysRef.current[pm.id],
      }));
  // Сумму в окне считает то же завершение на сервере, только без записи: партии и цены совпадут
  const completePreview = useQuery({
    queryKey: ["project", id, "complete-preview", completeQtys, completeCuts],
    queryFn: () =>
      post<AnyRec>(`/api/v1/projects/${id}/complete`, { consumptions: completeRows(p), preview: true }, { silent: true }),
    enabled: completeOpen && !!p,
    placeholderData: keepPreviousData,
    retry: false,
  });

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
    qc.invalidateQueries({ queryKey: ["material"] });
    qc.invalidateQueries({ queryKey: ["shopping"] });
    qc.invalidateQueries({ queryKey: ["orders"] });
    qc.invalidateQueries({ queryKey: ["analytics"] });
    qc.invalidateQueries({ queryKey: ["active-session"] });
  };

  const consumedByPm = useMemo(() => consumedMap(p), [p]);

  const journalImages = useMemo(
    () =>
      (p?.journal || []).flatMap((j: AnyRec) =>
        (j.media_ids || []).map((mid: string) => ({
          mid,
          src: `/api/v1/media/${mid}/content`,
          thumbSrc: `/api/v1/media/${mid}/content?v=2&variant=thumb`,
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
          thumbSrc: `/api/v1/media/${x.id}/content?v=2&variant=thumb`,
          width: x.width ?? null,
          height: x.height ?? null,
          alt: p?.name || "",
        })),
    [gallery, isUndoPending, p?.name],
  );

  const projectTypes: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types
    : DEFAULT_PROJECT_TYPES;

  const openComplete = async () => {
    // В списке нет материалов: без полного ответа изделие завершилось бы без списания
    const p = await loadFull();
    if (!p) return void toast(t("Нет соединения с сервером"), "error");
    const consumedByPm = consumedMap(p);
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

  // Из списка изделий: «Завершено» ведёт сюда, сразу в окно завершения
  const wantsComplete = (useSearch({ strict: false }) as { complete?: string }).complete === "1";
  const ready = !!p && !preview;
  useEffect(() => {
    if (!wantsComplete || !ready) return;
    void navigate({ to: "/projects/$id", params: { id }, search: {} as never, replace: true });
    void openComplete();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsComplete, ready]);

  if (query.isPending) {
    return (
      <Stack spacing={2}>
        <Skeleton width={160} height={32} />
        <Skeleton variant="rectangular" height={180} sx={{ borderRadius: "16px" }} />
        <Skeleton variant="rectangular" height={240} sx={{ borderRadius: "16px" }} />
      </Stack>
    );
  }

  if (!p) {
    return (
      <LoadFailed
        title={t("Изделие не найдено")}
        to="/projects"
        toLabel={t("nav.projects")}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const cost = p.cost || {};
  const order: AnyRec | null =
    p.order ?? (preview && p.order_client_name ? { client_name: p.order_client_name, deadline: p.order_deadline } : null);
  const finished = p.status === "completed";
  const factFromPlan = factFromPlanText(p.cost || {}, finished, t);
  const readOnly = p.status === "archived" || p.status === "cancelled" || isUndoPending("archive");
  const canEdit = !readOnly;
  const typedPrice = rowPrice.trim() ? parseDecimal(rowPrice) : null;
  const heldSum = rowAction && typedPrice !== null ? reservedAbovePlan(rowAction.pm, parseDecimal(rowQty) || 0, typedPrice) : 0;
  const openRowAction = (kind: RowActionKind, pm: AnyRec) => {
    const planned = Number(pm.planned_qty || 0);
    const reserved = Number(pm.reserved_qty || 0);
    const rest = Math.max(0, planned - reserved - (consumedByPm[pm.id] || 0));
    const qty = kind === "plan" ? planned : kind === "reserve" ? Math.min(rest, Number(pm.free_qty || 0)) : reserved;
    setRowAction({ kind, pm });
    setRowQty(qty > 0 ? formatEditableDecimal(qty) : "");
    setRowPrice(pm.planned_unit_cost != null ? formatEditableDecimal(Number(pm.planned_unit_cost), 2) : "");
    setRowWaste("");
    setRowBatchId("");
    setRowCutId("");
  };
  const mainActionSx = {
    minHeight: 36,
    px: 2,
    flexShrink: 0,
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
    border: "none",
    bgcolor: theme.md3.primaryContainer,
    color: theme.md3.onPrimaryContainer,
    "&:hover": { bgcolor: theme.md3.primaryContainer, border: "none" },
  };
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

  const saveJournal = async () => {
    if (savingJournal) return;
    setSavingJournal(true);
    try {
      const mediaIds: string[] = [];
      for (const ph of journalPhotos) {
        // mediaId остаётся на случай повтора: уже загруженное второй раз не отправляем
        ph.mediaId ??= String((await uploadMedia(ph.file, "project", id)).id);
        mediaIds.push(ph.mediaId);
      }
      await post(`/api/v1/projects/${id}/journal`, {
        text: journalText.trim() || t("Фото этапа"),
        kind: mediaIds.length ? "photo" : "note",
        media_ids: mediaIds,
      });
      journalDraft.discard();
      journalPhotos.forEach((ph) => URL.revokeObjectURL(ph.url));
      setJournalText("");
      setJournalPhotos([]);
      qc.invalidateQueries({ queryKey: ["project-media", id] });
      invalidate();
    } catch {
      // об ошибке уже сказали uploadMedia и api(), текст и фото остаются в форме
    } finally {
      setSavingJournal(false);
    }
  };

  const submitManualTime = async () => {
    if (manualTotalSeconds <= 0 || savingManual) {
      if (manualTotalSeconds <= 0) toast(t("Укажите длительность"), "error");
      return;
    }
    setSavingManual(true);
    try {
      await post("/api/v1/work-sessions/manual", {
        project_id: id,
        duration_seconds: manualTotalSeconds,
        stage_id: manualStageId || null,
        ...(manualDay && manualDay !== dayInput() ? { at: dayIso(manualDay) } : {}),
      });
      setManH("");
      setManM("");
      setManualOpen(false);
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
  let materialsPreviewFromPlan = false;
  const extraConsumedCost = (p.materials || []).reduce((sum: number, pm: AnyRec) => {
    const qVal = parseDecimal(completeQtys[pm.id]);
    // Расход не записан вовсе: сервер возьмёт план, окно обещает ту же сумму
    if ((!qVal || qVal <= 0) && !(consumedByPm[pm.id] > 0)) {
      const planCost = Number(pm.planned_qty || 0) * Number(pm.planned_unit_cost ?? pm.unit_cost ?? 0);
      if (planCost > 0) materialsPreviewFromPlan = true;
      return sum + planCost;
    }
    const unitCost = pm.reserved_unit_cost ?? pm.unit_cost ?? pm.planned_unit_cost;
    if (!qVal || qVal <= 0 || unitCost == null) return sum;
    return sum + qVal * Number(unitCost);
  }, 0);
  // Как на сервере: таймер меньше минуты не запись работы, в факт пойдут часы из плана
  const laborPreviewFromPlan =
    !finished && !mine && Number(cost.actual_duration_seconds || 0) < 60 && Number(cost.planned_labor || 0) > 0;
  const laborPreview = Number((laborPreviewFromPlan ? cost.planned_labor : cost.labor_cost) || 0);
  const materialsPreview = completePreview.data?.materials ?? Number(cost.actual_materials || 0) + extraConsumedCost;
  const livePreviewTotal =
    Number(cost.actual_total || 0) - Number(cost.labor_cost || 0) - Number(cost.actual_materials || 0) + laborPreview + Number(materialsPreview);

  const startTimerForThis = async () => {
    try {
      // Таймер этого же изделия останавливаем при смене этапа
      if (activeSession) {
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

  const stopMine = async () => {
    if (!mine) return;
    try {
      await actTimer("complete", { session_id: mine.id }, null);
      invalidate();
      toast(navigator.onLine ? t("Сессия завершена") : t("timer.savedOffline"), navigator.onLine ? "success" : "info");
    } catch (e) {
      toastError(e, t("timer.actionFailed"));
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
    if (completing || badNumber(...Object.values(completeQtys))) return;
    setCompleting(true);
    try {
      if (mine) {
        await actTimer("complete", { session_id: mine.id }, null);
      }
      await post(`/api/v1/projects/${id}/complete`, { consumptions: completeRows(p) });
      completeKeysRef.current = {}; // вернут в работу и завершат снова: это уже новое списание
      setCompleteOpen(false);
      celebrate();
      // В изделии от заказа только шапка, а при выдаче спрашиваем про долг, встречи и другие изделия
      const linkedOrder = p.order && (await get<AnyRec>(`/api/v1/orders/${p.order.id}`).catch(() => p.order));
      invalidate();
      if (linkedOrder && !linkedOrder.archived && !["issued", "cancelled"].includes(linkedOrder.status)) {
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
                planned_hours: plannedHours(p),
              });
              setEditOpen(true);
            }}
          >
            <ListItemIcon>
              <EditOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Изменить изделие")}</ListItemText>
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
          {!order && canEdit && p.status !== "cancelled" && p.status !== "archived" && (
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
                toast(t("Изделие отменено, отложенное вернулось на склад"));
              }}
            >
              <ListItemIcon>
                <CancelOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Отменить изделие")}</ListItemText>
            </MenuItem>
          )}
          {p.status !== "archived" && !isUndoPending("archive") && (
            <MenuItem
              onClick={() => {
                setMenuAnchor(null);
                scheduleDelete({
                  key: "archive",
                  message: t("Изделие в архиве"),
                  onError: t("common.error"),
                  commit: async () => {
                    await patch(`/api/v1/projects/${id}`, { status: "archived" });
                    invalidate();
                  },
                });
              }}
            >
              <ListItemIcon>
                <ArchiveOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Архивировать")}</ListItemText>
            </MenuItem>
          )}
        </Menu>
      </Stack>

      {/* Компактная шапка изделия: на телефоне минимизирована высота, чтобы видеть 2 карточки материалов сразу */}
      <Card sx={{ mb: { xs: 1.25, md: 2 } }}>
        <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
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
                borderRadius={isDesktop ? "12px" : "8px"}
              />
              {coverUpload && (
                <Box
                  sx={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: isDesktop ? "12px" : "8px",
                    overflow: "hidden",
                    zIndex: 2,
                  }}
                >
                  <Box component="img" src={coverUpload.url} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  <Box
                    sx={{
                      position: "absolute",
                      inset: 0,
                      bgcolor: PHOTO_DIM,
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
                      sx={{ color: "common.white" }}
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
                <PhotoCameraOutlinedIcon sx={{ fontSize: { xs: 14, md: 16 } }} />
              </Box>
              <input
                type="file"
                accept="image/*"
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
                  <Typography variant="h1">
                    {p.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {[
                      t(p.project_type || ""),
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
                      size="small"
                      sx={{ flexShrink: 0, ...statusColors(theme, p.status) }}
                    />
                    {finished && (
                      <Chip
                        size="small"
                        icon={<CheckCircleOutlineIcon />}
                        label={dateRu(p.completed_at)}
                        sx={{ bgcolor: theme.md3.surfaceContainerLow, fontWeight: 600 }}
                      />
                    )}
                    {finished && p.cost_snapshot && (
                      <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600 }}>
                        {money(cost.actual_total ?? p.cost_snapshot.total_cost, p.cost_snapshot.currency)}
                      </Typography>
                    )}
                  </Stack>
                </>
              ) : (
                <>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Typography variant="h1" sx={{ fontSize: "1.25rem", lineHeight: 1.2, minWidth: 0 }}>
                      {p.name}
                    </Typography>
                    <Chip
                      label={PROJECT_STATUSES[p.status] || p.status}
                      clickable
                      onClick={() => setStatusOpen(true)}
                      size="small"
                      sx={{ flexShrink: 0, ...statusColors(theme, p.status) }}
                    />
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                    {[
                      t(p.project_type || ""),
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
                        icon={<CheckCircleOutlineIcon />}
                        label={dateRu(p.completed_at)}
                        sx={{ bgcolor: theme.md3.surfaceContainerLow, fontWeight: 600 }}
                      />
                      {p.cost_snapshot && (
                        <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600 }}>
                          {money(cost.actual_total ?? p.cost_snapshot.total_cost, p.cost_snapshot.currency)}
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
          {order && (
            <Box
              component="button"
              type="button"
              aria-label={`${t("Заказ")}: ${order.client_name}`}
              onClick={async () => {
                const orderId = (await loadFull())?.order?.id;
                if (orderId) void navigate({ to: "/projects", search: { tab: "orders", orderId } as never });
              }}
              sx={{
                mt: { xs: 1, md: 1.5 },
                width: "100%",
                border: 0,
                borderRadius: "12px",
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
                    {t("Заказ")}: {order.client_name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {ORDER_STATUSES[order.status] || order.status}
                    {order.deadline ? `, ${t("срок")} ${dateRu(order.deadline)}` : ""}
                  </Typography>
                </Box>
              ) : (
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap sx={{ minWidth: 0, fontWeight: 500 }}>
                    {order.client_name}
                  </Typography>
                  {order.deadline && (
                    <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                      {t("срок")} {dateRu(order.deadline).replace(/\s*\d{4}\s*г\.?$/i, "")}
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

      {preview && <Skeleton variant="rectangular" height={160} sx={{ borderRadius: "16px" }} />}

      {/* TAB 0: Материалы */}
      {!preview && tab === 0 && (
        <Stack spacing={2}>
          {canEdit && (
            <Stack spacing={0.5}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="h3">{t("Материалы")}</Typography>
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
              // Одна главная кнопка по ситуации, остальные действия в меню «⋮»
              const mainAction: RowActionKind | null = !canEdit
                ? null
                : canReserve
                  ? "reserve"
                  : !isTemp && actualVal > 0 && (finished ? done === 0 : reservedVal > 0)
                    ? "consume"
                    : plannedVal <= 0
                      ? "plan"
                      : null;
              const mainQty = mainAction === "reserve" ? Math.min(uncovered, freeVal) : mainAction === "consume" ? reservedVal : 0;
              const mainLabel =
                mainAction === "plan"
                  ? t("Указать план")
                  : `${mainAction === "reserve" ? t("Отложить") : t("Списать")}${mainQty > 0 ? ` ${num(mainQty)} ${unitLabel}` : ""}`;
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
                            borderRadius="8px"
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
                                    sx={{ fontWeight: 500, bgcolor: theme.md3.surfaceContainer }}
                                  />
                                ) : (
                                  <Chip size="small" label={t("Нет в каталоге")} sx={{ fontWeight: 500, bgcolor: theme.md3.surfaceContainer }} />
                                )
                              ) : deficit > 0 ? (
                                <Chip
                                  size="small"
                                  clickable
                                  label={`${t("Докупить")} ${num(deficit)} ${unitLabel} ›`}
                                  onClick={() => void navigate({ to: "/profile", search: { tab: "shopping", fromProject: id } as never })}
                                  sx={{
                                    fontWeight: 600,
                                    fontVariantNumeric: "tabular-nums",
                                    bgcolor: theme.md3.warningContainer,
                                    color: theme.md3.onWarningContainer,
                                  }}
                                />
                              ) : uncovered > 0 && mainAction === "reserve" ? null : uncovered > 0 ? (
                                <Chip
                                  size="small"
                                  label={
                                    reservedVal > 0
                                      ? t("Осталось отложить {{qty}} {{unit}}", { qty: num(uncovered), unit: unitLabel })
                                      : t("Хватает на складе")
                                  }
                                  sx={{
                                    fontWeight: 500,
                                    bgcolor: theme.md3.surfaceContainer,
                                    color: theme.md3.onSurface,
                                  }}
                                />
                              ) : plannedVal > 0 && reservedVal > 0 ? (
                                <Chip
                                  size="small"
                                  label={t("Отложено полностью")}
                                  sx={{
                                    fontWeight: 600,
                                    bgcolor: theme.md3.successContainer,
                                    color: theme.md3.onSuccessContainer,
                                  }}
                                />
                              ) : null}
                            </Box>
                          )}
                          <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.5, rowGap: 0.5, mt: 0.75 }}>
                            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                              {t("План")}{" "}
                              <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                {num(plannedVal)} {unitLabel}
                              </Box>
                            </Typography>
                            {!isTemp && (
                              <>
                                {reservedVal > 0 && (
                                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                                    {t("Отложено")}{" "}
                                    <Box component="span" className="tabular-nums" sx={{ color: "text.primary", fontWeight: 500 }}>
                                      {num(reservedVal)} {unitLabel}
                                    </Box>
                                  </Typography>
                                )}
                                {done > 0 && (
                                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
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
                        {mainAction && isDesktop && (
                          <Button size="small" variant="outlined" sx={mainActionSx} onClick={() => openRowAction(mainAction, pm)}>
                            {mainLabel}
                          </Button>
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

                      {mainAction && !isDesktop && (
                        <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
                          <Button size="small" variant="outlined" sx={mainActionSx} onClick={() => openRowAction(mainAction, pm)}>
                            {mainLabel}
                          </Button>
                        </Stack>
                      )}
                    </CardContent>
                  </Card>
                  </SwipeToDeleteCard>
                );
            })
          )}

          {/* Компактная карточка выкройки прямо на 1-й вкладке «Материалы» */}
          <Card>
            <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: visiblePatternLinks.length > 0 ? 1 : 0 }}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <PictureAsPdfOutlinedIcon fontSize="small" color={visiblePatternLinks.length > 0 ? "primary" : "action"} />
                  <Typography variant="h3">
                    {t("Выкройка")}
                  </Typography>
                </Stack>
                {canEdit && (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<AddIcon fontSize="small" />}
                    onClick={() => {
                      flushPendingDeletes();
                      setPatternPickerOpen(true);
                    }}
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
                      l.cost_share != null ? `${t("в себестоимости").replace(" ", "\u00A0")}\u00A0${money(l.cost_share)}` : "",
                    ]
                      .filter(Boolean)
                      .join(", ");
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
                            <Typography variant="caption" className="tabular-nums" color="text.secondary" sx={{ display: "block" }}>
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
                              sx={{ minHeight: 36, whiteSpace: "nowrap" }}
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
                          {canEdit && (
                            <IconButton
                              size="small"
                              aria-label={t("Действия с выкройкой")}
                              onClick={(e) =>
                                setPatternMenu({
                                  el: e.currentTarget,
                                  link: { ...l, purchase_cost: l.purchase_cost ?? patMeta?.purchase_cost ?? null, pattern_name: patName },
                                })
                              }
                            >
                              <MoreVertIcon fontSize="small" />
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
      {!preview && tab === 1 && (
        <Stack spacing={2}>
          <Card>
            <CardContent>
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

              {!mine ? (
                <Box sx={{ p: 2, mb: finished ? 0 : 2, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow, textAlign: "center" }}>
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
                    <Box sx={{ p: 2, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow, textAlign: "center" }}>
                      <Typography variant="h2" className="tabular-nums">
                        {clock(elapsedNow)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("Текущая сессия")}
                      </Typography>
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ p: 2, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow, textAlign: "center" }}>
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
                          {t(s.name)}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>

                  {/* Запуск и пауза живут в шапке (десктоп) и нижней панели (телефон) */}
                  {mine && (
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end">
                        {isDesktop && (
                          <Button
                            variant="outlined"
                            color="error"
                            startIcon={<StopIcon />}
                            onClick={() => void stopMine()}
                          >
                            {t("Завершить")}
                          </Button>
                        )}
                        <Button
                          variant="outlined"
                          onClick={() => void startTimerForThis()}
                        >
                          {t("Сменить этап")}
                        </Button>
                    </Stack>
                  )}
                </Stack>
              )}
              {canEdit && (
                <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
                  <Button variant="text" startIcon={<AddIcon />} onClick={() => {
                    setManualDay(dayInput());
                    setManualOpen(true);
                  }}>
                    {t("Записать вручную")}
                  </Button>
                </Stack>
              )}
            </CardContent>
          </Card>

          {visibleSessions.length > 0 && (
            <Card>
              <CardContent>
                <Typography variant="h3" sx={{ mb: 1 }}>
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
                              {`${t(s.stage_name || "") || t("Без этапа")}, ${durationRu(s.elapsed_seconds || s.duration_seconds || 0)}`}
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
                                  const day = dayInput(0, s.created_at);
                                  setEditDay({ was: day, now: day });
                                  setEditStageId(s.stage_id || "");
                                  setEditMin(sessionMinutes(s));
                                }}
                              >
                                <EditOutlinedIcon fontSize="small" />
                              </IconButton>
                              <IconButton
                                size="small"
                                color="default"
                                aria-label={t("Удалить запись времени")}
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
      {!preview && tab === 2 && (
        <Stack spacing={2}>
          <Card>
            <CardContent>
              <Typography variant="h3" sx={{ mb: 1.5 }}>
                {t("Себестоимость")}
              </Typography>
              <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow, height: "100%" }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      {t("По плану")}
                    </Typography>
                    <Typography variant="h3" className="tabular-nums" sx={{ fontWeight: 600, mt: 0.25 }}>
                      {money(cost.planned_total, cost.currency)}
                    </Typography>
                    {Number(cost.planned_materials || 0) > 0 ? (() => {
                      const otherPlan = Math.max(0, Number(cost.planned_total || 0) - Number(cost.planned_materials || 0));
                      const laborHint = !finished && !cost.planned_duration_seconds && cost.planned_labor_source === "actual";
                      return (
                        <Typography variant="caption" color="text.secondary" className="tabular-nums" sx={{ display: "block", mt: 0.25, lineHeight: 1.3 }}>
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
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25, lineHeight: 1.3 }}>
                        {t("работа, расходы и выкройка")}
                      </Typography>
                    )}
                  </Box>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow, height: "100%" }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      {t("По факту")}
                    </Typography>
                    <Typography variant="h3" className="tabular-nums" sx={{ fontWeight: 600, mt: 0.25 }}>
                      {money(cost.actual_total, cost.currency)}
                    </Typography>
                    {factFromPlan ? (
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25, lineHeight: 1.3 }}>
                        {factFromPlan}
                      </Typography>
                    ) : Number(cost.actual_total || 0) > 0 && Number(cost.actual_materials || 0) === 0 && (
                      Number(cost.reserved_materials_value || 0) > 0 ? (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25, lineHeight: 1.3 }} className="tabular-nums">
                          +{"\u00A0"}{money(cost.reserved_materials_value, cost.currency)} {t("отложено")}
                        </Typography>
                      ) : (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25, lineHeight: 1.3 }}>
                          {Number(cost.planned_materials || 0) > 0
                            ? t("пока без ткани — учтётся после расхода")
                            : t("работа, расходы и выкройка")}
                        </Typography>
                      )
                    )}
                  </Box>
                </Grid>
              </Grid>
              {!finished && me.data?.settings?.hourly_rate == null && p.hourly_rate == null && (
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
                    bgcolor: theme.md3.surfaceContainerLow,
                    border: `1px solid ${theme.md3.outlineVariant}`,
                  }}
                >
                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.35, minWidth: 0 }}>
                    {t("Почасовая ставка не указана — ваша работа пока не входит в расчёт.")}
                  </Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => void navigate({ to: "/profile", search: { tab: "settings" } as never })}
                    sx={{ minHeight: 36, px: 1.25, fontSize: "0.75rem", whiteSpace: "nowrap", flexShrink: 0 }}
                  >
                    {t("Указать ставку")}
                  </Button>
                </Stack>
              )}
              {!finished && Number(cost.reserved_materials_value || 0) > 0 && Number(cost.actual_materials || 0) === 0 && (
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5, lineHeight: 1.35 }}>
                  {t("Отложено — ткань закреплена за этим изделием; в факт она попадёт после раскроя и списания.")}
                </Typography>
              )}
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
                      ? t("План часов не задан — в плане учтены только отработанные {{dur}}", {
                          dur: durationRu(cost.actual_duration_seconds),
                        })
                      : t("План часов не задан — задайте плановые часы в параметрах изделия")}
                  </Typography>
                  {canEdit && (
                    <Button
                      className="tap"
                      size="small"
                      variant="outlined"
                      onClick={() => {
                        setEditForm({
                          name: p.name || "",
                          project_type: p.project_type || projectTypes[0],
                          size: p.size || "",
                          description: p.description || "",
                          notes: p.notes || "",
                          planned_hours: plannedHours(p),
                        });
                        setEditOpen(true);
                      }}
                      sx={{
                        minHeight: 36,
                        px: 1.25,
                        fontSize: "0.75rem",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        border: "none",
                        bgcolor: theme.palette.background.paper,
                        color: theme.md3.onSurface,
                        boxShadow: `0 1px 2px ${alpha(theme.md3.onSurface, 0.08)}`,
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

              <DetailsToggle label={t("Из чего складывается")} open={costOpen} onToggle={() => setCostOpen((v) => !v)}>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600, mb: 0.75 }}>
                {t("Фактические затраты")}
              </Typography>
              <Stack divider={<Divider flexItem />} spacing={1}>
                {[...(cost.actual_material_lines || []), ...(cost.fact_plan_lines || []).map((l: AnyRec) => ({ ...l, planned: true }))].map((l: AnyRec, i: number) => (
                  <Stack key={`ac-${i}`} direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2">
                      {l.name}, {num(l.qty)} {unitFor(l.qty, l.unit)}{l.planned ? `, ${t("по плану")}` : ""}
                    </Typography>
                    <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 500, flexShrink: 0 }}>
                      {l.total !== null ? money(l.total, cost.currency) : "—"}
                    </Typography>
                  </Stack>
                ))}
                <Stack direction="row" justifyContent="space-between" spacing={1}>
                  <Typography variant="body2">
                    {t("Работа")}{cost.actual_duration_seconds && !cost.labor_from_plan ? `, ${durationRu(cost.actual_duration_seconds)}` : ""}
                  </Typography>
                  <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                    {money(cost.fact_labor ?? cost.labor_cost, cost.currency)}
                  </Typography>
                </Stack>
                {factFromPlan && (
                  <Typography variant="body2" color="text.secondary">{factFromPlan}</Typography>
                )}
                {Number(cost.expenses_total || 0) > 0 && (
                  <Stack direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2">{t("Прочие расходы")}</Typography>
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

              {((cost.planned_material_lines || []).length > 0 || cost.planned_labor != null) && (
                <>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600, mt: 2, mb: 0.75 }}>
                    {t("По плану")}
                  </Typography>
                  <Stack divider={<Divider flexItem />} spacing={1}>
                    {(cost.planned_material_lines || []).map((l: AnyRec, i: number) => (
                      <Stack key={`pl-${i}`} direction="row" justifyContent="space-between" spacing={1}>
                        <Typography variant="body2" color="text.secondary">
                          {l.name}, {num(l.qty)} {unitFor(l.qty, l.unit)}
                        </Typography>
                        <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                          {l.total !== null ? money(l.total, cost.currency) : "—"}
                        </Typography>
                      </Stack>
                    ))}
                    {cost.planned_labor != null && (
                      <Stack direction="row" justifyContent="space-between" spacing={1}>
                        <Typography variant="body2" color="text.secondary">
                          {t("Работа")}, {durationRu(cost.planned_duration_seconds)}
                        </Typography>
                        <Typography variant="body2" className="tabular-nums" sx={{ flexShrink: 0 }}>
                          {money(cost.planned_labor, cost.currency)}
                        </Typography>
                      </Stack>
                    )}
                    {canEdit && !finished && (() => {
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
                                sx={{ minHeight: 28, px: 0.75, fontSize: "0.75rem", whiteSpace: "nowrap" }}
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
              </DetailsToggle>
            </CardContent>
          </Card>

          <PriceCard
            key={id}
            projectId={id}
            cost={cost}
            order={p.order ?? null}
            canEdit={!p.order?.archived}
            finished={finished}
            materials={p.materials || []}
            saved={p.markup ?? me.data?.settings?.markup}
            onMarkup={(markup) =>
              void patch(`/api/v1/projects/${id}`, { markup }, { silent: true }).then(
                () => qc.invalidateQueries({ queryKey: ["project", id] }),
                (e) => toastError(e, t("common.error")),
              )
            }
            onApply={async (price, markup) => {
              // С этой же наценкой откроется следующее изделие, на любом устройстве
              void patch("/api/v1/settings", { markup }, { silent: true }).then(() => qc.invalidateQueries({ queryKey: ["me"] }), () => {});
              if (!p.order) {
                void navigate({ to: "/projects", search: { tab: "orders", add: "order", projectId: id, price: String(price) } as never });
                return;
              }
              try {
                const single = Number(p.order.projects_count || 1) === 1;
                await patch(`/api/v1/orders/${p.order.id}`, single ? { total_price: String(price) } : { project_prices: { [id]: String(price) } });
                invalidate();
                qc.invalidateQueries({ queryKey: ["orders"] });
                toast(single ? t("Цена заказа обновлена") : t("Цена изделия записана, проверьте сумму заказа"));
              } catch (e) {
                toastError(e, t("common.error"));
              }
            }}
          />

          {/* Дополнительные расходы с удалением */}
          {(canEdit || visibleExpenses.length > 0) && (<Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                <Typography variant="h3">{t("Прочие расходы")}</Typography>
                {canEdit && (
                  <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setExpenseOpen(true)} sx={{ flexShrink: 0 }}>
                    {t("Добавить")}
                  </Button>
                )}
              </Stack>
              {visibleExpenses.length > 0 && (
                <List disablePadding sx={{ mt: 1 }}>
                  {visibleExpenses.map((ex: AnyRec, i: number) => (
                    <ListItem
                      key={ex.id}
                      divider={i < visibleExpenses.length - 1}
                      disableGutters
                      secondaryAction={
                        canEdit && !ex.order_id ? (
                          <IconButton
                            size="small"
                            color="default"
                            aria-label={t("Удалить расход")}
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
                      <ListItemText
                        primary={ex.name}
                        secondary={ex.order_id ? `${money(ex.amount, ex.currency)}, ${t("меняется в заказе")}` : money(ex.amount, ex.currency)}
                        slotProps={{ secondary: { className: "tabular-nums" } }}
                      />
                    </ListItem>
                  ))}
                </List>
              )}
            </CardContent>
          </Card>)}
        </Stack>
      )}

      {/* TAB 3: Дневник и фото */}
      {!preview && tab === 3 && (
        <Stack spacing={2}>
          <Card>
            <CardContent>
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
                      let added = 0;
                      for (const f of files) {
                        const tempId = crypto.randomUUID();
                        const previewUrl = URL.createObjectURL(f);
                        setPendingGallery((prev) => [...prev, { id: tempId, url: previewUrl, percent: 0, phase: "uploading" }]);
                        try {
                          await uploadMedia(f, "project", id, (prog) => {
                            setPendingGallery((prev) => prev.map((x) => (x.id === tempId ? { ...x, ...prog } : x)));
                          });
                          added++;
                        } catch {
                          // Об ошибке уже сказал uploadMedia, остальные фото грузим дальше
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
                      if (added > 0) toast(t("Фото добавлены в галерею"));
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
                            bgcolor: PHOTO_DIM,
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
                            sx={{ color: "common.white" }}
                          />
                          <Typography variant="caption" sx={{ color: "common.white", fontWeight: 600 }}>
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
                          <SwatchImage src={`/api/v1/media/${x.id}/content?v=2&variant=thumb`} alt={t("Фото изделия")} aspectRatio="1 / 1" borderRadius="12px" />
                        </Box>
                      </Box>
                    </Grid>
                  ))}
                </Grid>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h3" sx={{ mb: 1.5 }}>
                {t("Дневник пошива")}
              </Typography>
              <Stack spacing={1.25} sx={{ mb: 2 }}>
                <TextField
                  size="small"
                  multiline
                  rows={2}
                  label={t("Текст записи дневника")}
                  disabled={savingJournal}
                  helperText={journalDraft.restored ? t("Восстановили несохранённое") : undefined}
                  placeholder={t("Запись: примерка, проблема, изменение выкройки…")}
                  value={journalText}
                  onChange={(e) => setJournalText(e.target.value)}
                  fullWidth
                />
                {journalPhotos.length > 0 && (
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    {journalPhotos.map((ph) => (
                      <Box key={ph.url} sx={{ position: "relative", width: 72, height: 72 }}>
                        <Box
                          component="img"
                          src={ph.url}
                          alt={t("Этап пошива")}
                          sx={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "12px", display: "block" }}
                        />
                        <IconButton
                          aria-label={t("Убрать фото")}
                          disabled={savingJournal}
                          onClick={() => {
                            URL.revokeObjectURL(ph.url);
                            setJournalPhotos((prev) => prev.filter((x) => x !== ph));
                          }}
                          sx={{
                            position: "absolute",
                            top: 2,
                            right: 2,
                            width: 28,
                            height: 28,
                            minWidth: 28,
                            minHeight: 28,
                            ...onPhoto,
                          }}
                        >
                          <CloseIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Box>
                    ))}
                  </Stack>
                )}
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button
                    component="label"
                    variant="outlined"
                    size="small"
                    disabled={savingJournal}
                    startIcon={<PhotoCameraOutlinedIcon />}
                  >
                    {t("Фото этапа")}
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={savingJournal}
                      hidden
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = "";
                        setJournalPhotos((prev) => [...prev, ...files.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
                      }}
                    />
                  </Button>
                  <Button
                    variant="contained"
                    size="small"
                    disabled={savingJournal || (!journalText.trim() && !journalPhotos.length)}
                    onClick={() => void saveJournal()}
                  >
                    {savingJournal ? t("Сохранение…") : t("В дневник")}
                  </Button>
                </Stack>
              </Stack>

              {visibleJournal.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("Записей пока нет")}
                </Typography>
              ) : (
                <Stack spacing={1.25}>
                  {visibleJournal.map((j: AnyRec) => (
                    <Box key={j.id} sx={{ p: 1.5, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                        <Typography variant="caption" color="text.secondary">
                          {dateRu(j.created_at)}
                        </Typography>
                        <IconButton
                          size="small"
                          color="default"
                          aria-label={t("Удалить запись дневника")}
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
                          <DeleteOutlineIcon fontSize="small" />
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
                                aria-label={t("Открыть фото этапа")}
                                onPointerDown={() => void preloadImage(`/api/v1/media/${mid}/content`, { priority: "high" })}
                                onMouseEnter={() => void preloadImage(`/api/v1/media/${mid}/content`, { priority: "high" })}
                                onClick={() => idx >= 0 && setJournalLightbox(idx)}
                                sx={{ border: 0, p: 0, bgcolor: "transparent", cursor: "pointer", width: 120 }}
                              >
                                <SwatchImage
                                  src={`/api/v1/media/${mid}/content?v=2&variant=thumb`}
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
                  void openComplete();
                  return;
                }
                await patch(`/api/v1/projects/${id}`, { status: key });
                qc.setQueryData<AnyRec>(["project", id], (old: AnyRec | undefined) => old && { ...old, status: key });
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
        title={t("Изменить изделие")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={savingEdit || !editForm?.name?.trim()}
            onClick={async () => {
              if (badNumber(editForm.planned_hours)) return;
              const plannedH = parseDecimal(editForm.planned_hours);
              setSavingEdit(true);
              try {
                await patch(`/api/v1/projects/${id}`, {
                  name: editForm.name.trim(),
                  project_type: editForm.project_type,
                  size: editForm.size.trim(),
                  description: editForm.description.trim(),
                  notes: editForm.notes.trim(),
                  // Поле показывает округлённое, нетронутый план не меняем
                  ...(editForm.planned_hours === plannedHours(p)
                    ? {}
                    : { planned_duration_seconds: plannedH === null ? null : Math.round(plannedH * 3600) }),
                });
                setEditOpen(false);
                invalidate();
                toast(t("Изделие обновлено"));
              } finally {
                setSavingEdit(false);
              }
            }}
          >
            {savingEdit ? t("Сохранение…") : t("Сохранить")}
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
                      {t(pt)}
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
              ? t("Отложить")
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
                if (kind === "consume" && badNumber(rowWaste)) return;
                const price = rowPrice.trim() ? parseDecimal(rowPrice) : null;
                if (kind === "plan" && rowPrice.trim() && (price === null || price < 0)) {
                  toast(t("Укажите корректную цену"), "error");
                  return;
                }
                // Поле показывает округлённое, нетронутую цену отправляем как была
                const samePrice = pm.planned_unit_cost != null && rowPrice === formatEditableDecimal(Number(pm.planned_unit_cost), 2);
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
                        planned_unit_cost: samePrice ? pm.planned_unit_cost : price === null ? null : String(price),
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
              helperText={rowActionHint(rowAction.pm, t)}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
            {rowAction.kind === "plan" && (
              <TextField
                label={t("Цена за единицу, {{currency}}", { currency: curSym })}
                value={rowPrice}
                onChange={(e) => setRowPrice(e.target.value)}
                error={heldSum > 0}
                helperText={
                  heldSum > 0
                    ? t("Отложенное стоит {{sum}}, это дороже плана", { sum: money(heldSum) })
                    : rowAction.pm.material_id
                      ? t("Сотрите цену, и она посчитается по партиям на складе")
                      : undefined
                }
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
            )}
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
                      <MenuItem value="">{t("Автоматически (ранняя, где хватает)")}</MenuItem>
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
                          {num(c.remaining_length_mm / 1000)} {t("м")} × {mmToCm(c.width_mm)} {t("см")}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
              </>
            )}
            {rowAction.kind !== "plan" && rowAction.pm.material_id && !rowBatchId && !rowCutId && (
              <TakePreview
                materialId={rowAction.pm.material_id}
                projectId={rowAction.kind === "consume" ? id : undefined}
                qty={rowQty}
                unit={rowAction.pm.unit}
              />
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
              openRowAction("plan", targetPm);
            }}
          >
            <ListItemIcon>
              <EditOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Изменить план")}</ListItemText>
          </MenuItem>
        )}
        {matMenu?.pm?.material_id && canEdit && !finished && Number(matMenu.pm.free_qty || 0) > 0 && (
          <MenuItem
            onClick={() => {
              const targetPm = matMenu.pm;
              setMatMenu(null);
              openRowAction("reserve", targetPm);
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
              openRowAction("consume", targetPm);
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

      {/* Меню привязанной выкройки */}
      <Menu anchorEl={patternMenu?.el} open={Boolean(patternMenu)} onClose={() => setPatternMenu(null)}>
        <MenuItem
          onClick={() => {
            if (!patternMenu) return;
            setEditPatternLink(patternMenu.link);
            setEditPatternShareVal(patternMenu.link.cost_share != null ? String(patternMenu.link.cost_share) : "");
            setPatternMenu(null);
          }}
        >
          {t("Изменить долю")}
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (!patternMenu) return;
            const { id: linkId, pattern_name: name } = patternMenu.link;
            setPatternMenu(null);
            scheduleDelete({
              key: `pat:${linkId}`,
              message: t("Выкройка «{{name}}» отвязана", { name }),
              commit: async () => {
                await del(`/api/v1/projects/${id}/patterns/${linkId}`);
                invalidate();
              },
            });
          }}
        >
          {t("Отвязать")}
        </MenuItem>
      </Menu>

      {/* Дополнительный расход */}
      <ResponsiveSheet
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        title={t("Дополнительный расход")}
        maxWidth="xs"
        footer={
        <Button
          variant="contained"
          fullWidth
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
                      setExpenseOpen(false);
                      invalidate();
                      toast(t("Расход добавлен"));
                    }}
        >
          {t("Добавить")}
        </Button>
        }
      >
        <Stack spacing={1.5}>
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
                    fullWidth
                  />
        </Stack>
      </ResponsiveSheet>

      {/* Время без таймера */}
      <ResponsiveSheet
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title={t("Записать время без таймера")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={manualTotalSeconds <= 0 || savingManual}
            onClick={() => void submitManualTime()}
          >
            {savingManual ? t("Сохранение…") : t("Добавить время")}
          </Button>
        }
      >
        <Stack spacing={1.5}>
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
                  <TextField
                    size="small"
                    label={t("Когда работали")}
                    type="date"
                    value={manualDay}
                    onChange={(e) => setManualDay(e.target.value)}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayInput() } }}
                    fullWidth
                  />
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
                          {t(s.name)}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
        </Stack>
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
              if (!editSid) return;
              if (mins === null || mins <= 0) {
                toast(t("Укажите длительность"), "error");
                return;
              }
              const was = (p.sessions || []).find((s: AnyRec) => s.id === editSid);
              await patch(`/api/v1/work-sessions/${editSid}`, {
                ...(editMin === sessionMinutes(was) ? {} : { duration_seconds: Math.round(mins * 60) }),
                stage_id: editStageId,
                ...(editDay.now && editDay.now !== editDay.was ? { at: dayIso(editDay.now) } : {}),
              });
              setEditSid(null);
              invalidate();
              toast(t("Время исправлено"));
            }}
          >
            {t("Сохранить")}
          </Button>
        }
      >
        <Stack spacing={2}>
          <TextField
            label={t("Длительность в минутах")}
            value={editMin}
            onChange={(e) => setEditMin(e.target.value)}
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
            fullWidth
          />
          <TextField
            label={t("Когда работали")}
            type="date"
            value={editDay.now}
            onChange={(e) => setEditDay({ ...editDay, now: e.target.value })}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayInput() } }}
            fullWidth
          />
          <TextField
            select
            label={t("Этап работы")}
            value={editStageId}
            onChange={(e) => setEditStageId(e.target.value)}
            slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
            fullWidth
          >
            <MenuItem value="">{t("Без этапа")}</MenuItem>
            {(stages.data || []).map((s: AnyRec) => (
              <MenuItem key={s.id} value={s.id}>
                {t(s.name)}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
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
            {t("Укажите, сколько ещё списать: то, что списано раньше, уже учтено. Лишнее отложенное вернётся в свободный остаток.")}
          </Typography>
          {(p.materials || [])
            .filter((pm: AnyRec) => pm.material_id)
            .map((pm: AnyRec) => {
              const outOfStock = Number(pm.actual_qty || 0) <= 0;
              const unit = UNITS[pm.unit] || pm.unit;
              return (
                <TextField
                  key={pm.id}
                  label={t("Списать ещё: {{name}}, {{unit}}", { name: pm.material_name, unit })}
                  value={completeQtys[pm.id] || ""}
                  onChange={(e) => setCompleteQtys({ ...completeQtys, [pm.id]: e.target.value })}
                  helperText={
                    outOfStock
                      ? t("Нет в наличии — списание пропущено")
                      : t("План {{qty}}, уже списано {{used}}", {
                          qty: `${num(pm.planned_qty)} ${unit}`,
                          used: `${num(consumedByPm[pm.id] || 0)} ${unit}`,
                        })
                  }
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              );
            })}
          <Box sx={{ p: 2, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow }}>
            <Stack spacing={0.75}>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Зафиксированное время")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{durationRu(cost.actual_duration_seconds || 0)}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Стоимость работы")}</Typography>
                <Typography variant="body2" className="tabular-nums">{money(laborPreview, cost.currency)}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Материалы (факт)")}</Typography>
                <Typography variant="body2" className="tabular-nums">
                  {money(materialsPreview, cost.currency)}
                </Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{t("Расходы")}</Typography>
                <Typography variant="body2" className="tabular-nums">{money(cost.expenses_total, cost.currency)}</Typography>
              </Stack>
              {!!cost.pattern_cost_share && (
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2" color="text.secondary">{t("Доля стоимости выкройки")}</Typography>
                  <Typography variant="body2" className="tabular-nums">{money(cost.pattern_cost_share, cost.currency)}</Typography>
                </Stack>
              )}
              <Divider sx={{ my: 0.5 }} />
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{t("Предварительный итог")}</Typography>
                <Typography variant="subtitle1" className="tabular-nums" sx={{ fontWeight: 600 }}>
                  {money(livePreviewTotal, cost.currency)}
                </Typography>
              </Stack>
              {(laborPreviewFromPlan || materialsPreviewFromPlan) && (
                <Typography variant="caption" color="text.secondary">
                  {fromPlanText(laborPreviewFromPlan, materialsPreviewFromPlan, t)}
                </Typography>
              )}
            </Stack>
          </Box>
        </Stack>
      </ResponsiveSheet>

      <LeaveGuard
        dirty={!!journalText.trim() || journalPhotos.length > 0}
        onLeave={() => {
          journalDraft.discard();
          journalPhotos.forEach((ph) => URL.revokeObjectURL(ph.url));
          setJournalText("");
          setJournalPhotos([]);
        }}
      />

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
        const updateLinkedOrder = async (body: AnyRec) => {
          if (updatingOrder) return;
          setUpdatingOrder(true);
          try {
            await patch(`/api/v1/orders/${postCompleteOrder.id}`, body, { silent: true });
            invalidate();
            setIssuing(false);
            setPostCompleteOrder(null);
            toast(body.status === "issued" ? t("Заказ отмечен как выданный") : t("Заказ переведён в «Готов»"));
          } catch (e) {
            toastError(e, t("common.error"));
          } finally {
            setUpdatingOrder(false);
          }
        };
        if (issuing) {
          return (
            <CloseOrderSheet order={postCompleteOrder} status="issued" onClose={() => setIssuing(false)} onSubmit={updateLinkedOrder} />
          );
        }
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
                  onClick={() =>
                    needsCloseQuestion(postCompleteOrder, "issued") ? setIssuing(true) : void updateLinkedOrder({ status: "issued" })
                  }
                >
                  {t("Выдан клиенту")}
                </Button>
                {postCompleteOrder.status !== "ready" && (
                  <Button
                    variant="outlined"
                    fullWidth
                    disabled={updatingOrder}
                    onClick={() => void updateLinkedOrder({ status: "ready" })}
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
                {", "}
                {balance > 0
                  ? t("Остаток к оплате: {{sum}}", { sum: money(balance, ordCur) })
                  : t("Оплачен полностью")}
              </Typography>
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
            <Skeleton variant="rectangular" height={120} sx={{ borderRadius: "12px" }} />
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
                                {o.deadline ? `, ${t("срок")} ${dateRu(o.deadline)}` : ""}
                                {existingIds.length > 0 ? `, ${t("изделий")}: ${existingIds.length}` : ""}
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
          {visibleGallery[galleryIndex] && (<Stack direction="row" spacing={1} justifyContent="center">
            <Button
              variant="contained"
              startIcon={<DeleteOutlineIcon />}
              sx={onDark}
              onClick={() => {
                const mediaId = visibleGallery[galleryIndex].id;
                setGalleryIndex(null);
                scheduleDelete({
                  key: `gal:${mediaId}`,
                  message: t("Фото в корзине"),
                  commit: async () => {
                    await del(`/api/v1/media/${mediaId}`);
                    void qc.invalidateQueries({ queryKey: ["trash"] });
                    qc.invalidateQueries({ queryKey: ["project-media", id] });
                    invalidate();
                  },
                });
              }}
            >
              {t("Удалить")}
            </Button>
            <Button
              variant="contained"
              disabled={p.primary_media_id === visibleGallery[galleryIndex].id}
              sx={{ "&.Mui-disabled": { bgcolor: onDark.bgcolor, color: onDark.color } }}
              onClick={async () => {
                await patch(`/api/v1/projects/${id}`, { primary_media_id: visibleGallery[galleryIndex].id });
                qc.invalidateQueries({ queryKey: ["project-media", id] });
                invalidate();
                toast(t("Главное фото обновлено"));
              }}
            >
              {p.primary_media_id === visibleGallery[galleryIndex].id ? t("Главное фото") : t("Сделать главным фото")}
            </Button>
          </Stack>)}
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
                sx={{ flex: "1 1 auto", px: 1.5, minHeight: 46, whiteSpace: "nowrap" }}
              >
                {t("Завершить")}
              </Button>
              {!mine ? (
                <Button
                  variant="contained"
                  startIcon={<PlayArrowIcon />}
                  onClick={() => void startTimerForThis()}
                  sx={{ flex: "1.35 1 auto", px: 1.5, minHeight: 46, whiteSpace: "nowrap" }}
                >
                  {activeSession ? t("Переключить таймер") : t("Запустить таймер")}
                </Button>
              ) : (
                <>
                  <Button
                    variant="contained"
                    startIcon={mine.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                    onClick={() => void pauseOrResumeMine()}
                    sx={{ flex: "1.35 1 auto", px: 1.5, minHeight: 46, whiteSpace: "nowrap" }}
                  >
                    <span className="tabular-nums">{clock(elapsedNow)}</span>
                  </Button>
                  <IconButton
                    aria-label={t("timer.stopSession")}
                    onClick={() => void stopMine()}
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
                    sx={{ px: 1.5, py: 1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                        {pat.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {[pat.sizes ? `${t("Разм.")} ${pat.sizes}` : "", pat.recommended_usage || ""].filter(Boolean).join(", ") || t("Выкройка")}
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
        const cents = (v: number) => Math.round(v * 100) / 100;
        const saveShare = async (rawVal: string) => {
          if (badNumber(rawVal)) return;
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
                    <Chip size="small" clickable label={`${t("Вся")} (${money(fullCost)})`} onClick={() => void saveShare(String(fullCost))} variant="outlined" />
                    <Chip size="small" clickable label={`½ (${money(cents(fullCost / 2))})`} onClick={() => void saveShare(String(cents(fullCost / 2)))} variant="outlined" />
                    <Chip size="small" clickable label={`⅓ (${money(cents(fullCost / 3))})`} onClick={() => void saveShare(String(cents(fullCost / 3)))} variant="outlined" />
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
  return <ProjectDetailPage key={id} id={id} />;
}
