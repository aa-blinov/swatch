import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CloseIcon from "@mui/icons-material/Close";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import GridViewOutlinedIcon from "@mui/icons-material/GridViewOutlined";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import SearchIcon from "@mui/icons-material/Search";
import ShoppingBagOutlinedIcon from "@mui/icons-material/ShoppingBagOutlined";
import TextureOutlinedIcon from "@mui/icons-material/TextureOutlined";
import TimerOutlinedIcon from "@mui/icons-material/TimerOutlined";
import TuneIcon from "@mui/icons-material/Tune";
import ViewListOutlinedIcon from "@mui/icons-material/ViewListOutlined";
import Alert from "@mui/material/Alert";
import Badge from "@mui/material/Badge";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import InputLabel from "@mui/material/InputLabel";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Select from "@mui/material/Select";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "../../lib/i18n";
import { ListMotion } from "../../lib/motion";
import { lazyNow } from "../../lib/lazyNow";
import { useStaged } from "../../lib/useStaged";

import { prefetchRoute } from "../../app/router";
import { EmptyState } from "../../components/EmptyState";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { get, post, type AnyRec } from "../../lib/api";
import { coalesceBootstrap, type OnboardingProgress } from "../../lib/bootstrap";
import { currencySymbol } from "../../lib/currency";
import { MATERIAL_TYPES, UNITS, money, num, unitFor } from "../../lib/format";
import { toast, toastError, useCategories, useMe, usePersistentState } from "../../lib/hooks";
import i18n from "../../lib/i18n";
import { apiUrl } from "../../platform";
import { CategorySelectPair } from "./CategorySelectPair";

const QuickMaterialDialog = lazyNow(() => import("./QuickMaterialDialog").then((m) => m.QuickMaterialDialog));

/** Окно живёт отдельно от страницы: иначе его открытие перерисовывает весь список под ним. */
function AddMaterial({ openRef }: { openRef: RefObject<() => void> }) {
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    openRef.current = () => setOpen(true);
  }, [openRef]);
  return open ? <QuickMaterialDialog open onClose={() => setOpen(false)} /> : null;
}

