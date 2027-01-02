import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import CreateNewFolderOutlinedIcon from "@mui/icons-material/CreateNewFolderOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExposureOutlinedIcon from "@mui/icons-material/ExposureOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputLabel from "@mui/material/InputLabel";
import Link from "@mui/material/Link";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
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
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "../../lib/i18n";

import { LoadFailed } from "../../components/LoadFailed";
import { MobileBottomBar } from "../../components/MobileBottomBar";

import { Lightbox } from "../../components/Lightbox";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { currencySymbol } from "../../lib/currency";
import { cmToMm, formatEditableDecimal, metersToMm, mmToCm, parseDecimal } from "../../lib/decimal";
import { MATERIAL_TYPES, UNITS, dateRu, dayInput, dayIso, money, num, unitFor } from "../../lib/format";
import { badNumber, toast, toastError, useCategories, useStorageLocations } from "../../lib/hooks";
import { mutateOfflineSafe } from "../../lib/offline";
import { preloadImage } from "../../lib/imagePreload";
import { fromList } from "../../lib/fromList";
import { useUndoDelete } from "../../lib/useUndoDelete";
import { apiUrl, openExternal } from "../../platform";
import { CategorySelectPair } from "./QuickMaterialDialog";
import { PHOTO_DIM, onDark } from "../../theme/overlay";

