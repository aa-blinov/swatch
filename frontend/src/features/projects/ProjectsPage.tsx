import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import CloseIcon from "@mui/icons-material/Close";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import SearchIcon from "@mui/icons-material/Search";
import Alert from "@mui/material/Alert";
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
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "../../lib/i18n";
import { celebrate, ListMotion } from "../../lib/motion";
import { lazyNow } from "../../lib/lazyNow";
import { useStaged } from "../../lib/useStaged";

import { prefetchRoute } from "../../app/router";
import { EmptyState } from "../../components/EmptyState";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { get, patch, post, type AnyRec } from "../../lib/api";
import { attachFiles } from "../../lib/attach";
import { parseDecimal } from "../../lib/decimal";
import { ALLOWED_PROJECT_TRANSITIONS, PROJECT_STATUSES, UNITS, dateRu, durationRu, money } from "../../lib/format";
import { DEFAULT_PROJECT_TYPES, guessProjectType } from "../../lib/projectTypes";
import type { OrderFilter } from "./OrdersSection";
import { useDraft } from "../../lib/useDraft";
import { toast, toastError, useIsStaff, useMe, usePersistentState } from "../../lib/hooks";
import { useUndoDelete } from "../../lib/useUndoDelete";
import { mutateOfflineSafe } from "../../lib/offline";
import { apiUrl } from "../../platform";
import { statusColors } from "../../lib/statusColors";

const OrdersSection = lazyNow(() => import("./OrdersSection").then((m) => m.OrdersSection));
// Сразу вместе со страницей: вкладка «Заказы» должна открываться без паузы
void OrdersSection.preload().catch(() => {});