export function MaterialsPage() {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const search = useSearch({ strict: false }) as { add?: string };
  const curSym = currencySymbol();

  const [q, setQ] = usePersistentState("swatch.materials.q", "");
  const [categoryId, setCategoryId] = usePersistentState("swatch.materials.category", "");
  const [sort, setSort] = usePersistentState("swatch.materials.sort", "created_desc");
  const [onlyStock, setOnlyStock] = usePersistentState("swatch.materials.stock", false);
  const [priceFrom, setPriceFrom] = usePersistentState("swatch.materials.priceFrom", "");
  const [priceTo, setPriceTo] = usePersistentState("swatch.materials.priceTo", "");
  const [minFreePiece, setMinFreePiece] = usePersistentState("swatch.materials.minFreePiece", "");
  const [archived, setArchived] = usePersistentState("swatch.materials.archived", false);
  const [view, setView] = usePersistentState<"grid" | "list">("swatch.materials.view", "grid");

  const openAdd = useRef(() => {});
  useEffect(() => {
    void QuickMaterialDialog.preload().catch(() => {});
  }, []);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftCat, setDraftCat] = useState("");
  const [draftSort, setDraftSort] = useState("created_desc");
  const [draftStock, setDraftStock] = useState(false);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [draftMinPiece, setDraftMinPiece] = useState("");
  const [draftArchived, setDraftArchived] = useState(false);

  const categories = useCategories();
  const me = useMe();
  const [demoLoading, setDemoLoading] = useState(false);
  const [checklistDismissed, setChecklistDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("lapka-checklist-dismissed") === "1";
    } catch {
      return false;
    }
  });
  const hasDemo = Boolean(me.data?.settings?.demo_ids);
  const workMode = String(me.data?.settings?.work_mode || "both");
  const progressQuery = useQuery({
    queryKey: ["onboarding-progress"],
    queryFn: () =>
      coalesceBootstrap(
        (d) => d.onboarding_progress,
        () => get<OnboardingProgress>("/api/v1/onboarding/progress"),
      ),
    enabled: !!me.data && !checklistDismissed && !hasDemo,
    staleTime: 60_000,
  });

  const handleLoadDemo = async () => {
    setDemoLoading(true);
    try {
      await post("/api/v1/onboarding/demo", { lang: i18n.language.startsWith("en") ? "en" : "ru" });
      await qc.invalidateQueries();
      toast(t("onboarding.demoLoaded"), "success");
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      setDemoLoading(false);
    }
  };

  useEffect(() => {
    if (search.add === "material") {
      openAdd.current();
      void navigate({ to: "/", search: {} as never, replace: true });
    }
  }, [search.add, navigate]);

  const params = new URLSearchParams({ page_size: "48", sort });
  if (archived) params.set("archived", "true");
  if (q.trim()) params.set("q", q.trim());
  if (categoryId) params.set("category_id", categoryId);
  if (onlyStock) params.set("has_stock", "true");
  if (priceFrom) params.set("min_price", priceFrom.replace(",", "."));
  if (priceTo) params.set("max_price", priceTo.replace(",", "."));
  if (minFreePiece) params.set("min_free_piece", minFreePiece.replace(",", "."));
  const queryParamsStr = params.toString();

  const query = useInfiniteQuery({
    queryKey: ["materials", queryParamsStr],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      queryParamsStr === "page_size=48&sort=created_desc" && pageParam === 1
        ? coalesceBootstrap(
            (d) => (d.materials ?? undefined) as AnyRec | undefined,
            () => get<AnyRec>(`/api/v1/materials?${queryParamsStr}&page=${pageParam}`),
            true,
          )
        : get<AnyRec>(`/api/v1/materials?${queryParamsStr}&page=${pageParam}`),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, pg) => sum + ((pg.items || []) as AnyRec[]).length, 0);
      return loaded < Number(lastPage.total || 0) ? Number(lastPage.page || allPages.length) + 1 : undefined;
    },
  });
  const shoppingQuery = useQuery({
    queryKey: ["shopping", "summary"],
    queryFn: () =>
      coalesceBootstrap(
        (d) => d.shopping_summary,
        () => get<{ count: number }>("/api/v1/shopping/summary"),
      ),
  });

  const items: AnyRec[] = useMemo(
    () => (query.data?.pages || []).flatMap((pg) => (pg.items || []) as AnyRec[]),
    [query.data],
  );
  const shown = useStaged(items);
  const totalCount: number = Number(query.data?.pages?.[0]?.total ?? items.length);
  const topCats = useMemo(
    () => (categories.data || []).filter((c: AnyRec) => !c.parent_id),
    [categories.data],
  );
  const shoppingCount = shoppingQuery.data?.count ?? 0;

  const activeFilterCount =
    (categoryId ? 1 : 0) +
    (onlyStock ? 1 : 0) +
    (priceFrom ? 1 : 0) +
    (priceTo ? 1 : 0) +
    (minFreePiece ? 1 : 0) +
    (sort !== "created_desc" ? 1 : 0) +
    (archived ? 1 : 0);

  const openFilters = () => {
    setDraftCat(categoryId);
    setDraftSort(sort);
    setDraftStock(onlyStock);
    setDraftFrom(priceFrom);
    setDraftTo(priceTo);
    setDraftMinPiece(minFreePiece);
    setDraftArchived(archived);
    setFilterOpen(true);
  };

  const applyFilters = () => {
    setCategoryId(draftCat);
    setSort(draftSort);
    setOnlyStock(draftStock);
    setPriceFrom(draftFrom);
    setPriceTo(draftTo);
    setMinFreePiece(draftMinPiece);
    setArchived(draftArchived);
    setFilterOpen(false);
  };

  const resetFilters = () => {
    setDraftCat("");
    setDraftSort("created_desc");
    setDraftStock(false);
    setDraftFrom("");
    setDraftTo("");
    setDraftMinPiece("");
    setDraftArchived(false);
  };

  return (
    <Stack spacing={2}>
      <ListMotion ids={items.map((x: AnyRec) => String(x.id))} />
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1.5}>
        <Typography variant="h1">{t("Материалы")}</Typography>
        <Button
          variant="contained"
          size={isDesktop ? "medium" : "small"}
          startIcon={<AddIcon fontSize="small" />}
          onMouseEnter={() => void QuickMaterialDialog.preload().catch(() => {})}
          onTouchStart={() => void QuickMaterialDialog.preload().catch(() => {})}
          onClick={() => openAdd.current()}
          sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          {isDesktop ? t("Добавить") : t("Ткань")}
        </Button>
      </Stack>

      {/* Одна спокойная строка поиска + (на десктопе фильтры состояния) + покупки + фильтры + вид */}
      <Stack direction="row" spacing={1} alignItems="center">
        <TextField
          placeholder={t("Поиск…")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          size="small"
          fullWidth
          slotProps={{
            htmlInput: { "aria-label": t("Поиск материалов") },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
              endAdornment: q ? (
                <InputAdornment position="end">
                  <IconButton
                    size="small"
                    aria-label={t("Очистить поиск")}
                    onClick={() => setQ("")}
                  >
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : null,
            },
          }}
        />
        {isDesktop && (
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Chip
              label={t("В наличии")}
              clickable
              color={onlyStock ? "primary" : "default"}
              variant={onlyStock ? "filled" : "outlined"}
              onClick={() => setOnlyStock((v) => !v)}
              sx={{ flexShrink: 0, height: 40 }}
            />
            <Chip
              icon={<ArchiveOutlinedIcon sx={{ fontSize: 16 }} />}
              label={t("Архив")}
              clickable
              color={archived ? "primary" : "default"}
              variant={archived ? "filled" : "outlined"}
              onClick={() => setArchived((v) => !v)}
              sx={{ flexShrink: 0, height: 40 }}
            />
          </Stack>
        )}
        <IconButton
          className="tap"
          aria-label={t("Список покупок")}
          onClick={() => void navigate({ to: "/profile", search: { tab: "shopping" } as never })}
          sx={{
            width: 40,
            height: 40,
            minWidth: 40,
            minHeight: 40,
            border: `1px solid ${theme.md3.outlineVariant}`,
            bgcolor: theme.palette.background.paper,
          }}
        >
          <Badge badgeContent={shoppingCount} color="primary">
            <ShoppingBagOutlinedIcon fontSize="small" />
          </Badge>
        </IconButton>
        <IconButton
          className="tap"
          aria-label={t("Фильтры")}
          onClick={openFilters}
          sx={{
            width: 40,
            height: 40,
            minWidth: 40,
            minHeight: 40,
            border: `1px solid ${theme.md3.outlineVariant}`,
            bgcolor: theme.palette.background.paper,
          }}
        >
          <Badge badgeContent={activeFilterCount} color="primary">
            <TuneIcon fontSize="small" />
          </Badge>
        </IconButton>
        <IconButton
          className="tap"
          aria-label={t("Переключить вид")}
          onClick={() => setView(view === "grid" ? "list" : "grid")}
          sx={{
            width: 40,
            height: 40,
            minWidth: 40,
            minHeight: 40,
            border: `1px solid ${theme.md3.outlineVariant}`,
            bgcolor: theme.palette.background.paper,
          }}
        >
          {view === "grid" ? <ViewListOutlinedIcon fontSize="small" /> : <GridViewOutlinedIcon fontSize="small" />}
        </IconButton>
      </Stack>

      {/* Единственная компактная строка чипов (на десктопе только категории — в одну чистую линию!) */}
      <Box
        className="no-scrollbar"
        sx={{
          display: "flex",
          alignItems: "center",
          minHeight: 34,
          gap: 1,
          overflowX: { xs: "auto", md: "visible" },
          flexWrap: { xs: "nowrap", md: "wrap" },
          pb: 0.25,
          pr: { xs: 2.5, md: 0 },
          WebkitMaskImage: { xs: "linear-gradient(to right, #000 90%, transparent 100%)", md: "none" },
          maskImage: { xs: "linear-gradient(to right, #000 90%, transparent 100%)", md: "none" },
        }}
      >
        <Chip
          label={t("Все")}
          clickable
          color={!categoryId && !archived ? "primary" : "default"}
          variant={!categoryId && !archived ? "filled" : "outlined"}
          onClick={() => {
            setCategoryId("");
            setArchived(false);
          }}
          sx={{ flexShrink: 0 }}
        />
        {topCats.map((c: AnyRec) => (
          <Chip
            key={c.id}
            label={c.name}
            clickable
            color={categoryId === c.id ? "primary" : "default"}
            variant={categoryId === c.id ? "filled" : "outlined"}
            onClick={() => setCategoryId(categoryId === c.id ? "" : c.id)}
            sx={{ flexShrink: 0 }}
          />
        ))}
        {!isDesktop && (
          <>
            <Chip
              label={t("В наличии")}
              clickable
              color={onlyStock ? "primary" : "default"}
              variant={onlyStock ? "filled" : "outlined"}
              onClick={() => setOnlyStock((v) => !v)}
              sx={{ flexShrink: 0 }}
            />
            <Chip
              icon={<ArchiveOutlinedIcon sx={{ fontSize: 16 }} />}
              label={t("Архив")}
              clickable
              color={archived ? "primary" : "default"}
              variant={archived ? "filled" : "outlined"}
              onClick={() => setArchived((v) => !v)}
              sx={{ flexShrink: 0 }}
            />
          </>
        )}
      </Box>

      {/* Контент каталога */}
      {items.length > 0 && !hasDemo && !checklistDismissed && progressQuery.data && (() => {
        const p = progressQuery.data;
        const checklist = [
          { done: p.has_materials, label: t("onboarding.checkMaterial"), onClick: () => openAdd.current() },
          { done: p.has_hourly_rate, label: t("onboarding.checkRate"), onClick: () => void navigate({ to: "/profile", search: { tab: "settings" } as never }) },
          { done: p.has_collections, label: t("onboarding.checkIdea"), onClick: () => void navigate({ to: "/collections" }) },
          { done: p.has_projects, label: t("onboarding.checkProject"), onClick: () => void navigate({ to: "/projects", search: { add: "project" } as never }) },
        ];
        if (checklist.every((c) => c.done)) return null;
        return (
          <Card sx={{ mb: 2 }}>
            <CardContent sx={{ p: { xs: 1.5, sm: 2 }, "&:last-child": { pb: { xs: 1.5, sm: 2 } } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {t("onboarding.checklistTitle")}
                </Typography>
                <IconButton
                  size="small"
                  aria-label={t("onboarding.checklistDismiss")}
                  onClick={() => {
                    setChecklistDismissed(true);
                    try {
                      localStorage.setItem("lapka-checklist-dismissed", "1");
                    } catch {
                      /* noop */
                    }
                  }}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {checklist.map((item) => (
                  <Chip
                    key={item.label}
                    clickable={!item.done}
                    onClick={item.done ? undefined : item.onClick}
                    icon={
                      item.done ? (
                        <CheckCircleIcon sx={{ fontSize: 16, color: `${theme.md3.success} !important` }} />
                      ) : (
                        <RadioButtonUncheckedIcon sx={{ fontSize: 16 }} />
                      )
                    }
                    label={item.label}
                    variant="outlined"
                    sx={{
                      textDecoration: item.done ? "line-through" : "none",
                      opacity: item.done ? 0.72 : 1,
                    }}
                  />
                ))}
              </Stack>
            </CardContent>
          </Card>
        );
      })()}
      {query.isPending ? (
        <Grid container spacing={isDesktop ? 2 : 1.5}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Grid key={i} size={{ xs: 6, sm: 4, md: 4 }}>
              <Skeleton variant="rounded" height={isDesktop ? 108 : 196} sx={{ borderRadius: "16px" }} />
            </Grid>
          ))}
        </Grid>
      ) : query.isLoadingError ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => void query.refetch()}>
              {t("common.retry")}
            </Button>
          }
        >
          {query.error instanceof Error ? query.error.message : t("Ошибка загрузки")}
        </Alert>
      ) : items.length === 0 ? (
        activeFilterCount || q ? (
          <EmptyState
            title={t("Ничего не найдено")}
            text={t("Измените поиск или фильтры.")}
            action={
              <Button
                variant="outlined"
                onClick={() => {
                  setQ("");
                  setCategoryId("");
                  setOnlyStock(false);
                  setPriceFrom("");
                  setPriceTo("");
                  setMinFreePiece("");
                  setSort("created_desc");
                  setArchived(false);
                }}
              >
                {t("Сбросить")}
              </Button>
            }
          />
        ) : (
          <Card sx={{ maxWidth: 460, mx: "auto", width: "100%" }}>
            <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
              <Typography variant="h2" sx={{ mb: 0.5 }}>
                {t("Добро пожаловать в Лапку")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {t("Не обязательно вносить весь шкаф сразу — начните с одного отреза или откройте готовый пример.")}
              </Typography>
              <Stack spacing={1.5} sx={{ mb: 2.5 }}>
                {[
                  { icon: <PhotoCameraOutlinedIcon fontSize="small" />, title: t("Добавьте первую ткань"), text: t("Сфотографируйте отрез, укажите метраж и цену — или добавьте позже.") },
                  { icon: <ContentCutOutlinedIcon fontSize="small" />, title: t("Создайте изделие"), text: t("Выберите ткань — сразу увидите, хватит ли метража и сколько выйдет себестоимость.") },
                  { icon: <TimerOutlinedIcon fontSize="small" />, title: t("Шейте с таймером"), text: t("Отмечайте время работы — стоимость труда посчитается сама.") },
                ].map((s) => (
                  <Stack key={s.title} direction="row" spacing={1.5} alignItems="flex-start">
                    <Box
                      sx={{
                        width: 36,
                        height: 36,
                        borderRadius: "50%",
                        flexShrink: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        bgcolor: theme.md3.primaryContainer,
                        color: theme.md3.onPrimaryContainer,
                      }}
                    >
                      {s.icon}
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                        {s.title}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.4 }}>
                        {s.text}
                      </Typography>
                    </Box>
                  </Stack>
                ))}
              </Stack>
              <Stack
                direction={{ xs: "column-reverse", sm: "row" }}
                spacing={1}
                justifyContent="flex-end"
                flexWrap="wrap"
                useFlexGap
              >
                <Button
                  variant="outlined"
                  disabled={demoLoading}
                  onClick={() => void handleLoadDemo()}
                  sx={{ whiteSpace: "nowrap", width: { xs: "100%", sm: "auto" } }}
                >
                  {t("onboarding.ctaDemo")}
                </Button>
                <Button
                  variant="contained"
                  onClick={() => openAdd.current()}
                  sx={{ whiteSpace: "nowrap", width: { xs: "100%", sm: "auto" } }}
                >
                  {t("Добавить первую ткань")}
                </Button>
              </Stack>
              {workMode !== "self" && (
                <Stack alignItems={{ xs: "stretch", sm: "flex-end" }} sx={{ mt: 1 }}>
                  <Button
                    variant="text"
                    size="small"
                    onClick={() => void navigate({ to: "/projects", search: { tab: "orders", add: "order" } as never })}
                    sx={{ whiteSpace: "nowrap", minHeight: 36 }}
                  >
                    {t("Принять заказ")}
                  </Button>
                </Stack>
              )}
            </CardContent>
          </Card>
        )
      ) : view === "grid" && isDesktop ? (
        <Grid container spacing={2}>
          {shown.map((m, idx) => {
            const unitLabel = unitFor(m.actual_qty, m.base_unit);
            const rawUnit = UNITS[m.base_unit] || m.base_unit;
            const hasReserved = Number(m.reserved_qty) > 0;
            const outOfStock = !m.archived && Number(m.actual_qty) <= 0;
            const hasPriceRange =
              m.min_unit_cost != null &&
              m.max_unit_cost != null &&
              Number(m.min_unit_cost) !== Number(m.max_unit_cost);
            return (
              <Grid key={m.id} data-mid={m.id} size={{ md: 4 }}>
                <Card
                  sx={{
                    height: "100%",
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "stretch",
                    ...(idx >= 12 ? { contentVisibility: "auto", containIntrinsicSize: "auto 110px" } : {}),
                  }}
                >
                  <CardActionArea
                    onMouseEnter={() => {
                      prefetchRoute("/materials/$id");
                      void qc.prefetchQuery({ queryKey: ["material", m.id], queryFn: () => get<AnyRec>(`/api/v1/materials/${m.id}`), staleTime: 60_000 });
                    }}
                    onTouchStart={() => {
                      prefetchRoute("/materials/$id");
                      void qc.prefetchQuery({ queryKey: ["material", m.id], queryFn: () => get<AnyRec>(`/api/v1/materials/${m.id}`), staleTime: 60_000 });
                    }}
                    onClick={() => void navigate({ to: "/materials/$id", params: { id: m.id } })}
                    sx={{ height: "100%", display: "flex", flexDirection: "row", alignItems: "stretch", justifyContent: "flex-start" }}
                  >
                    {m.primary_media_url ? (
                      <Box
                        component="img"
                        src={apiUrl(m.primary_media_url)}
                        alt={m.name}
                        loading={idx < 4 ? "eager" : "lazy"}
                        decoding="async"
                        sx={{
                          width: 96,
                          contain: "size", // высота не зависит от того, загрузилось ли фото
                          minHeight: 108,
                          objectFit: "cover",
                          flexShrink: 0,
                          display: "block",
                        }}
                      />
                    ) : (
                      <Box
                        sx={{
                          width: 96,
                          minHeight: 108,
                          flexShrink: 0,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          bgcolor: theme.md3.surfaceContainerLow,
                          color: theme.md3.onSurfaceVariant,
                        }}
                      >
                        <TextureOutlinedIcon fontSize="small" />
                      </Box>
                    )}
                    <CardContent
                      sx={{
                        p: 1.5,
                        "&:last-child": { pb: 1.5 },
                        flex: 1,
                        minWidth: 0,
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        gap: 0.75,
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={0.75} sx={{ minWidth: 0 }}>
                          <Typography
                            variant="subtitle2"
                            sx={{
                              fontWeight: 600,
                              lineHeight: 1.3,
                              flex: 1,
                              minWidth: 0,
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                            }}
                          >
                            {m.name}
                          </Typography>
                          {(m.archived || hasReserved) && (
                            <Chip
                              size="small"
                              label={m.archived ? t("В архиве") : `${t("Отложено")} ${num(m.reserved_qty)} ${rawUnit}`}
                              sx={{
                                height: 20,
                                fontSize: "0.6875rem",
                                fontWeight: 600,
                                fontVariantNumeric: "tabular-nums",
                                flexShrink: 0,
                                bgcolor: m.archived ? theme.palette.background.paper : theme.md3.warningContainer,
                                color: m.archived ? theme.md3.onSurface : theme.md3.onWarningContainer,
                              }}
                            />
                          )}
                        </Stack>
                        {(() => {
                          const sub = [
                            !m.primary_media_url ? MATERIAL_TYPES[m.material_type] || m.material_type : "",
                            !outOfStock && m.base_unit === "m" && Number(m.pieces_count) > 1 && Number(m.max_free_piece) > 0 && Number(m.max_free_piece) < Number(m.free_qty) - 0.01
                              ? t("до {{len}} м куском", { len: num(m.max_free_piece) })
                              : "",
                          ]
                            .filter(Boolean)
                            .join(", ");
                          return sub ? (
                            <Typography variant="caption" className="tabular-nums" color="text.secondary" noWrap sx={{ display: "block", mt: 0.25 }}>
                              {sub}
                            </Typography>
                          ) : null;
                        })()}
                      </Box>
                      <Stack
                        direction="row"
                        alignItems="baseline"
                        justifyContent="space-between"
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ mt: "auto", columnGap: 1, rowGap: 0.25, minWidth: 0 }}
                      >
                        <Typography
                          variant="body2"
                          className="tabular-nums"
                          color={outOfStock ? "text.secondary" : "text.primary"}
                          sx={{ fontWeight: outOfStock ? 400 : 500 }}
                        >
                          {outOfStock
                            ? t("Нет в наличии")
                            : hasReserved
                              ? `${num(m.free_qty)} ${t("из")} ${num(m.actual_qty)} ${unitLabel}`
                              : `${num(m.actual_qty)} ${unitLabel}`}
                        </Typography>
                        {hasPriceRange ? (
                          <Typography variant="caption" color="text.secondary" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                            {num(m.min_unit_cost)}–{money(m.max_unit_cost)}/{rawUnit}
                          </Typography>
                        ) : m.unit_cost ? (
                          <Typography variant="caption" color="text.secondary" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
                            {money(m.unit_cost)}/{rawUnit}
                          </Typography>
                        ) : null}
                      </Stack>
                    </CardContent>
                  </CardActionArea>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      ) : view === "grid" ? (
        <Grid container spacing={{ xs: 1.5, md: 2 }}>
          {shown.map((m, idx) => {
            const unitLabel = unitFor(m.actual_qty, m.base_unit);
            const rawUnit = UNITS[m.base_unit] || m.base_unit;
            const hasReserved = Number(m.reserved_qty) > 0;
            const outOfStock = !m.archived && Number(m.actual_qty) <= 0;
            const hasPriceRange =
              m.min_unit_cost != null &&
              m.max_unit_cost != null &&
              Number(m.min_unit_cost) !== Number(m.max_unit_cost);
            return (
              <Grid key={m.id} data-mid={m.id} size={{ xs: 6, sm: 4, lg: 3 }}>
                <Card
                  sx={{
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    ...(idx >= 12
                      ? {
                          contentVisibility: "auto",
                          containIntrinsicSize: m.primary_media_url ? "auto 210px" : "auto 118px",
                        }
                      : {}),
                  }}
                >
                  <CardActionArea
                    onMouseEnter={() => {
                      prefetchRoute("/materials/$id");
                      void qc.prefetchQuery({ queryKey: ["material", m.id], queryFn: () => get<AnyRec>(`/api/v1/materials/${m.id}`), staleTime: 60_000 });
                    }}
                    onTouchStart={() => {
                      prefetchRoute("/materials/$id");
                      void qc.prefetchQuery({ queryKey: ["material", m.id], queryFn: () => get<AnyRec>(`/api/v1/materials/${m.id}`), staleTime: 60_000 });
                    }}
                    onClick={() => void navigate({ to: "/materials/$id", params: { id: m.id } })}
                    sx={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "stretch" }}
                  >
                    {m.primary_media_url ? (
                      <Box sx={{ position: "relative" }}>
                        <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="16 / 10" priority={idx < 4} />
                        {(m.archived || hasReserved) && (
                          <Chip
                            size="small"
                            label={
                              m.archived
                                ? t("В архиве")
                                : `${t("Отложено")} ${num(m.reserved_qty)} ${rawUnit}`
                            }
                            sx={{
                              position: "absolute",
                              top: 6,
                              left: 6,
                              height: 22,
                              fontSize: "0.6875rem",
                              fontWeight: 600,
                              fontVariantNumeric: "tabular-nums",
                              bgcolor: m.archived
                                ? theme.palette.background.paper
                                : theme.md3.warningContainer,
                              color: m.archived
                                ? theme.md3.onSurface
                                : theme.md3.onWarningContainer,
                            }}
                          />
                        )}
                      </Box>
                    ) : null}
                    <CardContent
                      sx={{
                        p: { xs: 1.375, sm: 1.5 },
                        "&:last-child": { pb: { xs: 1.375, sm: 1.5 } },
                        flex: 1,
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
                      {!m.primary_media_url && (
                        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.5} sx={{ mb: 0.4 }}>
                          <Typography variant="caption" color="text.secondary" noWrap>
                            {MATERIAL_TYPES[m.material_type] || m.material_type}
                          </Typography>
                          {(m.archived || hasReserved) && (
                            <Chip
                              size="small"
                              label={m.archived ? t("В архиве") : `${t("Отложено")} ${num(m.reserved_qty)} ${rawUnit}`}
                              sx={{
                                height: 20,
                                fontSize: "0.6875rem",
                                fontWeight: 600,
                                fontVariantNumeric: "tabular-nums",
                                flexShrink: 0,
                                bgcolor: m.archived ? theme.palette.background.paper : theme.md3.warningContainer,
                                color: m.archived ? theme.md3.onSurface : theme.md3.onWarningContainer,
                              }}
                            />
                          )}
                        </Stack>
                      )}
                      <Typography
                        variant="subtitle2"
                        sx={{
                          fontWeight: 600,
                          lineHeight: 1.3,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {m.name}
                      </Typography>
                      <Box sx={{ mt: "auto", pt: 0.75 }}>
                        <Typography
                          variant="body2"
                          className="tabular-nums"
                          color={outOfStock ? "text.secondary" : "text.primary"}
                          sx={{ display: "block", fontWeight: outOfStock ? 400 : 500 }}
                        >
                          {outOfStock
                            ? t("Нет в наличии")
                            : hasReserved
                              ? `${num(m.free_qty)} ${t("из")} ${num(m.actual_qty)} ${unitLabel}`
                              : `${num(m.actual_qty)} ${unitLabel}`}
                        </Typography>
                        {!outOfStock && m.base_unit === "m" && Number(m.pieces_count) > 1 && Number(m.max_free_piece) > 0 && Number(m.max_free_piece) < Number(m.free_qty) - 0.01 && (
                          <Typography variant="caption" className="tabular-nums" color="text.secondary" sx={{ display: "block" }}>
                            {t("до {{len}} м куском", { len: num(m.max_free_piece) })}
                          </Typography>
                        )}
                        {hasPriceRange ? (
                          <Typography variant="caption" color="text.secondary" className="tabular-nums">
                            {num(m.min_unit_cost)}–{money(m.max_unit_cost)}/{rawUnit}
                          </Typography>
                        ) : m.unit_cost ? (
                          <Typography variant="caption" color="text.secondary" className="tabular-nums">
                            {money(m.unit_cost)}/{rawUnit}
                          </Typography>
                        ) : null}
                      </Box>
                    </CardContent>
                  </CardActionArea>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      ) : (
        <Paper sx={{ borderRadius: "16px", border: `1px solid ${theme.md3.outlineVariant}`, overflow: "hidden" }}>
          <List disablePadding>
            {shown.map((m, i) => {
              const unitLabel = UNITS[m.base_unit] || m.base_unit;
              return (
                <ListItemButton
                  key={m.id}
                  divider={i < items.length - 1}
                  onClick={() => void navigate({ to: "/materials/$id", params: { id: m.id } })}
                  sx={{
                    gap: 1.75,
                    py: 1.25,
                    ...(i >= 12 ? { contentVisibility: "auto", containIntrinsicSize: "auto 80px" } : {}),
                  }}
                >
                  <Box sx={{ width: 56, flexShrink: 0 }}>
                    <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="1 / 1" compact borderRadius="10px" />
                  </Box>
                  <ListItemText
                    primary={m.name}
                    secondary={
                      (Number(m.free_qty) === Number(m.actual_qty)
                        ? `${num(m.actual_qty)} ${unitLabel}`
                        : `${t("Свободно")} ${num(m.free_qty)} ${t("из")} ${num(m.actual_qty)} ${unitLabel}`) +
                      (m.base_unit === "m" && Number(m.pieces_count) > 1 && Number(m.max_free_piece) > 0 && Number(m.max_free_piece) < Number(m.free_qty) - 0.01
                        ? `, ${t("до {{len}} м куском", { len: num(m.max_free_piece) })}`
                        : "")
                    }
                    slotProps={{
                      primary: { sx: { fontWeight: 600 }, noWrap: true },
                      secondary: { noWrap: true },
                    }}
                  />
                  {m.unit_cost ? (
                    <Typography variant="body2" sx={{ fontWeight: 600, flexShrink: 0 }} className="tabular-nums">
                      {money(m.unit_cost)}
                    </Typography>
                  ) : null}
                </ListItemButton>
              );
            })}
          </List>
        </Paper>
      )}

      {query.hasNextPage && (
        <Box sx={{ display: "flex", justifyContent: "center", pt: 0.5 }}>
          <Button
            variant="outlined"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage
              ? t("Загрузка…")
              : t("Показать ещё ({{shown}} из {{total}})", { shown: items.length, total: totalCount })}
          </Button>
        </Box>
      )}

      {/* Фильтры: доступны и на мобильном, и на десктопе (включая подкатегорию и архив) */}
      {filterOpen && (
      <ResponsiveSheet
        open
        onClose={() => setFilterOpen(false)}
        title={t("Фильтры")}
        maxWidth="xs"
        footer={
          <Stack direction="row" spacing={1.5}>
            <Button variant="outlined" fullWidth onClick={resetFilters}>
              {t("Сбросить")}
            </Button>
            <Button variant="contained" fullWidth onClick={applyFilters}>
              {t("Показать")}
            </Button>
          </Stack>
        }
      >
        <Stack spacing={2.25} data-draft="off">
          <CategorySelectPair
            value={draftCat}
            onChange={setDraftCat}
            categories={categories.data || []}
            emptyLabel={t("Все")}
          />
          <FormControl fullWidth>
            <InputLabel id="filter-sort-label">{t("Сортировка")}</InputLabel>
            <Select
              labelId="filter-sort-label"
              label={t("Сортировка")}
              value={draftSort}
              onChange={(e) => setDraftSort(String(e.target.value))}
            >
              <MenuItem value="created_desc">{t("Сначала новые")}</MenuItem>
              <MenuItem value="name">{t("По названию")}</MenuItem>
              <MenuItem value="price">{t("По стоимости")}</MenuItem>
              <MenuItem value="qty">{t("По количеству")}</MenuItem>
              <MenuItem value="last_used">{t("По последнему использованию")}</MenuItem>
            </Select>
          </FormControl>
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t("Цельный отрез от, м")}
            </Typography>
            <Stack spacing={1}>
              <TextField
                size="small"
                placeholder={t("Например: 2,2")}
                value={draftMinPiece}
                onChange={(e) => setDraftMinPiece(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal", "aria-label": t("Цельный отрез от, м") } }}
                fullWidth
              />
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                {["1.5", "2", "3"].map((v) => {
                  const active = draftMinPiece.replace(",", ".") === v;
                  return (
                    <Chip
                      key={v}
                      size="small"
                      clickable
                      label={`≥ ${num(v)} ${t("м")}`}
                      color={active ? "primary" : "default"}
                      variant={active ? "filled" : "outlined"}
                      onClick={() => setDraftMinPiece(active ? "" : v)}
                      sx={{ fontVariantNumeric: "tabular-nums", ...(!active ? { bgcolor: theme.md3.surfaceContainerLow } : {}) }}
                    />
                  );
                })}
              </Stack>
            </Stack>
          </Box>
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t("Цена за единицу, {{currency}}", { currency: curSym })}
            </Typography>
            <Stack direction="row" spacing={1.5}>
              <TextField
                label={t("от")}
                value={draftFrom}
                onChange={(e) => setDraftFrom(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              <TextField
                label={t("до")}
                value={draftTo}
                onChange={(e) => setDraftTo(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
            </Stack>
          </Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip
              label={t("Только в наличии")}
              clickable
              color={draftStock ? "primary" : "default"}
              variant={draftStock ? "filled" : "outlined"}
              onClick={() => setDraftStock((v) => !v)}
              sx={!draftStock ? { bgcolor: theme.md3.surfaceContainerLow } : undefined}
            />
            <Chip
              label={t("Архив")}
              clickable
              color={draftArchived ? "primary" : "default"}
              variant={draftArchived ? "filled" : "outlined"}
              onClick={() => setDraftArchived((v) => !v)}
              sx={!draftArchived ? { bgcolor: theme.md3.surfaceContainerLow } : undefined}
            />
          </Stack>
        </Stack>
      </ResponsiveSheet>
      )}

      <AddMaterial openRef={openAdd} />
    </Stack>
  );
}