export function MaterialDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isSmUp = useMediaQuery(theme.breakpoints.up("sm"));
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const curSym = currencySymbol();

  const categories = useCategories();
  const storage = useStorageLocations();
  const query = useQuery({
    queryKey: ["material", id],
    queryFn: () => get<AnyRec>(`/api/v1/materials/${id}`),
    // Фото, название и остаток уже есть в списке: показываем сразу, партии и историю догружаем
    placeholderData: () => fromList(qc, "materials", id),
  });
  const m = query.data;
  const preview = query.isPlaceholderData;

  const [tab, setTab] = useState(0);
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<AnyRec | null>(null);
  const [editNameError, setEditNameError] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchQty, setBatchQty] = useState("");
  const [batchCost, setBatchCost] = useState("");
  const [batchCutM, setBatchCutM] = useState("");
  const [batchError, setBatchError] = useState("");
  const [batchDay, setBatchDay] = useState("");
  const [batchSupplier, setBatchSupplier] = useState("");
  const [splitFor, setSplitFor] = useState<string | null>(null);
  const [splitCm, setSplitCm] = useState("");
  const [splitError, setSplitError] = useState("");
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustComment, setAdjustComment] = useState("");
  const [adjustError, setAdjustError] = useState("");
  const [ideaOpen, setIdeaOpen] = useState(false);
  const [newIdeaName, setNewIdeaName] = useState("");
  const { isPending: isDeletePending, scheduleDelete } = useUndoDelete();
  const [pendingPhotos, setPendingPhotos] = useState<{ id: string; url: string; percent: number; phase: "uploading" | "processing" }[]>([]);

  const handleUploadMaterialPhotos = async (files: File[]) => {
    let added = 0;
    for (const f of files) {
      const tempId = crypto.randomUUID();
      const previewUrl = URL.createObjectURL(f);
      setPendingPhotos((prev) => [...prev, { id: tempId, url: previewUrl, percent: 0, phase: "uploading" }]);
      try {
        await uploadMedia(f, "material", id, (prog) => {
          setPendingPhotos((prev) => prev.map((x) => (x.id === tempId ? { ...x, ...prog } : x)));
        });
        added++;
      } catch {
        // Об ошибке уже сказал uploadMedia, остальные фото грузим дальше
      } finally {
        setPendingPhotos((prev) => prev.filter((x) => x.id !== tempId));
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          /* noop */
        }
      }
    }
    invalidate();
    if (added > 0) toast(t("Фото добавлены"));
  };

  const collections = useQuery({
    queryKey: ["collections"],
    queryFn: () => get<AnyRec[]>("/api/v1/collections"),
    enabled: ideaOpen,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["material", id] });
    qc.invalidateQueries({ queryKey: ["materials"] });
    qc.invalidateQueries({ queryKey: ["project"] });
    qc.invalidateQueries({ queryKey: ["shopping"] });
  };

  // Всегда инициализируем форму редактирования из актуального серверного `m`,
  // чтобы загруженное фото никогда не затиралось старым null!
  const openEdit = async () => {
    const m = preview ? (await query.refetch({ cancelRefetch: false })).data : query.data;
    if (!m) return;
    setEditForm({
      ...m,
      colorsText: (m.colors || []).join(", "),
      tagsText: (m.tags || []).join(", "),
      width_cm: mmToCm(m.width_mm),
      repeat_cm: mmToCm(m.repeat_mm),
      shrinkage_text: m.shrinkage_percent != null ? formatEditableDecimal(m.shrinkage_percent) : "",
    });
    setEditNameError("");
    setEditOpen(true);
  };

  const saveEdit = useMutation({
    mutationFn: () =>
      patch(`/api/v1/materials/${id}`, {
        name: String(editForm.name || "").trim(),
        category_id: editForm.category_id || null,
        material_type: editForm.material_type,
        base_unit: editForm.base_unit,
        description: editForm.description || "",
        colors: String(editForm.colorsText || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        tags: String(editForm.tagsText || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        manufacturer: editForm.manufacturer || "",
        sku: editForm.sku || "",
        supplier: editForm.supplier || "",
        product_url: editForm.product_url || "",
        notes: editForm.notes || "",
        fabric_type: editForm.fabric_type || "",
        composition: editForm.composition || "",
        width_mm: cmToMm(editForm.width_cm),
        density_gm2: parseDecimal(editForm.density_gm2),
        stretch: editForm.stretch || "",
        stretch_direction: editForm.stretch_direction || "",
        shrinkage_percent: parseDecimal(editForm.shrinkage_text),
        repeat_mm: cmToMm(editForm.repeat_cm),
        transparency: editForm.transparency || "",
        season: editForm.season || "",
        care: editForm.care || "",
        decatized: !!editForm.decatized,
        cutting_notes: editForm.cutting_notes || "",
        primary_media_id: editForm.primary_media_id ?? m?.primary_media_id ?? null,
        storage_location_id: editForm.storage_location_id || null,
      }),
    onSuccess: () => {
      invalidate();
      setEditOpen(false);
      toast(t("Материал сохранён"));
    },
  });

  const addBatch = useMutation({
    mutationFn: () => {
      const qVal = parseDecimal(batchQty);
      const cVal = parseDecimal(batchCost);
      const cutMm = metersToMm(batchCutM);
      return mutateOfflineSafe(
        "POST",
        `/api/v1/materials/${id}/batches`,
        {
          qty: String(qVal),
          unit: m.base_unit,
          unit_cost: cVal !== null && cVal >= 0 ? String(cVal) : null,
          supplier: batchSupplier.trim(),
          ...(batchDay && batchDay !== dayInput() ? { purchased_at: dayIso(batchDay) } : {}),
          cuts: cutMm ? [{ length_mm: cutMm, width_mm: m.width_mm || 1500 }] : [],
        },
        t("queue.addBatch", { name: m.name }),
      );
    },
    onSuccess: (res) => {
      invalidate();
      setBatchOpen(false);
      setBatchQty("");
      setBatchCost("");
      setBatchCutM("");
      toast(res.queued ? t("queue.savedOffline") : t("Партия добавлена"), res.queued ? "info" : "success");
    },
    onError: (e) => toastError(e, t("common.error")),
  });

  const lightboxImages = useMemo(
    () =>
      (m?.media || []).filter((x: AnyRec) => !isDeletePending(`photo:${x.id}`)).map((x: AnyRec) => ({
        src: `/api/v1/media/${x.id}/content`,
        thumbSrc: `/api/v1/media/${x.id}/content?v=2&variant=thumb`,
        width: x.width ?? null,
        height: x.height ?? null,
        alt: m?.name || "",
      })),
    [m, isDeletePending],
  );

  if (query.isPending) {
    return (
      <Stack spacing={2}>
        <Skeleton width={180} height={32} />
        <Skeleton variant="rectangular" height={240} sx={{ borderRadius: "16px" }} />
        <Skeleton variant="rectangular" height={120} sx={{ borderRadius: "16px" }} />
      </Stack>
    );
  }

  if (!m) {
    return (
      <LoadFailed
        title={t("Материал не найден")}
        to="/"
        toLabel={t("nav.materials")}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const unitLabel = UNITS[m.base_unit] || m.base_unit;
  const cats: AnyRec[] = categories.data || [];
  const cat = cats.find((x) => x.id === m.category_id);
  const parentCat = cat?.parent_id ? cats.find((x) => x.id === cat.parent_id) : null;
  const storageLoc = (storage.data || []).find((l: AnyRec) => l.id === m.storage_location_id);
  const typeLabel = MATERIAL_TYPES[m.material_type] || m.material_type;
  const path = [parentCat && t(parentCat.name), cat && t(cat.name)];
  const redundantType = path.some(
    (nm) => nm && typeLabel && nm.toLocaleLowerCase().slice(0, 4) === typeLabel.toLocaleLowerCase().slice(0, 4),
  );
  const breadcrumbs = [...path, redundantType ? "" : typeLabel]
    .filter(Boolean)
    .join(" › ");

  const effectiveWidthMm =
    m.width_mm || (m.all_cuts || []).find((c: AnyRec) => c.width_mm)?.width_mm || null;

  const specRows: [string, string][] = [
    [t("Состав"), m.composition || ""],
    [t("Ширина"), mmToCm(effectiveWidthMm) ? `${mmToCm(effectiveWidthMm)} ${t("см")}` : ""],
    [t("Уход"), m.care || ""],
    [t("Место хранения"), storageLoc ? t(storageLoc.name) : ""],
    [t("Плотность, г/м²"), m.density_gm2 ? String(m.density_gm2) : ""],
    [t("Тип ткани"), m.fabric_type || ""],
    [
      t("Растяжимость"),
      m.stretch
        ? ({ none: t("Нет"), low: t("Слабая"), medium: t("Средняя"), high: t("Сильная") } as Record<string, string>)[m.stretch] || m.stretch
        : "",
    ],
    [t("Усадка, %"), m.shrinkage_percent != null ? `${formatEditableDecimal(m.shrinkage_percent)}%` : ""],
    [t("Раппорт, см"), mmToCm(m.repeat_mm) ? `${mmToCm(m.repeat_mm)} ${t("см")}` : ""],
    [t("Сезонность"), m.season || ""],
    [t("Производитель"), m.manufacturer || ""],
    [t("Артикул"), m.sku || ""],
    [t("Поставщик"), m.supplier || ""],
    [t("Проведена предварительная декатировка"), m.decatized ? t("Готово") : ""],
    [t("Особенности раскроя"), m.cutting_notes || ""],
    [t("Описание"), m.description || ""],
  ].filter(([, v]) => !!v) as [string, string][];

  const hasPriceRange =
    m.min_unit_cost != null &&
    m.max_unit_cost != null &&
    Number(m.min_unit_cost) !== Number(m.max_unit_cost);
  const showMaxFreePiece =
    m.max_free_piece != null &&
    Number(m.pieces_count || 0) > 1 &&
    Number(m.max_free_piece) > 0 &&
    Number(m.max_free_piece) < Number(m.free_qty || 0);
  const priceLabel = hasPriceRange
    ? `${num(m.min_unit_cost)}–${money(m.max_unit_cost)}/${unitLabel}`
    : m.unit_cost != null
      ? `${money(m.unit_cost)}/${unitLabel}`
      : null;

  const handleToggleArchive = async (archived: boolean, withUndo = false) => {
    await patch(`/api/v1/materials/${id}`, {
      name: m.name,
      category_id: m.category_id || null,
      material_type: m.material_type,
      base_unit: m.base_unit,
      primary_media_id: m.primary_media_id || null,
      storage_location_id: m.storage_location_id || null,
      archived,
    });
    invalidate();
    if (archived && withUndo) {
      toast(t("Материал «{{name}}» в архиве", { name: m.name }), {
        actionLabel: t("Отменить"),
        durationMs: 5000,
        onAction: () => {
          void handleToggleArchive(false, false);
        },
      });
    } else {
      toast(archived ? t("Материал в архиве, история сохранена") : t("Материал восстановлен из архива"));
    }
  };

  const visibleMedia: AnyRec[] = (m.media || []).filter((x: AnyRec) => !isDeletePending(`photo:${x.id}`));

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Button
          startIcon={<ArrowBackIcon />}
          color="inherit"
          onClick={() => void navigate({ to: "/" })}
          sx={{ ml: -1 }}
        >
          {t("Материалы")}
        </Button>
        <Stack direction="row" spacing={0.5}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<EditOutlinedIcon />}
            onClick={openEdit}
            sx={{ bgcolor: theme.palette.background.paper, "&:hover": { bgcolor: theme.md3.surfaceContainer } }}
          >
            {t("Изменить")}
          </Button>
          <IconButton aria-label={t("Действия")} onClick={(e) => setMenuAnchor(e.currentTarget)}>
            <MoreVertIcon />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
            <MenuItem
              onClick={() => {
                setMenuAnchor(null);
                setAdjustDelta("");
                setAdjustComment("");
                setAdjustError("");
                setAdjustOpen(true);
              }}
            >
              <ListItemIcon>
                <ExposureOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Корректировка остатка")}</ListItemText>
            </MenuItem>
            {m.archived ? (
              <MenuItem
                onClick={() => {
                  setMenuAnchor(null);
                  void handleToggleArchive(false);
                }}
              >
                <ListItemIcon>
                  <RestoreFromTrashOutlinedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>{t("Восстановить из архива")}</ListItemText>
              </MenuItem>
            ) : (
              <MenuItem
                onClick={() => {
                  setMenuAnchor(null);
                  void handleToggleArchive(true, true);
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
      </Stack>

      {/* Компактная шапка просмотра: на телефоне 88px фото слева + статы и кнопки на всю ширину */}
      <Card sx={{ mb: 1.5 }}>
        <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
          {!isSmUp ? (
            <Stack spacing={1}>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Box
                  onPointerDown={() => {
                    const target = (m.media || []).find((x: AnyRec) => x.id === m.primary_media_id) || m.media?.[0];
                    if (target) void preloadImage(`/api/v1/media/${target.id}/content`, { priority: "high" });
                  }}
                  onMouseEnter={() => {
                    const target = (m.media || []).find((x: AnyRec) => x.id === m.primary_media_id) || m.media?.[0];
                    if (target) void preloadImage(`/api/v1/media/${target.id}/content`, { priority: "high" });
                  }}
                  onClick={() => {
                    if ((m.media || []).length > 0) {
                      const idx = Math.max(0, m.media.findIndex((x: AnyRec) => x.id === m.primary_media_id));
                      setLightbox(idx);
                    }
                  }}
                  sx={{ width: 88, flexShrink: 0, cursor: (m.media || []).length > 0 ? "pointer" : "default", position: "relative" }}
                >
                  <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="1 / 1" borderRadius="12px" />
                  {m.archived && (
                    <Chip
                      size="small"
                      label={t("В архиве")}
                      sx={{
                        position: "absolute",
                        top: 4,
                        left: 4,
                        height: 20,
                        fontSize: "0.6875rem",
                        bgcolor: theme.palette.background.paper,
                        fontWeight: 600,
                      }}
                    />
                  )}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="h2" sx={{ fontSize: "1.25rem", lineHeight: 1.2 }}>
                    {m.name}
                  </Typography>
                  {breadcrumbs && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                      {breadcrumbs}
                    </Typography>
                  )}
                  {priceLabel && (
                    <Typography variant="subtitle1" className="tabular-nums" sx={{ fontWeight: 600, mt: 0.5 }}>
                      {priceLabel}
                    </Typography>
                  )}
                  {((m.colors || []).length > 0 || (m.tags || []).length > 0) && (
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                      {(m.colors || []).map((c: string) => (
                        <Chip key={`c-${c}`} size="small" label={c} sx={{ bgcolor: theme.md3.surfaceContainer }} />
                      ))}
                      {(m.tags || []).map((tag: string) => (
                        <Chip key={`t-${tag}`} size="small" label={`#${tag}`} sx={{ height: 22 }} />
                      ))}
                    </Stack>
                  )}
                </Box>
              </Stack>

              {/* Компактная полоса миниатюр и загрузки фото (удаление безопасно через просмотр фото) */}
              <Stack direction="row" spacing={0.75} sx={{ overflowX: "auto", pb: 0.25 }} alignItems="center">
                {visibleMedia.map((x: AnyRec, idx: number) => (
                  <Box key={x.id} sx={{ position: "relative", flexShrink: 0 }}>
                    <Box
                      component="img"
                      src={apiUrl(x.url)}
                      alt=""
                      onPointerDown={() => void preloadImage(`/api/v1/media/${x.id}/content`, { priority: "high" })}
                      onMouseEnter={() => void preloadImage(`/api/v1/media/${x.id}/content`, { priority: "high" })}
                      onClick={() => setLightbox(idx)}
                      sx={{
                        display: "block",
                        width: 40,
                        height: 40,
                        borderRadius: "8px",
                        objectFit: "cover",
                        cursor: "pointer",
                        border: m.primary_media_id === x.id
                          ? `2px solid ${theme.palette.primary.main}`
                          : `1px solid ${theme.md3.outlineVariant}`,
                      }}
                    />
                  </Box>
                ))}
                {pendingPhotos.map((pp) => (
                  <Box
                    key={pp.id}
                    sx={{
                      position: "relative",
                      width: 40,
                      height: 40,
                      borderRadius: "8px",
                      overflow: "hidden",
                      flexShrink: 0,
                      border: `1px solid ${theme.palette.primary.main}`,
                    }}
                  >
                    <Box component="img" src={pp.url} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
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
                        size={20}
                        thickness={4.5}
                        variant={pp.phase === "processing" ? "indeterminate" : "determinate"}
                        value={pp.percent}
                        sx={{ color: "common.white" }}
                      />
                    </Box>
                  </Box>
                ))}
                <IconButton
                  component="label"
                  disabled={pendingPhotos.length > 0}
                  aria-label={t("Добавить фото")}
                  sx={{
                    width: 40,
                    height: 40,
                    minWidth: 40,
                    minHeight: 40,
                    borderRadius: "8px",
                    flexShrink: 0,
                    border: `1px dashed ${theme.md3.outline}`,
                  }}
                >
                  {pendingPhotos.length > 0 ? <CircularProgress size={18} /> : <PhotoCameraOutlinedIcon fontSize="small" />}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={pendingPhotos.length > 0}
                    hidden
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      e.target.value = "";
                      if (files.length) await handleUploadMaterialPhotos(files);
                    }}
                  />
                </IconButton>
              </Stack>

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr 1fr",
                  py: 1,
                  borderRadius: "12px",
                  bgcolor: theme.md3.surfaceContainerLow,
                }}
              >
                {[
                  [t("Всего"), `${num(m.actual_qty)} ${unitLabel}`],
                  [t("Отложено"), `${num(m.reserved_qty)} ${unitLabel}`],
                  [t("Свободно"), `${num(m.free_qty)} ${unitLabel}`],
                ].map(([label, val], idx) => (
                  <Box
                    key={label}
                    sx={{
                      px: 0.75,
                      textAlign: "center",
                      borderLeft: idx > 0 ? `1px solid ${theme.md3.outlineVariant}` : "none",
                    }}
                  >
                    <Typography variant="subtitle2" className="tabular-nums" sx={{ fontWeight: 600, lineHeight: 1.2 }}>
                      {val}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {label}
                    </Typography>
                    {idx === 2 && showMaxFreePiece && (
                      <Typography
                        variant="caption"
                        className="tabular-nums"
                        color="text.secondary"
                        sx={{ display: "block", fontSize: "0.6875rem", lineHeight: 1.2, mt: 0.25 }}
                      >
                        {t("до")} {num(m.max_free_piece)} {unitLabel} {t("куском")}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Box>

              {/^https?:\/\//i.test(String(m.product_url || "").trim()) && (
                <Button
                  variant="text"
                  size="small"
                  startIcon={<OpenInNewIcon />}
                  onClick={() => openExternal(m.product_url)}
                  sx={{ alignSelf: "flex-start", px: 1 }}
                >
                  {t("Открыть ссылку на товар")}
                </Button>
              )}
            </Stack>
          ) : (
            <Stack direction="row" spacing={3} alignItems="flex-start">
              <Box sx={{ width: 152, flexShrink: 0 }}>
                <Box
                  onPointerDown={() => {
                    const target = (m.media || []).find((x: AnyRec) => x.id === m.primary_media_id) || m.media?.[0];
                    if (target) void preloadImage(`/api/v1/media/${target.id}/content`, { priority: "high" });
                  }}
                  onMouseEnter={() => {
                    const target = (m.media || []).find((x: AnyRec) => x.id === m.primary_media_id) || m.media?.[0];
                    if (target) void preloadImage(`/api/v1/media/${target.id}/content`, { priority: "high" });
                  }}
                  onClick={() => {
                    if ((m.media || []).length > 0) {
                      const idx = Math.max(0, m.media.findIndex((x: AnyRec) => x.id === m.primary_media_id));
                      setLightbox(idx);
                    }
                  }}
                  sx={{ maxWidth: 152, cursor: (m.media || []).length > 0 ? "pointer" : "default", position: "relative" }}
                >
                  <SwatchImage
                    src={m.primary_media_url}
                    alt={m.name}
                    aspectRatio="1 / 1"
                    borderRadius="16px"
                  />
                  {m.archived && (
                    <Chip
                      size="small"
                      label={t("В архиве")}
                      sx={{
                        position: "absolute",
                        top: 10,
                        left: 10,
                        bgcolor: theme.palette.background.paper,
                        fontWeight: 600,
                      }}
                    />
                  )}
                </Box>

                {/* Миниатюры + загрузка (удаление безопасно через просмотр фото) */}
                <Stack direction="row" spacing={0.75} sx={{ mt: 1, overflowX: "auto", pb: 0.25 }} alignItems="center">
                  {visibleMedia.map((x: AnyRec, idx: number) => (
                    <Box key={x.id} sx={{ position: "relative", flexShrink: 0 }}>
                      <Box
                        component="img"
                        src={apiUrl(x.url)}
                        alt=""
                        onPointerDown={() => void preloadImage(`/api/v1/media/${x.id}/content`, { priority: "high" })}
                        onMouseEnter={() => void preloadImage(`/api/v1/media/${x.id}/content`, { priority: "high" })}
                        onClick={() => setLightbox(idx)}
                        sx={{
                          display: "block",
                          width: 44,
                          height: 44,
                          borderRadius: "8px",
                          objectFit: "cover",
                          cursor: "pointer",
                          border: m.primary_media_id === x.id
                            ? `2px solid ${theme.palette.primary.main}`
                            : `1px solid ${theme.md3.outlineVariant}`,
                        }}
                      />
                    </Box>
                  ))}
                  {pendingPhotos.map((pp) => (
                    <Box
                      key={pp.id}
                      sx={{
                        position: "relative",
                        width: 44,
                        height: 44,
                        borderRadius: "8px",
                        overflow: "hidden",
                        flexShrink: 0,
                        border: `1px solid ${theme.palette.primary.main}`,
                      }}
                    >
                      <Box component="img" src={pp.url} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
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
                          size={22}
                          thickness={4.5}
                          variant={pp.phase === "processing" ? "indeterminate" : "determinate"}
                          value={pp.percent}
                          sx={{ color: "common.white" }}
                        />
                      </Box>
                    </Box>
                  ))}
                  <IconButton
                    component="label"
                    disabled={pendingPhotos.length > 0}
                    aria-label={t("Добавить фото")}
                    sx={{
                      width: 44,
                      height: 44,
                      minWidth: 44,
                      minHeight: 44,
                      borderRadius: "8px",
                      flexShrink: 0,
                      border: `1px dashed ${theme.md3.outline}`,
                    }}
                  >
                    {pendingPhotos.length > 0 ? <CircularProgress size={18} /> : <PhotoCameraOutlinedIcon fontSize="small" />}
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={pendingPhotos.length > 0}
                      hidden
                      onChange={async (e) => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = "";
                        if (files.length) await handleUploadMaterialPhotos(files);
                      }}
                    />
                  </IconButton>
                </Stack>
              </Box>

              <Stack spacing={1} sx={{ flex: 1, minWidth: 0 }}>
                  <Box>
                    <Typography variant="h1">{m.name}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                      {breadcrumbs}
                    </Typography>
                    {((m.colors || []).length > 0 || (m.tags || []).length > 0) && (
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                        {(m.colors || []).map((c: string) => (
                          <Chip key={`c-${c}`} size="small" label={c} variant="outlined" />
                        ))}
                        {(m.tags || []).map((tag: string) => (
                          <Chip key={`t-${tag}`} size="small" label={`#${tag}`} />
                        ))}
                      </Stack>
                    )}
                  </Box>

                  {/* Тональная полоса остатков */}
                  <Grid container spacing={1.25}>
                    {[
                      [t("Всего"), `${num(m.actual_qty)} ${unitLabel}`],
                      [t("Отложено"), `${num(m.reserved_qty)} ${unitLabel}`],
                      [t("Свободно"), `${num(m.free_qty)} ${unitLabel}`],
                    ].map(([label, val], idx) => (
                      <Grid key={label} size={{ xs: 4 }}>
                        <Box
                          sx={{
                            p: 1.25,
                            borderRadius: "12px",
                            bgcolor: theme.md3.surfaceContainerLow,
                            textAlign: "center",
                            height: "100%",
                            display: "flex",
                            flexDirection: "column",
                            justifyContent: "center",
                          }}
                        >
                          <Typography variant="subtitle1" className="tabular-nums" sx={{ fontWeight: 600 }}>
                            {val}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {label}
                          </Typography>
                          {idx === 2 && showMaxFreePiece && (
                            <Typography
                              variant="caption"
                              className="tabular-nums"
                              color="text.secondary"
                              sx={{ display: "block", fontSize: "0.6875rem", lineHeight: 1.2, mt: 0.25 }}
                            >
                              {t("до")} {num(m.max_free_piece)} {unitLabel} {t("куском")}
                            </Typography>
                          )}
                        </Box>
                      </Grid>
                    ))}
                  </Grid>

                  {priceLabel && (
                    <Typography variant="body1" className="tabular-nums" sx={{ fontWeight: 600 }}>
                      {priceLabel}
                    </Typography>
                  )}

                  {/^https?:\/\//i.test(String(m.product_url || "").trim()) && (
                    <Button
                      variant="text"
                      size="small"
                      startIcon={<OpenInNewIcon />}
                      onClick={() => openExternal(m.product_url)}
                      sx={{ alignSelf: "flex-start", px: 1 }}
                    >
                      {t("Открыть ссылку на товар")}
                    </Button>
                  )}

                  <Stack direction="row" spacing={1.25} justifyContent="flex-end" sx={{ pt: 0.25 }}>
                    <Button
                      variant="outlined"
                      startIcon={<CreateNewFolderOutlinedIcon />}
                      sx={{ whiteSpace: "nowrap" }}
                      onClick={() => setIdeaOpen(true)}
                    >
                      {t("В идею")}
                    </Button>
                    <Button
                      variant="contained"
                      startIcon={<ContentCutOutlinedIcon />}
                      sx={{ whiteSpace: "nowrap", px: 2 }}
                      onClick={() =>
                        void navigate({
                          to: "/projects",
                          search: { tab: "projects", add: "project", materialId: id } as never,
                        })
                      }
                    >
                      {t("Создать изделие")}
                    </Button>
                  </Stack>
                </Stack>
            </Stack>
          )}
        </CardContent>
      </Card>

      {/* На десктопе 2 вкладки («Обзор» объединяет параметры и партии рядом); на мобильном 3 */}
      <Tabs
        value={isDesktop ? (tab === 2 ? 1 : 0) : tab}
        onChange={(_e, v) => setTab(isDesktop ? (v === 1 ? 2 : 0) : v)}
        variant="fullWidth"
        sx={{
          mb: { xs: 1.5, md: 2 },
          "& .MuiTab-root": {
            minWidth: 0,
            px: { xs: 0.75, sm: 2 },
            fontSize: { xs: "0.75rem", sm: "0.875rem" },
            whiteSpace: "nowrap",
          },
        }}
      >
        {isDesktop ? <Tab label={t("Обзор")} /> : <Tab label={t("Параметры")} />}
        {!isDesktop && <Tab label={t("Покупки и отрезы")} />}
        <Tab label={t("История")} />
      </Tabs>

      {preview && (isDesktop || tab !== 0) ? (
        <Skeleton variant="rectangular" height={160} sx={{ borderRadius: "16px" }} />
      ) : (() => {
        const allCuts: AnyRec[] = (m.all_cuts || []).filter((c: AnyRec) => c.status !== "consumed");
        const batchIds = new Set((m.batches || []).map((b: AnyRec) => b.id));
        const orphanCuts = allCuts.filter((c: AnyRec) => !c.batch_id || !batchIds.has(c.batch_id));
        const renderCutRow = (c: AnyRec, batchResQty = 0, batchCutCount = 1, cutUnit = unitLabel) => (
          <Box
            key={c.id}
            sx={{ p: 1.25, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow }}
          >
            <Stack
              direction={{ xs: "column", sm: "row" }}
              justifyContent="space-between"
              alignItems={{ xs: "stretch", sm: "center" }}
              spacing={{ xs: 0.75, sm: 1 }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {batchCutCount === 1 ? t("Целый отрез") : t("Отрез")}{" "}
                  <Box component="span" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                    {num(Number((c.remaining_length_mm / 1000).toFixed(2)))}{"\u00A0"}{t("м")}
                    {c.width_mm ? `\u00A0×\u00A0${mmToCm(c.width_mm)}\u00A0${t("см")}` : ""}
                  </Box>
                  {c.remaining_length_mm !== c.length_mm
                    ? ` ${t("из")} ${num(Number((c.length_mm / 1000).toFixed(2)))}\u00A0${t("м")}`
                    : ""}
                  {c.status !== "active" ? `, ${t("Завершено")}` : ""}
                </Typography>
                {c.status === "active" && batchResQty > 0 && batchCutCount === 1 && (
                  <Typography variant="caption" className="tabular-nums" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                    {t("из него отложено {{qty}} {{unit}} — отрежьте при раскрое", {
                      qty: num(batchResQty),
                      unit: cutUnit,
                    })}
                  </Typography>
                )}
              </Box>
              {c.status === "active" && (
                <Button
                  size="small"
                  variant="outlined"
                  sx={{
                    flexShrink: 0,
                    alignSelf: { xs: "flex-end", sm: "center" },
                    whiteSpace: "nowrap",
                    bgcolor: theme.palette.background.paper,
                    color: theme.md3.onSurface,
                    boxShadow: `0 1px 2px ${alpha(theme.md3.onSurface, 0.08)}`,
                    "&:hover": {
                      bgcolor: theme.md3.surfaceContainer,
                    },
                  }}
                  onClick={() => {
                    setSplitFor(splitFor === c.id ? null : c.id);
                    setSplitCm("");
                    setSplitError("");
                  }}
                >
                  {t("Разделить отрез")}
                </Button>
              )}
            </Stack>
            {splitFor === c.id && (
              <Stack direction="row" spacing={1} sx={{ mt: 1.25 }} alignItems="flex-start">
                <TextField
                  size="small"
                  label={t("Новая часть, м")}
                  value={splitCm}
                  onChange={(e) => {
                    setSplitCm(e.target.value);
                    setSplitError("");
                  }}
                  error={!!splitError}
                  helperText={splitError}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  sx={{ flex: 1 }}
                />
                <Button
                  variant="contained"
                  size="small"
                  onClick={async () => {
                    const mm = metersToMm(splitCm);
                    if (!mm) {
                      setSplitError(t("Укажите длину"));
                      return;
                    }
                    await post(`/api/v1/fabric-cuts/${c.id}/split`, { new_length_mm: mm });
                    invalidate();
                    setSplitFor(null);
                    setSplitCm("");
                    toast(t("Отрез разделён"));
                  }}
                >
                  {t("Готово")}
                </Button>
              </Stack>
            )}
          </Box>
        );
        const renderBatchesSection = () => (
          <Stack spacing={2} sx={{ height: "100%" }}>
            <Card sx={{ flex: 1 }}>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                  <Typography variant="h3">{t("Покупки и отрезы")}</Typography>
                  <Button
                    variant="contained"
                    size="small"
                    startIcon={<AddIcon />}
                    onClick={() => {
                      setBatchError("");
                      setBatchDay(dayInput());
                      setBatchSupplier(m.supplier || "");
                      setBatchOpen(true);
                    }}
                  >
                    {t("Покупка")}
                  </Button>
                </Stack>
                {(m.batches || []).length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {t("Нет данных")}
                  </Typography>
                ) : (
                  <Stack divider={<Divider flexItem />} spacing={1.5}>
                    {(() => {
                      const firstAvailableIdx = m.batches.findIndex(
                        (bx: AnyRec) => Number(bx.remaining_qty ?? bx.qty_received) - Number(bx.reserved_qty || 0) > 0,
                      );
                      return m.batches.map((b: AnyRec, bIdx: number) => {
                        const bUnit = UNITS[b.unit] || b.unit;
                        const remQty = b.remaining_qty != null ? Number(b.remaining_qty) : Number(b.qty_received);
                        const resQty = Number(b.reserved_qty || 0);
                        const freeQty = Math.max(0, remQty - resQty);
                        const batchCuts = allCuts.filter((c: AnyRec) => c.batch_id === b.id);
                        const isFifoNext = m.batches.length > 1 && bIdx === firstAvailableIdx;
                        const resProjs: AnyRec[] = b.reserved_projects || [];
                        const dateNode = (
                          <Box component="span" sx={{ whiteSpace: "nowrap" }}>
                            {dateRu(b.purchased_at)}
                            {b.supplier ? `, ${b.supplier}` : ""}
                          </Box>
                        );
                        return (
                          <Box key={b.id}>
                            <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                              <Box sx={{ minWidth: 0 }}>
                                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                                  <Typography variant="body1" className="tabular-nums" sx={{ fontWeight: 600 }}>
                                    {remQty > 0 ? `${t("Свободно")} ${num(freeQty)} ${bUnit}` : t("Израсходована")}
                                  </Typography>
                                  {isFifoNext && (
                                    <Chip
                                      size="small"
                                      label={t("Ранняя из свободных")}
                                      sx={{
                                        height: 20,
                                        fontSize: "0.6875rem",
                                        fontWeight: 600,
                                        bgcolor: theme.md3.primaryContainer,
                                        color: theme.md3.onPrimaryContainer,
                                      }}
                                    />
                                  )}
                                </Stack>
                                <Typography variant="body2" className="tabular-nums" color="text.secondary" sx={{ mt: 0.25 }}>
                                  {resProjs.length > 0 ? (
                                    <>
                                      {t("Отложено")} {num(resQty)} {bUnit} {t("под")}{" "}
                                      {resProjs.map((rp: AnyRec, idx: number) => (
                                        <Box component="span" key={rp.project_id}>
                                          {idx > 0 ? ", " : ""}
                                          <Link
                                            className="tap"
                                            component="button"
                                            type="button"
                                            underline="hover"
                                            onClick={() => void navigate({ to: "/projects/$id", params: { id: rp.project_id } })}
                                            sx={{ fontFamily: "inherit", fontSize: "inherit", verticalAlign: "baseline" }}
                                          >
                                            {rp.project_name}
                                          </Link>
                                        </Box>
                                      ))}
                                      {", "}
                                      {t("от")} {dateNode}
                                    </>
                                  ) : resQty > 0 ? (
                                    <>
                                      {t("Отложено")} {num(resQty)} {bUnit}, {t("от")} {dateNode}
                                    </>
                                  ) : (
                                    <>
                                      {t("Куплено")} {num(b.qty_received)} {bUnit}, {dateNode}
                                    </>
                                  )}
                                </Typography>
                              </Box>
                              <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, flexShrink: 0 }}>
                                {b.unit_cost != null ? `${money(b.unit_cost, b.currency)}/${bUnit}` : t("цена не указана")}
                              </Typography>
                            </Stack>
                            {batchCuts.length > 0 && (
                              <Stack spacing={0.75} sx={{ mt: 1 }}>
                                {batchCuts.map((c: AnyRec) => renderCutRow(c, resQty, batchCuts.length, bUnit))}
                              </Stack>
                            )}
                          </Box>
                        );
                      });
                    })()}
                  </Stack>
                )}
              </CardContent>
            </Card>

            {orphanCuts.length > 0 && (
              <Card>
                <CardContent>
                  <Typography variant="h3" sx={{ mb: 1.5 }}>
                    {t("Другие отрезы")}
                  </Typography>
                  <Stack spacing={1}>{orphanCuts.map((c: AnyRec) => renderCutRow(c, 0, orphanCuts.length, unitLabel))}</Stack>
                </CardContent>
              </Card>
            )}
          </Stack>
        );
        const renderParamsCard = () => (
          <Card>
            <CardContent>
              {specRows.length === 0 ? (
                <Stack spacing={1.5} alignItems="flex-start">
                  <Typography variant="body2" color="text.secondary">
                    {t("Нет данных")}
                  </Typography>
                  <Button variant="outlined" size="small" onClick={openEdit}>
                    {t("Изменить карточку")}
                  </Button>
                </Stack>
              ) : (
                <Stack divider={<Divider flexItem />} spacing={1.25}>
                  {specRows.map(([k, v]) => (
                    <Stack
                      key={k}
                      direction={{ xs: "column", sm: "row" }}
                      justifyContent="space-between"
                      spacing={0.5}
                      sx={{ py: 0.25 }}
                    >
                      <Typography variant="body2" color="text.secondary">
                        {k}
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 400, textAlign: { sm: "right" } }}>
                        {v}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        );

        if (isDesktop ? tab !== 2 : tab === 0) {
          return isDesktop ? (
            <Grid container spacing={2} alignItems="flex-start">
              <Grid size={{ md: 4.5 }}>{renderParamsCard()}</Grid>
              <Grid size={{ md: 7.5 }}>{renderBatchesSection()}</Grid>
            </Grid>
          ) : (
            renderParamsCard()
          );
        }
        if (tab === 1) {
          return renderBatchesSection();
        }
        return null;
      })()}

      {tab === 2 && !preview && (
        <Card>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
              <Typography variant="h3">{t("История использования")}</Typography>
              <Button
                variant="outlined"
                size="small"
                startIcon={<ExposureOutlinedIcon />}
                onClick={() => {
                  setAdjustDelta("");
                  setAdjustComment("");
                  setAdjustError("");
                  setAdjustOpen(true);
                }}
              >
                {t("Корректировка")}
              </Button>
            </Stack>
            {(m.usage || []).length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("Этот материал ещё не расходовался на изделия")}
              </Typography>
            ) : (
              <List disablePadding>
                {m.usage.map((u: AnyRec, i: number) => (
                  <ListItem key={u.id} divider={i < m.usage.length - 1} disableGutters>
                    <ListItemText
                      primary={u.project_name || u.comment || t("Списание")}
                      secondary={[dateRu(u.created_at), u.client_name].filter(Boolean).join(", ")}
                    />
                    <Typography variant="body2" sx={{ fontWeight: 600 }} className="tabular-nums">
                      {num(u.qty)} {unitFor(u.qty, u.unit)}
                    </Typography>
                  </ListItem>
                ))}
              </List>
            )}
          </CardContent>
        </Card>
      )}

      {/* Диалог редактирования карточки */}
      <ResponsiveSheet
        open={editOpen && !!editForm}
        onClose={() => setEditOpen(false)}
        title={t("Изменить карточку")}
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={saveEdit.isPending}
            onClick={() => {
              if (!editForm?.name?.trim()) {
                setEditNameError(t("Укажите название"));
                return;
              }
              setEditNameError("");
              if (badNumber(editForm.width_cm, editForm.density_gm2, editForm.shrinkage_text, editForm.repeat_cm)) return;
              saveEdit.mutate();
            }}
          >
            {saveEdit.isPending ? t("Сохранение…") : t("Сохранить")}
          </Button>
        }
      >
        {editForm && (
          <Stack spacing={2}>
            <TextField
              label={t("Название")}
              value={editForm.name || ""}
              onChange={(e) => {
                setEditForm({ ...editForm, name: e.target.value });
                setEditNameError("");
              }}
              error={!!editNameError}
              helperText={editNameError}
              fullWidth
            />
            <CategorySelectPair
              value={editForm.category_id || ""}
              onChange={(cid) => setEditForm({ ...editForm, category_id: cid || null })}
              categories={categories.data || []}
              emptyLabel={t("Не выбрана")}
            />
            <FormControl fullWidth>
              <InputLabel id="mat-storage-label">{t("Место хранения")}</InputLabel>
              <Select
                labelId="mat-storage-label"
                label={t("Место хранения")}
                value={editForm.storage_location_id || ""}
                onChange={(e) => setEditForm({ ...editForm, storage_location_id: e.target.value || null })}
              >
                <MenuItem value="">{t("Не указано")}</MenuItem>
                {(storage.data || []).map((loc: AnyRec) => (
                  <MenuItem key={loc.id} value={loc.id}>
                    {t(loc.name)}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label={t("Цвета (через запятую)")}
              value={editForm.colorsText || ""}
              onChange={(e) => setEditForm({ ...editForm, colorsText: e.target.value })}
              fullWidth
            />
            <TextField
              label={t("Теги (через запятую)")}
              value={editForm.tagsText || ""}
              onChange={(e) => setEditForm({ ...editForm, tagsText: e.target.value })}
              fullWidth
            />
            <Grid container spacing={1.5}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Производитель")}
                  value={editForm.manufacturer || ""}
                  onChange={(e) => setEditForm({ ...editForm, manufacturer: e.target.value })}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Артикул")}
                  value={editForm.sku || ""}
                  onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Поставщик")}
                  value={editForm.supplier || ""}
                  onChange={(e) => setEditForm({ ...editForm, supplier: e.target.value })}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Ссылка на товар")}
                  value={editForm.product_url || ""}
                  onChange={(e) => setEditForm({ ...editForm, product_url: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "url", autoCapitalize: "none" } }}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Тип ткани")}
                  value={editForm.fabric_type || ""}
                  onChange={(e) => setEditForm({ ...editForm, fabric_type: e.target.value })}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Состав")}
                  value={editForm.composition || ""}
                  onChange={(e) => setEditForm({ ...editForm, composition: e.target.value })}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 6 }}>
                <TextField
                  label={t("Ширина, см")}
                  value={editForm.width_cm || ""}
                  onChange={(e) => setEditForm({ ...editForm, width_cm: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 6 }}>
                <TextField
                  label={t("Плотность, г/м²")}
                  value={editForm.density_gm2 || ""}
                  onChange={(e) => setEditForm({ ...editForm, density_gm2: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "numeric" } }}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <FormControl fullWidth>
                  <InputLabel id="mat-stretch-label">{t("Растяжимость")}</InputLabel>
                  <Select
                    labelId="mat-stretch-label"
                    label={t("Растяжимость")}
                    value={editForm.stretch || ""}
                    onChange={(e) => setEditForm({ ...editForm, stretch: e.target.value })}
                  >
                    <MenuItem value="">{t("Не указано")}</MenuItem>
                    <MenuItem value="none">{t("Нет")}</MenuItem>
                    <MenuItem value="low">{t("Слабая")}</MenuItem>
                    <MenuItem value="medium">{t("Средняя")}</MenuItem>
                    <MenuItem value="high">{t("Сильная")}</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  label={t("Сезонность")}
                  value={editForm.season || ""}
                  onChange={(e) => setEditForm({ ...editForm, season: e.target.value })}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 6 }}>
                <TextField
                  label={t("Усадка, %")}
                  value={editForm.shrinkage_text || ""}
                  onChange={(e) => setEditForm({ ...editForm, shrinkage_text: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 6 }}>
                <TextField
                  label={t("Раппорт, см")}
                  value={editForm.repeat_cm || ""}
                  onChange={(e) => setEditForm({ ...editForm, repeat_cm: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              </Grid>
            </Grid>
            <FormControlLabel
              control={
                <Checkbox
                  checked={!!editForm.decatized}
                  onChange={(e) => setEditForm({ ...editForm, decatized: e.target.checked })}
                />
              }
              label={t("Проведена предварительная декатировка")}
            />
            <TextField
              label={t("Уход")}
              multiline
              rows={2}
              value={editForm.care || ""}
              onChange={(e) => setEditForm({ ...editForm, care: e.target.value })}
              fullWidth
            />
            <TextField
              label={t("Особенности раскроя")}
              multiline
              rows={2}
              value={editForm.cutting_notes || ""}
              onChange={(e) => setEditForm({ ...editForm, cutting_notes: e.target.value })}
              fullWidth
            />
            <TextField
              label={t("Описание")}
              multiline
              rows={2}
              value={editForm.description || ""}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              fullWidth
            />
          </Stack>
        )}
      </ResponsiveSheet>

      {/* Добавить покупку (партию) */}
      <ResponsiveSheet
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        title={t("Новая покупка")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={addBatch.isPending}
            onClick={() => {
              const qVal = parseDecimal(batchQty);
              if (qVal === null || qVal <= 0) {
                setBatchError(t("Укажите количество"));
                return;
              }
              setBatchError("");
              if (badNumber(batchCost, batchCutM)) return;
              addBatch.mutate();
            }}
          >
            {t("Добавить покупку")}
          </Button>
        }
      >
        <Stack spacing={2}>
          <TextField
            label={`${t("Количество")} (${unitLabel})`}
            value={batchQty}
            onChange={(e) => {
              setBatchQty(e.target.value);
              setBatchError("");
            }}
            error={!!batchError}
            helperText={batchError}
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
            fullWidth
          />
          <TextField
            label={t("Цена за единицу, {{currency}}", { currency: curSym })}
            value={batchCost}
            onChange={(e) => setBatchCost(e.target.value)}
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
            fullWidth
          />
          <TextField
            label={t("Дата покупки")}
            type="date"
            value={batchDay}
            onChange={(e) => setBatchDay(e.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayInput() } }}
            fullWidth
          />
          <TextField
            label={t("Поставщик")}
            value={batchSupplier}
            onChange={(e) => setBatchSupplier(e.target.value)}
            fullWidth
          />
          {m.material_type === "fabric" && m.base_unit === "m" && (
            <TextField
              label={t("Отрез, м (необязательно)")}
              value={batchCutM}
              onChange={(e) => setBatchCutM(e.target.value)}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
          )}
        </Stack>
      </ResponsiveSheet>

      {/* Ручная корректировка остатка */}
      <ResponsiveSheet
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title={t("Корректировка остатка")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            onClick={async () => {
              const delta = parseDecimal(adjustDelta);
              if (delta === null || delta === 0) {
                setAdjustError(t("Укажите количество"));
                return;
              }
              try {
                const res = await mutateOfflineSafe(
                  "POST",
                  "/api/v1/stock-movements/adjustment",
                  {
                    material_id: id,
                    qty_delta: String(delta),
                    unit: m.base_unit,
                    comment: adjustComment.trim(),
                  },
                  t("queue.adjustStock", { name: m.name }),
                );
                invalidate();
                setAdjustOpen(false);
                toast(res.queued ? t("queue.savedOffline") : t("Остаток скорректирован"), res.queued ? "info" : "success");
              } catch (e) {
                toastError(e, t("common.error"));
              }
            }}
          >
            {t("Сохранить")}
          </Button>
        }
      >
        <Stack spacing={2}>
          <TextField
            label={t("Изменение остатка (+/-)")}
            placeholder="-0,5 / +1,2"
            value={adjustDelta}
            onChange={(e) => {
              setAdjustDelta(e.target.value);
              setAdjustError("");
            }}
            error={!!adjustError}
            helperText={adjustError}
            // не decimal: на цифровой клавиатуре iPhone нет минуса
            fullWidth
          />
          <TextField
            label={t("Причина корректировки")}
            value={adjustComment}
            onChange={(e) => setAdjustComment(e.target.value)}
            fullWidth
          />
        </Stack>
      </ResponsiveSheet>

      {/* Добавить в идею */}
      <ResponsiveSheet open={ideaOpen} onClose={() => setIdeaOpen(false)} title={t("Добавить в идею")} maxWidth="xs">
        <Stack spacing={2}>
          <Box
            component="form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newIdeaName.trim()) return;
              const col = await post<AnyRec>("/api/v1/collections", { name: newIdeaName.trim() });
              // Идея уже создана: очищаем поле сразу, иначе повтор создаст вторую
              setNewIdeaName("");
              const added = await post(`/api/v1/collections/${col.id}/items`, { kind: "material", ref_id: id }).then(
                () => true,
                () => false,
              );
              qc.invalidateQueries({ queryKey: ["collections"] });
              // При ошибке форма остаётся: новая идея появится в списке ниже, её можно выбрать
              if (!added) return;
              setIdeaOpen(false);
              toast(t("Материал добавлен в идею"));
            }}
          >
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                label={t("Новая идея")}
                value={newIdeaName}
                onChange={(e) => setNewIdeaName(e.target.value)}
                fullWidth
              />
              <Button type="submit" variant="contained" disabled={!newIdeaName.trim()}>
                {t("Создать")}
              </Button>
            </Stack>
          </Box>
          {(collections.data || []).length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("Идей пока нет. Создайте первую выше.")}
            </Typography>
          ) : (
            <List disablePadding>
              {(collections.data || []).map((col: AnyRec, i: number) => (
                <ListItemButton
                  key={col.id}
                  divider={i < (collections.data || []).length - 1}
                  onClick={async () => {
                    await post(`/api/v1/collections/${col.id}/items`, { kind: "material", ref_id: id });
                    qc.invalidateQueries({ queryKey: ["collections"] });
                    qc.invalidateQueries({ queryKey: ["collection", col.id] });
                    setIdeaOpen(false);
                    toast(t("Материал добавлен в идею"));
                  }}
                >
                  <ListItemText primary={col.name} />
                  <Typography variant="caption" color="text.secondary">
                    {col.items_count ?? 0}
                  </Typography>
                </ListItemButton>
              ))}
            </List>
          )}
        </Stack>
      </ResponsiveSheet>

      {/* Lightbox */}
      {lightbox !== null && lightboxImages.length > 0 && (
        <Lightbox
          images={lightboxImages}
          index={lightbox}
          onClose={() => setLightbox(null)}
          onIndex={setLightbox}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            {visibleMedia.length > 1 && (
              <IconButton
                disabled={lightbox === 0}
                aria-label={t("Сместить фото влево")}
                onClick={async () => {
                  const ids = visibleMedia.map((y: AnyRec) => y.id);
                  [ids[lightbox - 1], ids[lightbox]] = [ids[lightbox], ids[lightbox - 1]];
                  await post("/api/v1/media/reorder", { ids });
                  invalidate();
                  setLightbox(lightbox - 1);
                }}
                sx={onDark}
              >
                <ChevronLeftIcon />
              </IconButton>
            )}
            {visibleMedia[lightbox] && m.primary_media_id !== visibleMedia[lightbox].id && (
              <Button
                variant="contained"
                onClick={async () => {
                  await patch(`/api/v1/materials/${id}`, {
                    name: m.name,
                    category_id: m.category_id || null,
                    material_type: m.material_type,
                    base_unit: m.base_unit,
                    storage_location_id: m.storage_location_id || null,
                    primary_media_id: visibleMedia[lightbox].id,
                  });
                  invalidate();
                  toast(t("Главное фото обновлено"));
                }}
              >
                {t("Сделать главным фото")}
              </Button>
            )}
            {visibleMedia[lightbox] && (
              <Button
                variant="outlined"
                startIcon={<DeleteOutlineIcon />}
                onClick={() => {
                  const pid = visibleMedia[lightbox]?.id;
                  setLightbox(null);
                  if (!pid) return;
                  scheduleDelete({
                    key: `photo:${pid}`,
                    message: t("Фото в корзине"),
                    commit: async () => {
                      await del(`/api/v1/media/${pid}`);
                      void qc.invalidateQueries({ queryKey: ["trash"] });
                      invalidate();
                    },
                  });
                }}
                sx={onDark}
              >
                {t("Удалить")}
              </Button>
            )}
            {visibleMedia.length > 1 && (
              <IconButton
                disabled={lightbox === visibleMedia.length - 1}
                aria-label={t("Сместить фото вправо")}
                onClick={async () => {
                  const ids = visibleMedia.map((y: AnyRec) => y.id);
                  [ids[lightbox + 1], ids[lightbox]] = [ids[lightbox], ids[lightbox + 1]];
                  await post("/api/v1/media/reorder", { ids });
                  invalidate();
                  setLightbox(lightbox + 1);
                }}
                sx={onDark}
              >
                <ChevronRightIcon />
              </IconButton>
            )}
          </Stack>
        </Lightbox>
      )}
      <MobileBottomBar>
        <Button
          variant="outlined"
          startIcon={<CreateNewFolderOutlinedIcon />}
          onClick={() => setIdeaOpen(true)}
          sx={{ flex: "1 1 auto", px: 1.5, minHeight: 46, whiteSpace: "nowrap" }}
        >
          {t("В идею")}
        </Button>
        <Button
          variant="contained"
          startIcon={<ContentCutOutlinedIcon />}
          onClick={() =>
            void navigate({
              to: "/projects",
              search: { tab: "projects", add: "project", materialId: id } as never,
            })
          }
          sx={{ flex: "1.35 1 auto", px: 1.5, minHeight: 46, whiteSpace: "nowrap" }}
        >
          {t("Создать изделие")}
        </Button>
      </MobileBottomBar>
    </Box>
  );
}

export function MaterialDetailRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <MaterialDetailPage key={id} id={id} />;
}