export function ProjectsPage() {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const isSmUp = useMediaQuery(theme.breakpoints.up("sm"));
  const search = useSearch({ strict: false }) as {
    add?: string;
    tab?: string;
    materialId?: string;
    orderId?: string;
    filter?: string;
    projectId?: string;
    price?: string;
  };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useMe();

  const [tab, setTab] = usePersistentState<"projects" | "orders">(
    "swatch.projects.tab",
    search.tab === "orders" ? "orders" : "projects",
  );
  const staff = useIsStaff();
  const activeTab: "projects" | "orders" =
    staff || search.tab === "orders" || search.add === "order" || search.orderId || search.filter
      ? "orders"
      : search.tab === "projects" || search.add === "project"
        ? "projects"
        : tab;
  const [status, setStatus] = usePersistentState("swatch.projects.status", "");
  const [archived, setArchived] = usePersistentState("swatch.projects.archived", false);
  const [q, setQ] = usePersistentState("swatch.projects.q", "");

  const [openOrderAdd, setOpenOrderAdd] = useState(false);
  const [preselectPrice, setPreselectPrice] = useState("");
  const [preselectProjectId, setPreselectProjectId] = useState<string | undefined>(undefined);
  const [focusOrderId, setFocusOrderId] = useState<string | undefined>(undefined);
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("");
  const [addOpen, setAddOpen] = useState(false);
  const [preselectMaterialId, setPreselectMaterialId] = useState<string | null>(null);
  const [preselectQty, setPreselectQty] = useState("");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [type, setType] = useState("");
  const [size, setSize] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [cardMenu, setCardMenu] = useState<{ anchor: HTMLElement; project: AnyRec } | null>(null);
  const [filterStatusOpen, setFilterStatusOpen] = useState(false);
  const [statusProject, setStatusProject] = useState<AnyRec | null>(null);

  const preselectMaterialQuery = useQuery({
    queryKey: ["material", preselectMaterialId],
    queryFn: () => get<AnyRec>(`/api/v1/materials/${preselectMaterialId}`),
    enabled: !!preselectMaterialId && addOpen,
  });
  const preselectMaterial = preselectMaterialId ? preselectMaterialQuery.data : null;

  useEffect(() => {
    if (search.tab === "orders" || search.add === "order" || search.orderId || search.filter) {
      setTab("orders");
    } else {
      setTab("projects");
    }
    if (["today", "week", "overdue", "debt", "unplanned", "unlinked"].includes(search.filter || "")) {
      setOrderFilter(search.filter as OrderFilter);
    }
    if (search.orderId) {
      setFocusOrderId(search.orderId);
      setOrderFilter("");
      // resetScroll: иначе роутер вернёт наверх и оборвёт прокрутку к заказу
      void navigate({ to: "/projects", search: { tab: "orders" } as never, replace: true, resetScroll: false });
    } else if (search.add === "order") {
      setPreselectProjectId(search.projectId || undefined);
      setPreselectPrice(String(search.price ?? ""));
      setOpenOrderAdd(true);
      void navigate({ to: "/projects", search: { tab: "orders" } as never, replace: true });
    } else if (search.add === "project") {
      setPreselectMaterialId(search.materialId || null);
      setPreselectQty("");
      setAddOpen(true);
      void navigate({ to: "/projects", search: { tab: "projects" } as never, replace: true });
    }
  }, [search.tab, search.add, search.materialId, search.orderId, search.filter, search.projectId, search.price, navigate, setTab]);

  const listParams = new URLSearchParams({ page_size: "100" });
  if (archived) listParams.set("archived", "true");
  else if (status) listParams.set("status", status);
  if (q.trim()) listParams.set("q", q.trim());

  const query = useQuery({
    queryKey: ["projects", status, q, archived],
    queryFn: () => get<AnyRec>(`/api/v1/projects?${listParams}`),
    enabled: activeTab === "projects",
  });
  const { isPending: isArchivePending, scheduleDelete } = useUndoDelete();
  const items: AnyRec[] = (query.data?.items || []).filter((p: AnyRec) => !isArchivePending(`arch:${p.id}`));
  const shown = useStaged(items);

  const types: string[] = me.data?.settings?.project_types?.length
    ? me.data.settings.project_types
    : DEFAULT_PROJECT_TYPES;

  const draft = useDraft(
    addOpen ? "project" : null,
    { name, type, size, file },
    !name.trim() && !size.trim() && !file,
    (d) => {
      setName(d.name ?? "");
      if (d.type) setType(d.type);
      setSize(d.size ?? "");
      setFile(d.file ?? null);
    },
  );

  const closeAddSheet = () => {
    draft.discard();
    setAddOpen(false);
    setName("");
    setSize("");
    setFile(null);
    setPreselectMaterialId(null);
    setPreselectQty("");
    setNameError("");
  };

  const create = useMutation({
    mutationFn: async () => {
      const p = await post<AnyRec>("/api/v1/projects", {
        name: name.trim(),
        project_type: type || guessProjectType(types, name),
        size: size.trim(),
      });
      // Изделие уже создано: дальше ошибки не должны оставлять форму открытой, иначе повтор создаст второе
      let complete = true;
      if (preselectMaterial) {
        const pq = parseDecimal(preselectQty);
        await post(`/api/v1/projects/${p.id}/materials`, {
          material_id: preselectMaterial.id,
          planned_qty: pq !== null && pq > 0 ? String(pq) : "0",
          unit: preselectMaterial.base_unit,
          planned_unit_cost: preselectMaterial.unit_cost || null,
        }).catch(() => {
          complete = false;
          toast(t("Изделие создано, но материал не добавился. Добавьте его в изделии"), "error");
        });
      }
      if (file) {
        const attached = await attachFiles([{ file, ownerType: "project", ownerId: p.id }], () => {
          qc.invalidateQueries({ queryKey: ["projects"] });
          qc.invalidateQueries({ queryKey: ["project", p.id] });
        });
        complete = complete && attached;
      }
      return { p, complete };
    },
    onSuccess: ({ p, complete }) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["shopping"] });
      closeAddSheet();
      if (complete) toast(t("Изделие создано"));
      void navigate({ to: "/projects/$id", params: { id: p.id } });
    },
  });

  return (
    <Stack spacing={2}>
      <ListMotion ids={items.map((x: AnyRec) => String(x.id))} />
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1.5}>
        <Typography variant="h1">{activeTab === "orders" ? t("orders.title") : t("Изделия")}</Typography>

        <Button
          variant="contained"
          size={isDesktop ? "medium" : "small"}
          startIcon={<AddIcon fontSize="small" />}
          onClick={() => {
            if (activeTab === "orders") setOpenOrderAdd(true);
            else setAddOpen(true);
          }}
          sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          {activeTab === "orders"
            ? isDesktop
              ? t("orders.newOrder")
              : t("Заказ")
            : isDesktop
              ? t("Новое изделие")
              : t("Изделие")}
        </Button>
      </Stack>

      {activeTab === "orders" ? (
        <OrdersSection
          autoOpenAdd={openOrderAdd}
          preselectProjectId={preselectProjectId}
          preselectPrice={preselectPrice}
          onAutoOpenHandled={() => {
            setOpenOrderAdd(false);
            setPreselectProjectId(undefined);
            setPreselectPrice("");
          }}
          focusOrderId={focusOrderId}
          onFocusOrderHandled={() => setFocusOrderId(undefined)}
          initialFilter={orderFilter}
        />
      ) : (
        <>
          <TextField
            placeholder={t("Поиск изделий…")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            size="small"
            fullWidth
            slotProps={{
              htmlInput: { "aria-label": t("Поиск изделий") },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" color="action" />
                  </InputAdornment>
                ),
                endAdornment: q ? (
                  <InputAdornment position="end">
                    <IconButton size="small" aria-label={t("Очистить поиск")} onClick={() => setQ("")}>
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </InputAdornment>
                ) : null,
              },
            }}
          />

          <Box
            sx={{
              display: "flex",
              width: "100%",
              gap: 0.75,
              flexWrap: { xs: "nowrap", sm: "wrap" },
              pb: 0.25,
              "& .MuiChip-root": {
                height: 36,
                flex: { xs: "1 0 auto", sm: "0 0 auto" },
              },
              "& .MuiChip-label": {
                px: { xs: 1, sm: 1.5 },
              },
            }}
          >
            <Chip
              label={t("Все")}
              clickable
              color={!status && !archived ? "primary" : "default"}
              variant={!status && !archived ? "filled" : "outlined"}
              onClick={() => {
                setStatus("");
                setArchived(false);
              }}
              sx={{ flexShrink: { sm: 0 } }}
            />
            {isSmUp ? (
              <>
                {Object.entries(PROJECT_STATUSES)
                  .filter(([k]) => k !== "archived")
                  .map(([k, v]) => (
                    <Chip
                      key={k}
                      label={v}
                      clickable
                      color={!archived && status === k ? "primary" : "default"}
                      variant={!archived && status === k ? "filled" : "outlined"}
                      onClick={() => {
                        setArchived(false);
                        setStatus(status === k ? "" : k);
                      }}
                      sx={{ flexShrink: 0 }}
                    />
                  ))}
                <Chip
                  icon={<ArchiveOutlinedIcon />}
                  label={t("Архив")}
                  clickable
                  color={archived ? "primary" : "default"}
                  variant={archived ? "filled" : "outlined"}
                  onClick={() => setArchived((v) => !v)}
                  sx={{ flexShrink: 0 }}
                />
              </>
            ) : (
              <>
                <Chip
                  label={PROJECT_STATUSES.in_progress}
                  clickable
                  color={!archived && status === "in_progress" ? "primary" : "default"}
                  variant={!archived && status === "in_progress" ? "filled" : "outlined"}
                  onClick={() => {
                    setArchived(false);
                    setStatus(status === "in_progress" ? "" : "in_progress");
                  }}
                />
                <Chip
                  label={PROJECT_STATUSES.completed}
                  clickable
                  color={!archived && status === "completed" ? "primary" : "default"}
                  variant={!archived && status === "completed" ? "filled" : "outlined"}
                  onClick={() => {
                    setArchived(false);
                    setStatus(status === "completed" ? "" : "completed");
                  }}
                />
                <Chip
                  label={
                    archived
                      ? t("Архив")
                      : status && status !== "in_progress" && status !== "completed"
                        ? PROJECT_STATUSES[status] || status
                        : t("Статус")
                  }
                  clickable
                  color={
                    archived || (status && status !== "in_progress" && status !== "completed")
                      ? "primary"
                      : "default"
                  }
                  variant={
                    archived || (status && status !== "in_progress" && status !== "completed")
                      ? "filled"
                      : "outlined"
                  }
                  onClick={() => setFilterStatusOpen(true)}
                  onDelete={() => setFilterStatusOpen(true)}
                  deleteIcon={<ExpandMoreIcon fontSize="small" />}
                  sx={{
                    flex: "1 1 auto !important",
                    minWidth: 0,
                    "& .MuiChip-label": { overflow: "hidden", textOverflow: "ellipsis", pr: 0.75 },
                    "& .MuiChip-deleteIcon": { ml: -0.5, mr: 0.5, flexShrink: 0 },
                  }}
                />
              </>
            )}
          </Box>

          {query.isPending ? (
            <Grid container spacing={1.5}>
              {[0, 1, 2, 3].map((i) => (
                <Grid key={i} size={{ xs: 12, md: 6 }}>
                  <Skeleton variant="rounded" height={100} sx={{ borderRadius: "16px" }} />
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
              {t("Не удалось загрузить изделия")}
            </Alert>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<ContentCutOutlinedIcon />}
              title={status || q || archived ? t("Ничего не найдено") : t("У каждого изделия есть история")}
              text={
                status || q || archived
                  ? t("Измените поиск или фильтры.")
                  : t("Здесь вещи, которые вы шьёте или планируете: список тканей, таймер и расчёт себестоимости.")
              }
              action={
                status || q || archived ? (
                  <Button
                    variant="outlined"
                    onClick={() => {
                      setStatus("");
                      setQ("");
                      setArchived(false);
                    }}
                  >
                    {t("Сбросить")}
                  </Button>
                ) : (
                  <Button variant="contained" startIcon={<ContentCutOutlinedIcon />} onClick={() => setAddOpen(true)}>
                    {t("Создать изделие")}
                  </Button>
                )
              }
            />
          ) : (
            <Grid container spacing={1.5}>
              {shown.map((p, idx) => {
                const statusChip = (
                  <Chip
                    size="small"
                    clickable
                    label={p.archived ? t("В архиве") : PROJECT_STATUSES[p.status] || p.status}
                    onClick={(e) => {
                      e.stopPropagation();
                      setStatusProject(p);
                    }}
                    sx={{
                      height: 20,
                      fontSize: "0.6875rem",
                      flexShrink: 0,
                      ...statusColors(theme, p.status),
                    }}
                  />
                );
                const metaText = [
                  t(p.project_type || ""),
                  p.size ? t("размер {{size}}", { size: p.size }).replace(" ", "\u00A0") : "",
                  p.total_work_seconds ? durationRu(p.total_work_seconds) : "",
                ]
                  .filter(Boolean)
                  .join(", ");
                const orderDeadlineShort = p.order_deadline
                  ? dateRu(p.order_deadline).replace(/\s*\d{4}\s*г\.?$/, "")
                  : "";
                return (
                  <Grid key={p.id} data-mid={p.id} size={{ xs: 12, md: 6 }}>
                    <Card sx={{ height: "100%", display: "flex", flexDirection: "row", alignItems: "stretch" }}>
                      <Box
                        className="opens-card"
                        role="link"
                        tabIndex={0}
                        aria-label={p.name}
                        onMouseEnter={() => {
                          prefetchRoute("/projects/$id");
                          void qc.prefetchQuery({
                            queryKey: ["project", p.id],
                            queryFn: () => get<AnyRec>(`/api/v1/projects/${p.id}`),
                            staleTime: 60_000,
                          });
                        }}
                        onTouchStart={() => {
                          prefetchRoute("/projects/$id");
                          void qc.prefetchQuery({
                            queryKey: ["project", p.id],
                            queryFn: () => get<AnyRec>(`/api/v1/projects/${p.id}`),
                            staleTime: 60_000,
                          });
                        }}
                        onClick={() => void navigate({ to: "/projects/$id", params: { id: p.id } })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            void navigate({ to: "/projects/$id", params: { id: p.id } });
                          }
                        }}
                        sx={{ flexShrink: 0, cursor: "pointer", display: "flex", bgcolor: theme.md3.surfaceContainerLow }}
                      >
                        {p.primary_media_url ? (
                          <Box
                            component="img"
                            src={apiUrl(p.primary_media_url)}
                            alt={p.name}
                            loading={idx < 4 ? "eager" : "lazy"}
                            decoding="async"
                            sx={{
                              width: 88,
                              contain: "size", // высота не зависит от того, загрузилось ли фото
                              minHeight: 100,
                              objectFit: "cover",
                              display: "block",
                            }}
                          />
                        ) : (
                          <Box
                            sx={{
                              width: 88,
                              minHeight: 100,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              bgcolor: theme.md3.surfaceContainerLow,
                              color: theme.md3.onSurfaceVariant,
                            }}
                          >
                            <ContentCutOutlinedIcon fontSize="small" />
                          </Box>
                        )}
                      </Box>
                      <Box
                        sx={{
                          p: 1.25,
                          pr: 0.5,
                          flex: 1,
                          minWidth: 0,
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "center",
                          gap: 0.25,
                        }}
                      >
                        <Stack direction="row" alignItems="flex-start" spacing={0.5} sx={{ minWidth: 0 }}>
                          <Typography
                            className="opens-card"
                            variant="subtitle1"
                            onClick={() => void navigate({ to: "/projects/$id", params: { id: p.id } })}
                            sx={{
                              fontWeight: 600,
                              flex: 1,
                              minWidth: 0,
                              cursor: "pointer",
                              lineHeight: 1.25,
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                            }}
                          >
                            {p.name}
                          </Typography>
                          <IconButton
                            size="small"
                            aria-label={t("Действия")}
                            onClick={(e) => {
                              setCardMenu({ anchor: e.currentTarget, project: p });
                            }}
                            sx={{ mt: -0.5, mr: -0.5, flexShrink: 0 }}
                          >
                            <MoreVertIcon fontSize="small" />
                          </IconButton>
                        </Stack>
                        {metaText && (
                          <Typography variant="caption" className="tabular-nums" color="text.secondary" noWrap sx={{ display: "block", mt: 0.25, pr: 1 }}>
                            {metaText}
                          </Typography>
                        )}
                        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.75, minWidth: 0, pr: 1 }}>
                          {statusChip}
                          {p.order_client_name && (
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                              {p.order_client_name}
                              {orderDeadlineShort ? `, ${orderDeadlineShort}` : ""}
                            </Typography>
                          )}
                        </Stack>
                      </Box>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          )}
        </>
      )}

      {/* Компактное меню карточки изделия вместо тяжёлых кнопок «Повторить» на каждой карточке */}
      <Menu
        anchorEl={cardMenu?.anchor || null}
        open={Boolean(cardMenu)}
        onClose={() => setCardMenu(null)}
      >
        <MenuItem
          onClick={async () => {
            const proj = cardMenu?.project;
            setCardMenu(null);
            if (!proj) return;
            const copy = await post<AnyRec>(`/api/v1/projects/${proj.id}/duplicate`, {});
            qc.invalidateQueries({ queryKey: ["projects"] });
            void navigate({ to: "/projects/$id", params: { id: copy.id } });
          }}
        >
          <ListItemIcon>
            <ContentCopyOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("Повторить")}</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={async () => {
            const proj = cardMenu?.project;
            setCardMenu(null);
            if (!proj) return;
            if (!proj.archived) {
              scheduleDelete({
                key: `arch:${proj.id}`,
                message: t("Изделие в архиве"),
                onError: t("common.error"),
                commit: async () => {
                  await patch(`/api/v1/projects/${proj.id}`, { status: "archived" });
                  await qc.invalidateQueries({ queryKey: ["projects"] });
                },
              });
              return;
            }
            await patch(`/api/v1/projects/${proj.id}`, { status: "idea" });
            qc.invalidateQueries({ queryKey: ["projects"] });
            toast(t("Изделие восстановлено из архива"));
          }}
        >
          <ListItemIcon>
                {(cardMenu ? cardMenu.project.archived : archived) ? <RestoreFromTrashOutlinedIcon fontSize="small" /> : <ArchiveOutlinedIcon fontSize="small" />}
          </ListItemIcon>
          <ListItemText>
            {/* Пока меню закрывается, cardMenu уже пуст: подпись берём по фильтру */}
            {(cardMenu ? cardMenu.project.archived : archived) ? t("Восстановить из архива") : t("Архивировать")}
          </ListItemText>
        </MenuItem>
      </Menu>

      {/* Создание изделия */}
      <ResponsiveSheet
        open={addOpen}
        onClose={closeAddSheet}
        restored={draft.restored}
        title={t("Новое изделие")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={create.isPending || !name.trim()}
            onClick={() => {
              if (!name.trim()) {
                setNameError(t("Укажите название"));
                return;
              }
              setNameError("");
              create.mutate();
            }}
          >
            {create.isPending ? t("Сохранение…") : t("Создать")}
          </Button>
        }
      >
        <Stack spacing={2}>
          <Button
            component="label"
            variant="outlined"
            startIcon={<PhotoCameraOutlinedIcon />}
            sx={{ borderStyle: "dashed", justifyContent: "center" }}
          >
            {file ? file.name : t("Фото или референс")}
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </Button>
          <TextField
            label={t("Название")}
            placeholder={t("Например, льняное платье")}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameError("");
            }}
            error={!!nameError}
            helperText={nameError}
            fullWidth
          />
          <Stack direction="row" spacing={1.5}>
            <FormControl fullWidth>
              <InputLabel id="new-proj-type-label">{t("Тип изделия")}</InputLabel>
              <Select
                labelId="new-proj-type-label"
                label={t("Тип изделия")}
                value={type || guessProjectType(types, name)}
                onChange={(e) => setType(String(e.target.value))}
              >
                {types.map((pt) => (
                  <MenuItem key={pt} value={pt}>
                    {t(pt)}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label={t("Размер")}
              placeholder="44–46"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              sx={{ width: 140 }}
            />
          </Stack>
          {preselectMaterial && (
            <Box
              sx={{
                p: 1.5,
                borderRadius: "12px",
                bgcolor: theme.md3.surfaceContainerLow,
              }}
            >
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                  {t("Ткань")}: {preselectMaterial.name}
                </Typography>
                <IconButton
                  size="small"
                  aria-label={t("Убрать материал")}
                  onClick={() => {
                    setPreselectMaterialId(null);
                    setPreselectQty("");
                  }}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>
              <TextField
                size="small"
                label={t("Плановое количество, {{unit}}", {
                  unit: UNITS[preselectMaterial.base_unit] || preselectMaterial.base_unit,
                })}
                placeholder="2,2"
                value={preselectQty}
                onChange={(e) => setPreselectQty(e.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
            </Box>
          )}
          <Typography variant="caption" color="text.secondary">
            {t("Почасовая ставка скопирована из настроек")}
            {me.data?.settings?.hourly_rate ? `: ${money(me.data.settings.hourly_rate)}${t("/ч")}` : ""}
          </Typography>
        </Stack>
      </ResponsiveSheet>
      {/* Мобильный выбор фильтра статуса изделий */}
      {filterStatusOpen && (
        <ResponsiveSheet
          open
          onClose={() => setFilterStatusOpen(false)}
          title={t("Статус")}
          maxWidth="xs"
        >
          <Stack spacing={0.5}>
            {[
              { key: "", label: t("Все статусы"), isArch: false },
              ...Object.entries(PROJECT_STATUSES)
                .filter(([k]) => k !== "archived")
                .map(([k, v]) => ({ key: k, label: v, isArch: false })),
              { key: "archived", label: t("Архив"), isArch: true },
            ].map((opt) => {
              const selected = opt.isArch ? archived : !archived && status === opt.key;
              return (
                <Button
                  key={opt.key || "all"}
                  fullWidth
                  variant={selected ? "contained" : "text"}
                  color={selected ? "primary" : "inherit"}
                  onClick={() => {
                    if (opt.isArch) {
                      setArchived(true);
                      setStatus("");
                    } else {
                      setArchived(false);
                      setStatus(opt.key);
                    }
                    setFilterStatusOpen(false);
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

      {/* Быстрая смена статуса карточки изделия в 1 тап (строго разрешённые переходы) */}
      {statusProject && (
        <ResponsiveSheet
          open
          onClose={() => setStatusProject(null)}
          title={statusProject.name}
          maxWidth="xs"
        >
          <Stack spacing={0.5}>
            {(ALLOWED_PROJECT_TRANSITIONS[statusProject.status] || []).map((nextStatus) => (
              <Button
                key={nextStatus}
                fullWidth
                variant="text"
                color={nextStatus === "cancelled" ? "error" : nextStatus === "completed" ? "primary" : "inherit"}
                onClick={async () => {
                  const target = statusProject;
                  setStatusProject(null);
                  if (nextStatus === "completed") {
                    // Завершение списывает материалы и время, поэтому идёт через своё окно
                    void navigate({ to: "/projects/$id", params: { id: target.id }, search: { complete: "1" } as never });
                    return;
                  }
                  try {
                    const res = await mutateOfflineSafe(
                      "PATCH",
                      `/api/v1/projects/${target.id}`,
                      { status: nextStatus },
                      t("Статус изделия"),
                    );
                    qc.invalidateQueries({ queryKey: ["projects"] });
                    qc.invalidateQueries({ queryKey: ["project", target.id] });
                    toast(
                      res.queued
                        ? t("queue.savedOffline")
                        : `${t("Статус обновлён")}: ${PROJECT_STATUSES[nextStatus] || nextStatus}`,
                      res.queued ? "info" : "success",
                    );
                  } catch (e) {
                    toastError(e, t("common.error"));
                  }
                }}
                sx={{ justifyContent: "flex-start", minHeight: 48, borderRadius: "12px" }}
              >
                {PROJECT_STATUSES[nextStatus] || nextStatus}
              </Button>
            ))}
          </Stack>
        </ResponsiveSheet>
      )}
    </Stack>
  );
}
