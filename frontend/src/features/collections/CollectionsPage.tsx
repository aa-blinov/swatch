import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ChecklistIcon from "@mui/icons-material/Checklist";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import LinkIcon from "@mui/icons-material/Link";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import NotesIcon from "@mui/icons-material/Notes";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import SyncIcon from "@mui/icons-material/Sync";
import TextureOutlinedIcon from "@mui/icons-material/TextureOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import FormControl from "@mui/material/FormControl";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import InputLabel from "@mui/material/InputLabel";
import LinearProgress from "@mui/material/LinearProgress";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { fromList } from "../../lib/fromList";
import { useTranslation } from "../../lib/i18n";
import { ListMotion } from "../../lib/motion";
import { useStaged } from "../../lib/useStaged";

import { prefetchRoute } from "../../app/router";
import { LoadFailed } from "../../components/LoadFailed";
import { EmptyState } from "../../components/EmptyState";
import { Lightbox } from "../../components/Lightbox";
import { MobileBottomBar } from "../../components/MobileBottomBar";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { del, get, patch, post, uploadMedia, type AnyRec } from "../../lib/api";
import { pluralItems } from "../../lib/format";
import { toast, useCategories, usePersistentState } from "../../lib/hooks";
import { useDraft } from "../../lib/useDraft";
import { preloadImage } from "../../lib/imagePreload";
import { useUndoDelete } from "../../lib/useUndoDelete";
import { apiUrl, openExternal } from "../../platform";
import { PickMark, SelectionBar, useItemSelection } from "./itemSelection";
import { MoveIdeaItemSheet, type MoveItem } from "./MoveIdeaItemSheet";
import { PinterestBoardsSheet } from "./PinterestBoardsSheet";
import { syncPinterestLinkLoop } from "./PinterestIntegrationPanel";
import { usePinterestAutoSync } from "./usePinterestAutoSync";

const KIND_LABELS: Record<string, string> = {
  material: "Материал",
  pattern: "Выкройка",
  media: "Фото",
  link: "Ссылка",
  note: "Заметка",
  project: "Изделие",
};

interface FeedItem {
  id: string;
  collection_id: string;
  collection_name: string;
  board_url: string | null;
  media_id: string;
  thumb_url: string;
  full_url: string;
  width: number | null;
  height: number | null;
  title: string;
  url: string;
  sort_order: number;
}

interface FeedPage {
  items: FeedItem[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

function clampedAspectRatio(w?: number | null, h?: number | null): { css: string; ratio: number } {
  if (!w || !h || w <= 0 || h <= 0) {
    return { css: "4 / 5", ratio: 0.8 };
  }
  const clamped = Math.min(1.65, Math.max(0.55, w / h));
  return { css: `${clamped.toFixed(3)} / 1`, ratio: clamped };
}

function distributeMasonry<T>(
  items: T[],
  colCount: number,
  getRatio: (item: T) => number,
): { item: T; index: number }[][] {
  const count = Math.max(1, colCount);
  const cols: { item: T; index: number }[][] = Array.from({ length: count }, () => []);
  const heights = new Array<number>(count).fill(0);
  items.forEach((item, index) => {
    let best = 0;
    for (let i = 1; i < count; i++) {
      if (heights[i] < heights[best]) best = i;
    }
    cols[best].push({ item, index });
    heights[best] += 1 / Math.max(0.4, getRatio(item)) + 0.15;
  });
  return cols;
}

function resolvePinterestItemLink(
  itemUrl?: string | null,
  boardUrl?: string | null,
): { url: string; label: string; isBoardFallback: boolean } | null {
  const cleanItem = (itemUrl || "").trim();
  if (cleanItem && /pinterest\./i.test(cleanItem) && !/\/pin\/e1_/i.test(cleanItem)) {
    return { url: cleanItem, label: "Открыть в Pinterest", isBoardFallback: false };
  }
  const cleanBoard = (boardUrl || "").trim();
  if (cleanBoard && /pinterest\./i.test(cleanBoard) && (cleanItem === "" || /\/pin\/e1_/i.test(cleanItem))) {
    return { url: cleanBoard, label: "Открыть доску в Pinterest", isBoardFallback: true };
  }
  return null;
}

export function CollectionsPage() {
  const { t } = useTranslation();
  const theme = useTheme();
  const isLg = useMediaQuery(theme.breakpoints.up("lg"));
  const isMd = useMediaQuery(theme.breakpoints.up("md"));
  const isSm = useMediaQuery(theme.breakpoints.up("sm"));
  const isDesktop = isMd;
  const masonryCols = isLg ? 5 : isMd ? 4 : isSm ? 3 : 2;
  const search = useSearch({ strict: false }) as { add?: string };
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pinterestOpen, setPinterestOpen] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [nameError, setNameError] = useState("");
  const [q, setQ] = usePersistentState("swatch.collections.q", "");
  const [sort, setSort] = usePersistentState<"created_desc" | "name">("swatch.collections.sort", "created_desc");
  const [viewMode, setViewMode] = usePersistentState<"feed" | "boards">("swatch.collections.view", "feed");
  const [feedBoardId, setFeedBoardId] = useState<string>("");
  const [moveTarget, setMoveTarget] = useState<MoveItem[] | null>(null);
  const selection = useItemSelection();
  const [feedLightboxIdx, setFeedLightboxIdx] = useState<number | null>(null);
  const [creatingFeedItemId, setCreatingFeedItemId] = useState<string | null>(null);
  const creatingFeedItemRef = useRef(false);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (search.add === "collection") {
      setOpen(true);
      void navigate({ to: "/collections", search: {} as never, replace: true });
    }
  }, [search.add, navigate]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pinState = params.get("pinterest");
    if (!pinState) return;
    if (pinState === "connected") {
      toast(t("Аккаунт Pinterest подключён — выберите доску"));
      setPinterestOpen(true);
      void qc.invalidateQueries({ queryKey: ["pinterest-status"] });
      void qc.invalidateQueries({ queryKey: ["pinterest-boards"] });
    } else if (pinState === "cancelled") {
      toast(t("Подключение Pinterest отменено"));
    } else {
      toast(t("Не удалось подключить Pinterest"), "error");
    }
    params.delete("pinterest");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, [qc, t]);

  const { linkedBoardsCount, syncingBoardsCount, firstImport } = usePinterestAutoSync();

  const query = useQuery({
    queryKey: ["collections"],
    queryFn: () => get<AnyRec[]>("/api/v1/collections"),
  });

  const trimmedQ = q.trim();
  const feedQuery = useInfiniteQuery({
    queryKey: ["collections-feed", feedBoardId, trimmedQ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({
        page: String(pageParam),
        page_size: "60",
      });
      if (feedBoardId) params.set("collection_id", feedBoardId);
      if (trimmedQ) params.set("q", trimmedQ);
      return get<FeedPage>(`/api/v1/collections/feed?${params.toString()}`);
    },
    getNextPageParam: (lastPage) => (lastPage.has_more ? lastPage.page + 1 : undefined),
  });

  const feedItems = useMemo(
    () => (feedQuery.data?.pages || []).flatMap((p) => p.items || []),
    [feedQuery.data],
  );
  const feedLightboxImages = useMemo(
    () =>
      feedItems.map((it) => ({
        src: it.full_url,
        thumbSrc: it.thumb_url,
        width: it.width,
        height: it.height,
        alt: it.title || it.collection_name || t("Фото"),
      })),
    [feedItems, t],
  );
  const feedTotal = feedQuery.data?.pages?.[0]?.total ?? 0;
  const shownFeed = useStaged(feedItems);
  const feedColumns = useMemo(
    () => distributeMasonry(shownFeed, masonryCols, (it) => clampedAspectRatio(it.width, it.height).ratio),
    [shownFeed, masonryCols],
  );

  useEffect(() => {
    const node = loadMoreRef.current;
    if (shownFeed.length < feedItems.length) return;
    if (!node || viewMode !== "feed" || !feedQuery.hasNextPage || feedQuery.isFetchingNextPage) return;
    if (typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void feedQuery.fetchNextPage();
        }
      },
      { rootMargin: "900px" },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [
    viewMode,
    shownFeed.length,
    feedItems.length,
    feedQuery.hasNextPage,
    feedQuery.isFetchingNextPage,
    feedQuery.fetchNextPage,
  ]);

  useEffect(() => {
    if (
      feedLightboxIdx !== null &&
      feedLightboxIdx >= feedItems.length - 10 &&
      feedQuery.hasNextPage &&
      !feedQuery.isFetchingNextPage
    ) {
      void feedQuery.fetchNextPage();
    }
  }, [feedLightboxIdx, feedItems.length, feedQuery.hasNextPage, feedQuery.isFetchingNextPage, feedQuery.fetchNextPage]);

  const syncAllBoards = async () => {
    try {
      await post<{ queued?: number }>("/api/v1/pinterest/sync-all", {
        force: true,
        background: true,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
        qc.invalidateQueries({ queryKey: ["collections"] }),
        qc.invalidateQueries({ queryKey: ["collections-feed"] }),
      ]);
      toast(t("Синхронизация досок запущена в фоне"));
    } catch {
      toast(t("Не удалось запустить синхронизацию"), "error");
    }
  };

  const createProjectFromFeedItem = async (item: FeedItem) => {
    if (creatingFeedItemRef.current) return;
    creatingFeedItemRef.current = true;
    setCreatingFeedItemId(item.id);
    try {
      const p = await post<AnyRec>(`/api/v1/collections/${item.collection_id}/items/${item.id}/to-project`, {});
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast(t("Изделие создано из идеи"));
      setFeedLightboxIdx(null);
      void navigate({ to: "/projects/$id", params: { id: p.id } });
    } catch {
      toast(t("Не удалось создать изделие"), "error");
    } finally {
      creatingFeedItemRef.current = false;
      setCreatingFeedItemId(null);
    }
  };

  // Фильтр доски может скрыть отмеченное: переносим только то, что видно
  const pickedItems: MoveItem[] = feedItems
    .filter((it) => selection.picked?.includes(it.id))
    .map((it) => ({ id: it.id, collectionId: it.collection_id }));

  const visible = useMemo(() => {
    const list = [...(query.data || [])];
    const needle = q.trim().toLocaleLowerCase();
    const filtered = needle
      ? list.filter((c) => String(c.name || "").toLocaleLowerCase().includes(needle))
      : list;
    return sort === "name"
      ? filtered.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
      : filtered;
  }, [query.data, q, sort]);

  const draft = useDraft(open ? "idea" : null, { name, desc }, !name.trim() && !desc.trim(), (d) => {
    setName(d.name ?? "");
    setDesc(d.desc ?? "");
  });
  const showSearch = isDesktop || searchOpen || !!q;

  const closeAdd = () => {
    draft.discard();
    setOpen(false);
    setName("");
    setDesc("");
    setNameError("");
  };

  const create = useMutation({
    mutationFn: () => post<AnyRec>("/api/v1/collections", { name: name.trim(), description: desc.trim() }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["collections"] });
      closeAdd();
      toast(t("Идея сохранена"));
      if (created?.id) void navigate({ to: "/collections/$id", params: { id: created.id } });
    },
  });

  return (
    <Stack spacing={2}>
      <ListMotion ids={[...visible, ...feedItems].map((x: AnyRec) => String(x.id))} />
      <Stack spacing={0.5}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1.25}>
          <Typography variant="h1" sx={{ minWidth: 0 }}>
            {t("Идеи")}
          </Typography>
          <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="flex-end" sx={{ flexShrink: 0 }}>
            {linkedBoardsCount > 0 && (
              <IconButton
                aria-label={t("Синхронизировать все доски Pinterest")}
                title={t("Синхронизировать все доски Pinterest")}
                disabled={syncingBoardsCount > 0}
                onClick={() => void syncAllBoards()}
                sx={{ bgcolor: theme.md3.surfaceContainerLow }}
              >
                {syncingBoardsCount > 0 ? <CircularProgress size={18} /> : <SyncIcon fontSize="small" />}
              </IconButton>
            )}
            {isDesktop && (<Button
              variant="outlined"
              size="medium"
              startIcon={<AddIcon fontSize="small" />}
              onClick={() => setPinterestOpen(true)}
              sx={{ whiteSpace: "nowrap", px: { xs: 1.25, md: 2 } }}
            >
              {linkedBoardsCount > 0
                ? t("Доски Pinterest ({{count}})", { count: linkedBoardsCount })
                : t("Доска Pinterest")}
            </Button>)}
            <Button
              variant="contained"
              size={isDesktop ? "medium" : "small"}
              startIcon={<AddIcon fontSize="small" />}
              onClick={() => setOpen(true)}
              sx={{ whiteSpace: "nowrap", px: { xs: 1.25, md: 2 } }}
            >
              {isDesktop ? t("Новая идея") : t("Идея")}
            </Button>
          </Stack>
        </Stack>
      </Stack>

      <Stack spacing={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Chip
            label={feedTotal > 0 ? `${t("Лента")} ${feedTotal}` : t("Лента")}
            clickable
            color={viewMode === "feed" ? "primary" : "default"}
            variant={viewMode === "feed" ? "filled" : "outlined"}
            onClick={() => setViewMode("feed")}
            sx={{
              fontWeight: 600,
              ...(viewMode !== "feed" ? { bgcolor: theme.md3.surfaceContainerLow } : {}),
            }}
          />
          <Chip
            label={
              (query.data || []).length > 0
                ? `${t("Доски")} ${(query.data || []).length}`
                : t("Доски")
            }
            clickable
            color={viewMode === "boards" ? "primary" : "default"}
            variant={viewMode === "boards" ? "filled" : "outlined"}
            onClick={() => {
              selection.setPicked(null);
              setViewMode("boards");
            }}
            sx={{
              fontWeight: 600,
              ...(viewMode !== "boards" ? { bgcolor: theme.md3.surfaceContainerLow } : {}),
            }}
          />
          {viewMode === "feed" && feedItems.length > 1 && !selection.picked && (
            <Button
              size="small"
              startIcon={isDesktop ? <ChecklistIcon /> : undefined}
              onClick={() => selection.setPicked([])}
              sx={{ ml: "auto !important", px: 1, flexShrink: 0 }}
            >
              {t("Выбрать")}
            </Button>
          )}
          {!isDesktop && (
            <IconButton
              className="tap"
              size="small"
              aria-label={t("Поиск…")}
              aria-expanded={showSearch}
              onClick={() => {
                setQ("");
                setSearchOpen(!showSearch);
              }}
              sx={{
                ml: viewMode === "boards" || feedItems.length < 2 || selection.picked ? "auto !important" : undefined,
                width: 36,
                height: 36,
                minWidth: 36,
                minHeight: 36,
                border: `1px solid ${theme.md3.outlineVariant}`,
                bgcolor: theme.palette.background.paper,
              }}
            >
              {showSearch ? <CloseIcon fontSize="small" /> : <SearchIcon fontSize="small" />}
            </IconButton>
          )}
        </Stack>

        {viewMode === "feed" && (query.data || []).length > 0 && (
          <Box
            className="no-scrollbar"
            sx={{
              display: "flex",
              gap: 0.75,
              overflowX: "auto",
              pb: 0.25,
              pr: { xs: 2.5, md: 0 },
              WebkitMaskImage: { xs: "linear-gradient(to right, #000 92%, transparent 100%)", md: "none" },
              maskImage: { xs: "linear-gradient(to right, #000 92%, transparent 100%)", md: "none" },
            }}
          >
            <Chip
              label={t("Все")}
              clickable
              color={!feedBoardId ? "primary" : "default"}
              variant={!feedBoardId ? "filled" : "outlined"}
              onClick={() => setFeedBoardId("")}
              sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
            />
            {(query.data || []).map((col: AnyRec) => (
              <Chip
                key={col.id}
                label={col.name}
                clickable
                color={feedBoardId === col.id ? "primary" : "default"}
                variant={feedBoardId === col.id ? "filled" : "outlined"}
                onClick={() => setFeedBoardId(feedBoardId === col.id ? "" : String(col.id))}
                sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
              />
            ))}
          </Box>
        )}
      </Stack>

      {showSearch && <Stack direction="row" spacing={1.25} alignItems="center">
        <TextField
          placeholder={t("Поиск…")}
          autoFocus={searchOpen}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          size="small"
          fullWidth
          slotProps={{
            htmlInput: { "aria-label": t("Поиск…") },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
            },
          }}
        />
        {viewMode === "boards" && (
          <FormControl size="small" sx={{ minWidth: 176, flexShrink: 0 }}>
            <InputLabel id="collections-sort-label">{t("Сортировка")}</InputLabel>
            <Select
              labelId="collections-sort-label"
              label={t("Сортировка")}
              value={sort}
              onChange={(e) => setSort(e.target.value as "created_desc" | "name")}
            >
              <MenuItem value="created_desc">{t("Сначала новые")}</MenuItem>
              <MenuItem value="name">{t("По названию")}</MenuItem>
            </Select>
          </FormControl>
        )}
      </Stack>}

      {firstImport && (
        <Box
          sx={{
            px: 1.5,
            py: 1,
            borderRadius: "12px",
            bgcolor: theme.md3.surfaceContainerLow,
          }}
        >
          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("Синхронизация Pinterest в фоне…")}
            </Typography>
            <LinearProgress sx={{ height: 4 }} />
          </Stack>
        </Box>
      )}

      {viewMode === "feed" ? (
        feedQuery.isPending ? (
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: `repeat(${masonryCols}, minmax(0, 1fr))`,
              gap: { xs: 1.25, md: 1.5 },
              alignItems: "start",
            }}
          >
            {Array.from({ length: masonryCols }).map((_, colIdx) => (
              <Stack key={colIdx} spacing={{ xs: 1.25, md: 1.5 }}>
                {[0, 1, 2].map((j) => (
                  <Skeleton
                    key={j}
                    variant="rectangular"
                    sx={{
                      width: "100%",
                      height: "auto",
                      aspectRatio: (colIdx + j) % 2 === 0 ? "3 / 4" : "4 / 5",
                      borderRadius: "16px",
                    }}
                  />
                ))}
              </Stack>
            ))}
          </Box>
        ) : feedQuery.isLoadingError ? (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => void feedQuery.refetch()}>
                {t("common.retry")}
              </Button>
            }
          >
            {t("Не удалось загрузить ленту вдохновения")}
          </Alert>
        ) : !feedItems.length ? (
          <EmptyState
            icon={<FolderOutlinedIcon />}
            title={
              trimmedQ || feedBoardId
                ? t("Ничего не найдено")
                : (query.data || []).length > 0
                  ? t("В ленте пока нет фото и пинов")
                  : t("Соберите первую идею")
            }
            text={
              trimmedQ || feedBoardId
                ? t("Измените поиск или выберите другую доску.")
                : t("Сохраняйте фото, заметки и доски из Pinterest — отсюда в один клик можно запустить пошив.")
            }
            action={
              trimmedQ || feedBoardId ? (
                <Button
                  variant="outlined"
                  onClick={() => {
                    setQ("");
                    setFeedBoardId("");
                  }}
                >
                  {t("Сбросить")}
                </Button>
              ) : (query.data || []).length > 0 ? (
                <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                  <Button variant="outlined" onClick={() => setPinterestOpen(true)}>
                    {t("Доска Pinterest")}
                  </Button>
                  <Button variant="contained" onClick={() => setViewMode("boards")}>
                    {t("Открыть доски")}
                  </Button>
                </Stack>
              ) : (
                <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                  <Button variant="outlined" onClick={() => setPinterestOpen(true)}>
                    {t("Доска Pinterest")}
                  </Button>
                  <Button variant="contained" onClick={() => setOpen(true)}>
                    {t("Добавить идею")}
                  </Button>
                </Stack>
              )
            }
          />
        ) : (
          <Stack spacing={2}>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: `repeat(${masonryCols}, minmax(0, 1fr))`,
                gap: { xs: 1.25, md: 1.5 },
                alignItems: "start",
              }}
            >
              {feedColumns.map((col, colIdx) => (
                <Stack key={colIdx} spacing={{ xs: 1.25, md: 1.5 }} sx={{ minWidth: 0 }}>
                  {col.map(({ item, index }) => {
                    const showBoard = !feedBoardId && Boolean(item.collection_name);
                    const showTitle = Boolean(item.title);
                    return (
                      <Card
                        key={item.id}
                        data-mid={item.id}
                        onPointerDown={() => void preloadImage(item.full_url, { priority: "high" })}
                        onMouseEnter={() => void preloadImage(item.full_url, { priority: "high" })}
                        {...selection.cardProps(item.id)}
                        onClick={() => setFeedLightboxIdx(index)}
                        sx={{
                          position: "relative",
                          borderRadius: "16px",
                          overflow: "hidden",
                          cursor: "pointer",
                          bgcolor: theme.md3.surfaceContainerLow,
                          transition: "transform var(--sw-fast) var(--sw-ease)",
                          "&:hover": { transform: isDesktop ? "translateY(-2px)" : "none" },
                          "&:active": { transform: "scale(0.985)" },
                          ...(index >= 16
                            ? { contentVisibility: "auto", containIntrinsicSize: "auto 260px" }
                            : {}),
                        }}
                      >
                        <PickMark picked={selection.picked} id={item.id} />
                        <SwatchImage
                          src={item.thumb_url}
                          alt={item.title || item.collection_name || t("Фото")}
                          aspectRatio={clampedAspectRatio(item.width, item.height).css}
                          priority={index < 3 ? "high" : index < 8 ? "eager" : false}
                        />
                        {(showTitle || showBoard) && (
                          <Box sx={{ px: 1.25, py: 0.75 }}>
                            {showTitle && (
                              <Typography
                                variant="caption"
                                sx={{
                                  fontWeight: 600,
                                  lineHeight: 1.3,
                                  display: "-webkit-box",
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: "vertical",
                                  overflow: "hidden",
                                }}
                              >
                                {item.title}
                              </Typography>
                            )}
                            {showBoard && (
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{ fontSize: "0.6875rem", display: "block" }}
                                noWrap
                              >
                                {item.collection_name}
                              </Typography>
                            )}
                          </Box>
                        )}
                      </Card>
                    );
                  })}
                </Stack>
              ))}
            </Box>

            <Box ref={loadMoreRef} sx={{ display: "flex", justifyContent: "center", py: 1 }}>
              {feedQuery.hasNextPage && (
                <Button
                  variant="outlined"
                  disabled={feedQuery.isFetchingNextPage}
                  onClick={() => void feedQuery.fetchNextPage()}
                >
                  {feedQuery.isFetchingNextPage ? t("Загрузка…") : t("Показать ещё")}
                </Button>
              )}
            </Box>
          </Stack>
        )
      ) : query.isPending ? (
        <Grid container spacing={1.5}>
          {[0, 1, 2, 3].map((i) => (
            <Grid key={i} size={{ xs: 6, sm: 4, lg: 3 }}>
              <Card>
                <Skeleton variant="rectangular" sx={{ aspectRatio: "4 / 5", width: "100%", height: "auto" }} />
                <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                  <Skeleton width="70%" />
                </CardContent>
              </Card>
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
          {t("Не удалось загрузить идеи")}
        </Alert>
      ) : !visible.length ? (
        <EmptyState
          icon={<FolderOutlinedIcon />}
          title={q.trim() ? t("Ничего не найдено") : t("Соберите первую идею")}
          text={
            q.trim()
              ? t("Измените поиск или фильтры.")
              : t("Соберите ткани, выкройки и референсы для будущего проекта.")
          }
          action={
            q.trim() ? (
              <Button variant="outlined" onClick={() => setQ("")}>
                {t("Сбросить")}
              </Button>
            ) : (
              <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                <Button variant="outlined" onClick={() => setPinterestOpen(true)}>
                  {t("Доска Pinterest")}
                </Button>
                <Button variant="contained" onClick={() => setOpen(true)}>
                  {t("Добавить идею")}
                </Button>
              </Stack>
            )
          }
        />
      ) : (
        <Grid container spacing={1.5}>
          {visible.map((c, idx) => {
            const hasCover = !!c.cover_url;
            const hasThumbs = (c.thumb_urls || []).length > 0;
            return (
              <Grid key={c.id} data-mid={c.id} size={{ xs: 12, md: 6 }}>
                <Card sx={{ height: "100%" }}>
                  <CardActionArea
                    onMouseEnter={() => {
                      prefetchRoute("/collections/$id");
                      void qc.prefetchQuery({
                        queryKey: ["collection", c.id],
                        queryFn: () => get<AnyRec>(`/api/v1/collections/${c.id}`),
                        staleTime: 60_000,
                      });
                    }}
                    onTouchStart={() => {
                      prefetchRoute("/collections/$id");
                      void qc.prefetchQuery({
                        queryKey: ["collection", c.id],
                        queryFn: () => get<AnyRec>(`/api/v1/collections/${c.id}`),
                        staleTime: 60_000,
                      });
                    }}
                    onClick={() => void navigate({ to: "/collections/$id", params: { id: c.id } })}
                    sx={{ height: "100%", display: "flex", flexDirection: "row", alignItems: "stretch", justifyContent: "flex-start" }}
                  >
                    {hasCover ? (
                      <Box
                        component="img"
                        src={apiUrl(c.cover_url)}
                        alt={c.name}
                        loading={idx < 4 ? "eager" : "lazy"}
                        fetchPriority={idx < 2 ? "high" : "auto"}
                        decoding="async"
                        sx={{ width: 96, contain: "size", minHeight: 88, objectFit: "cover", flexShrink: 0, display: "block" }}
                      />
                    ) : hasThumbs ? (
                      <Box
                        sx={{
                          width: 96,
                          height: "100%",
                          minHeight: 88,
                          flexShrink: 0,
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          gridTemplateRows: "1fr 1fr",
                          gap: "2px",
                          bgcolor: theme.md3.outlineVariant,
                        }}
                      >
                        {(c.thumb_urls || []).slice(0, 4).map((u: string, i: number) => (
                          <Box
                            key={i}
                            component="img"
                            src={apiUrl(u)}
                            alt=""
                            loading={idx < 4 ? "eager" : "lazy"}
                            fetchPriority={idx < 2 && i === 0 ? "high" : "auto"}
                            decoding="async"
                            sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                          />
                        ))}
                      </Box>
                    ) : (
                      <Box
                        sx={{
                          width: 96,
                          minHeight: 88,
                          flexShrink: 0,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          bgcolor: theme.md3.surfaceContainerLow,
                          color: theme.md3.onSurfaceVariant,
                        }}
                      >
                        <FolderOutlinedIcon />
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
                        justifyContent: "center",
                        gap: 0.25,
                      }}
                    >
                      <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
                        {c.name}
                      </Typography>
                      {c.description && (
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          sx={{
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                            lineHeight: 1.35,
                          }}
                        >
                          {c.description}
                        </Typography>
                      )}
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
                        <Typography variant="caption" color="text.secondary">
                          {Number(c.items_count) > 0 ? pluralItems(Number(c.items_count)) : t("Пока пусто")}
                        </Typography>
                        {c.pinterest_link_id && (
                          <Chip
                            size="small"
                            label="Pinterest"
                            sx={{
                              height: 18,
                              fontSize: "0.6875rem",
                              fontWeight: 600,
                              bgcolor: theme.md3.surfaceContainer,
                              color: theme.md3.onSurfaceVariant,
                            }}
                          />
                        )}
                        {c.pinterest_syncing && !c.pinterest_last_synced_at && (
                          <Chip
                            size="small"
                            icon={<CircularProgress size={10} color="inherit" />}
                            label={t("Обновляется…")}
                            sx={{
                              height: 18,
                              fontSize: "0.6875rem",
                              fontWeight: 600,
                              bgcolor: theme.md3.primaryContainer,
                              color: theme.md3.onPrimaryContainer,
                            }}
                          />
                        )}
                      </Stack>
                    </CardContent>
                  </CardActionArea>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}

      <ResponsiveSheet
        open={open}
        onClose={closeAdd}
        restored={draft.restored}
        title={t("Новая идея")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={create.isPending}
            onClick={() => {
              if (!name.trim()) {
                setNameError(t("Укажите название"));
                return;
              }
              setNameError("");
              create.mutate();
            }}
          >
            {t("Создать")}
          </Button>
        }
      >
        <Stack spacing={2}>
          <TextField
            label={t("Название")}
            placeholder={t("Летний гардероб")}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameError("");
            }}
            error={!!nameError}
            helperText={nameError}
            fullWidth
          />
          <TextField
            label={t("Описание")}
            multiline
            rows={3}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            fullWidth
          />
          {!isDesktop && !name && !desc && (
            <Button
              startIcon={<PushPinOutlinedIcon />}
              onClick={() => {
                closeAdd();
                setPinterestOpen(true);
              }}
              sx={{ alignSelf: "flex-start" }}
            >
              {t("Взять с доски Pinterest")}
            </Button>
          )}
        </Stack>
      </ResponsiveSheet>

      {pinterestOpen && (
        <PinterestBoardsSheet
          open
          onClose={() => setPinterestOpen(false)}
          onOpenCollection={(cid) => void navigate({ to: "/collections/$id", params: { id: cid } })}
        />
      )}

      {selection.picked && (
        <SelectionBar
          count={pickedItems.length}
          onCancel={() => selection.setPicked(null)}
          onMove={() => setMoveTarget(pickedItems)}
        />
      )}
      {moveTarget && (
        <MoveIdeaItemSheet
          items={moveTarget}
          onClose={() => setMoveTarget(null)}
          onMoved={() => selection.setPicked(null)}
        />
      )}

      {feedLightboxIdx !== null && feedItems.length > 0 && (() => {
        const safeIdx = Math.min(feedLightboxIdx, feedItems.length - 1);
        const current = feedItems[safeIdx];
        const pinLink =
          current.url || current.board_url
            ? resolvePinterestItemLink(current.url, current.board_url)
            : null;
        return (
          <Lightbox
            images={feedLightboxImages}
            totalCount={feedTotal}
            index={safeIdx}
            onClose={() => setFeedLightboxIdx(null)}
            onIndex={setFeedLightboxIdx}
          >
            <Stack spacing={1.25} alignItems="center" sx={{ width: "100%", maxWidth: 640 }}>
              {current.title && (
                <Typography
                  variant="body2"
                  sx={{
                    color: "rgba(255,255,255,0.9)",
                    textAlign: "center",
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {current.title}
                </Typography>
              )}
              {current.collection_name && (
                <Chip
                  size="small"
                  clickable
                  icon={<FolderOutlinedIcon sx={{ fontSize: "15px !important", color: "rgba(255,255,255,0.85) !important" }} />}
                  label={current.collection_name}
                  onClick={() => {
                    const targetCol = current.collection_id;
                    setFeedLightboxIdx(null);
                    void navigate({ to: "/collections/$id", params: { id: targetCol } });
                  }}
                  sx={{
                    bgcolor: "rgba(255,255,255,0.14)",
                    color: "#fff",
                    "&:hover": { bgcolor: "rgba(255,255,255,0.22)" },
                  }}
                />
              )}
              <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap>
                {pinLink && (
                  <Button
                    variant="outlined"
                    startIcon={<OpenInNewIcon fontSize="small" />}
                    onClick={() => openExternal(pinLink.url)}
                    sx={{
                      color: "#fff",
                      borderColor: "rgba(255,255,255,0.45)",
                      "&:hover": {
                        borderColor: "#fff",
                        bgcolor: "rgba(255,255,255,0.08)",
                      },
                    }}
                  >
                    {t(pinLink.label)}
                  </Button>
                )}
                <Button
                  variant="outlined"
                  startIcon={<DriveFileMoveOutlinedIcon fontSize="small" />}
                  onClick={() => {
                    setFeedLightboxIdx(null);
                    setMoveTarget([{ id: current.id, collectionId: current.collection_id }]);
                  }}
                  sx={{
                    color: "#fff",
                    bgcolor: "rgba(255,255,255,0.16)",
                    "&:hover": { bgcolor: "rgba(255,255,255,0.24)" },
                  }}
                >
                  {t("Перенести")}
                </Button>
                <Button
                  variant="contained"
                  disabled={creatingFeedItemId === current.id}
                  startIcon={<ContentCutOutlinedIcon fontSize="small" />}
                  onClick={() => void createProjectFromFeedItem(current)}
                >
                  {t("Создать изделие")}
                </Button>
              </Stack>
            </Stack>
          </Lightbox>
        );
      })()}
    </Stack>
  );
}

export function CollectionDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isLg = useMediaQuery(theme.breakpoints.up("lg"));
  const isMd = useMediaQuery(theme.breakpoints.up("md"));
  const isSm = useMediaQuery(theme.breakpoints.up("sm"));
  const isDesktop = isMd;
  const masonryCols = isLg ? 5 : isMd ? 4 : isSm ? 3 : 2;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const categories = useCategories();

  const query = useQuery({
    queryKey: ["collection", id],
    queryFn: () => get<AnyRec>(`/api/v1/collections/${id}`),
    refetchInterval: (q) => (q.state.data?.pinterest_syncing ? 3000 : false),
    placeholderData: () => fromList(qc, "collections", id),
  });
  usePinterestAutoSync();
  const c = query.data;

  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [pinterestOpen, setPinterestOpen] = useState(false);
  const [syncingPinterest, setSyncingPinterest] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [tab, setTab] = useState<"material" | "pattern" | "photo" | "link" | "note">("material");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const [linkError, setLinkError] = useState("");
  const [noteText, setNoteText] = useState("");
  const [noteError, setNoteError] = useState("");
  const [pickerQ, setPickerQ] = useState("");
  const [pickerCat, setPickerCat] = useState("");
  const [patternQ, setPatternQ] = useState("");
  const { isPending: isItemPending, scheduleDelete } = useUndoDelete();
  const [itemMenu, setItemMenu] = useState<{ anchor: HTMLElement; idx: number; id: string; url?: string; kind?: string } | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const addingItemRef = useRef(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const creatingProjectRef = useRef(false);
  const [creatingItemId, setCreatingItemId] = useState<string | null>(null);
  const creatingItemRef = useRef(false);
  const [moveTarget, setMoveTarget] = useState<MoveItem[] | null>(null);
  const selection = useItemSelection();
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [photoUpload, setPhotoUpload] = useState<{ url: string; percent: number; phase: "uploading" | "processing"; n: number; total: number } | null>(null);

  const existingMaterialIds = useMemo(() => {
    const ids = new Set<string>();
    for (const it of (c?.items || []) as AnyRec[]) {
      if (it.kind === "material" && it.ref_id) ids.add(String(it.ref_id));
    }
    return ids;
  }, [c]);

  const existingPatternIds = useMemo(() => {
    const ids = new Set<string>();
    for (const it of (c?.items || []) as AnyRec[]) {
      if (it.kind === "pattern" && it.ref_id) ids.add(String(it.ref_id));
    }
    return ids;
  }, [c]);

  const detailLightboxImages = useMemo(
    () =>
      ((c?.items || []) as AnyRec[])
        .filter((it: AnyRec) => !isItemPending(`item:${it.id}`) && it.kind === "media" && Boolean(it.thumb_url))
        .map((it: AnyRec) => ({
          src:
            it.full_url ||
            (it.media_id
              ? `/api/v1/media/${it.media_id}/content`
              : String(it.thumb_url).split("?")[0]),
          thumbSrc: it.thumb_url,
          width: it.width ?? null,
          height: it.height ?? null,
          alt: it.title || it.ref_name || t("Фото"),
        })),
    [c, isItemPending, t],
  );

  const materials = useQuery({
    queryKey: ["materials-picker-all"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=200"),
    enabled: addOpen && tab === "material",
  });

  const patternsQuery = useQuery({
    queryKey: ["patterns"],
    queryFn: () => get<AnyRec[]>("/api/v1/patterns"),
    enabled: addOpen && tab === "pattern",
  });

  const filteredPatterns = useMemo(() => {
    const list = patternsQuery.data || [];
    const needle = patternQ.trim().toLocaleLowerCase();
    if (!needle) return list;
    return list.filter((pat: AnyRec) =>
      [pat.name, pat.project_type, pat.sizes, pat.author].join(" ").toLocaleLowerCase().includes(needle),
    );
  }, [patternsQuery.data, patternQ]);

  const topCats = useMemo(
    () => (categories.data || []).filter((cat: AnyRec) => !cat.parent_id),
    [categories.data],
  );

  const filteredMaterials = useMemo(() => {
    const list = (materials.data?.items || []) as AnyRec[];
    const needle = pickerQ.trim().toLocaleLowerCase();
    const childIds = new Set(
      (categories.data || [])
        .filter((cat: AnyRec) => cat.parent_id === pickerCat)
        .map((cat: AnyRec) => String(cat.id)),
    );
    return list.filter((m) => {
      if (pickerCat && String(m.category_id || "") !== pickerCat && !childIds.has(String(m.category_id || ""))) {
        return false;
      }
      if (!needle) return true;
      return [m.name, ...(m.colors || []), ...(m.tags || [])].join(" ").toLocaleLowerCase().includes(needle);
    });
  }, [materials.data, categories.data, pickerQ, pickerCat]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["collection", id] });
    qc.invalidateQueries({ queryKey: ["collections"] });
    qc.invalidateQueries({ queryKey: ["collections-feed"] });
  };

  if (query.isPending) {
    return (
      <Stack spacing={2}>
        <Skeleton width={200} height={36} />
        <Grid container spacing={1.5}>
          {[0, 1, 2, 3].map((i) => (
            <Grid key={i} size={{ xs: 6, sm: 4, md: 3 }}>
              <Skeleton variant="rectangular" sx={{ aspectRatio: "4 / 5", borderRadius: "16px", height: "auto" }} />
            </Grid>
          ))}
        </Grid>
      </Stack>
    );
  }

  if (!c) {
    return (
      <LoadFailed
        title={t("Идея не найдена")}
        to="/collections"
        toLabel={t("nav.collections")}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const visibleItems: AnyRec[] = (c.items || []).filter((it: AnyRec) => !isItemPending(`item:${it.id}`));
  const pickedItems: MoveItem[] = visibleItems
    .filter((it: AnyRec) => selection.picked?.includes(String(it.id)))
    .map((it: AnyRec) => ({ id: String(it.id), collectionId: id }));
  const visibleIndexById = new Map<string, number>(visibleItems.map((it: AnyRec, i: number) => [String(it.id), i]));
  const mediaItems = visibleItems.filter((it: AnyRec) => it.kind === "media" && Boolean(it.thumb_url));
  const nonMediaItems = visibleItems.filter((it: AnyRec) => !(it.kind === "media" && Boolean(it.thumb_url)));
  const mediaIndexById = new Map<string, number>(mediaItems.map((it: AnyRec, i: number) => [String(it.id), i]));
  const mediaColumns = distributeMasonry(
    mediaItems,
    masonryCols,
    (it: AnyRec) => clampedAspectRatio(it.width, it.height).ratio,
  );
  const menuPinLink =
    itemMenu?.kind === "media" && (itemMenu.url || c.pinterest_link_id)
      ? resolvePinterestItemLink(itemMenu.url, c.pinterest_url)
      : null;

  const moveItem = async (idx: number, dir: -1 | 1) => {
    const next = idx + dir;
    if (next < 0 || next >= visibleItems.length) return;
    const ids = visibleItems.map((x: AnyRec) => x.id);
    [ids[idx], ids[next]] = [ids[next], ids[idx]];
    await patch(`/api/v1/collections/${id}/reorder`, { item_ids: ids });
    invalidate();
  };

  const syncLinkedBoard = async () => {
    if (!c.pinterest_link_id || syncingPinterest) return;
    setSyncingPinterest(true);
    try {
      const queuedRes = await post<{ queued?: boolean; added?: number }>(
        `/api/v1/pinterest/links/${c.pinterest_link_id}/sync`,
        { background: true },
      );
      if (queuedRes.queued) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["collection", id] }),
          qc.invalidateQueries({ queryKey: ["collections"] }),
          qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
        ]);
        toast(t("Синхронизация запущена в фоне"));
        return;
      }
      const res = await syncPinterestLinkLoop(String(c.pinterest_link_id));
      invalidate();
      await qc.invalidateQueries({ queryKey: ["pinterest-status"] });
      toast(
        res.added > 0
          ? t("Загружено новых пинов: {{count}}", { count: res.added })
          : t("Новых пинов на доске нет"),
      );
    } catch {
      toast(t("Не удалось синхронизировать доску"), "error");
    } finally {
      setSyncingPinterest(false);
    }
  };

  const createProjectFromItem = async (itemId: string) => {
    if (creatingItemRef.current) return;
    creatingItemRef.current = true;
    setCreatingItemId(itemId);
    try {
      const p = await post<AnyRec>(`/api/v1/collections/${id}/items/${itemId}/to-project`, {});
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast(t("Изделие создано из идеи"));
      void navigate({ to: "/projects/$id", params: { id: p.id } });
    } catch {
      toast(t("Не удалось создать изделие"), "error");
    } finally {
      creatingItemRef.current = false;
      setCreatingItemId(null);
    }
  };

  const archiveIdeaWithUndo = async () => {
    const savedName = c.name;
    await del(`/api/v1/collections/${id}`);
    qc.invalidateQueries({ queryKey: ["collections"] });
    void navigate({ to: "/collections" });
    toast(t("Идея «{{name}}» в архиве", { name: savedName }), {
      actionLabel: t("Отменить"),
      durationMs: 5000,
      onAction: () => {
        void (async () => {
          await patch(`/api/v1/collections/${id}`, { archived: false });
          await qc.invalidateQueries({ queryKey: ["collections"] });
          void navigate({ to: "/collections/$id", params: { id } });
        })();
      },
    });
  };

  return (
    <Stack spacing={2.5}>
      <ListMotion ids={visibleItems.map((x: AnyRec) => String(x.id))} />
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Button startIcon={<ArrowBackIcon />} color="inherit" onClick={() => void navigate({ to: "/collections" })} sx={{ ml: -1 }}>
          {t("Идеи")}
        </Button>
        <IconButton aria-label={t("Действия")} onClick={(e) => setMenuAnchor(e.currentTarget)}>
          <MoreVertIcon />
        </IconButton>
        <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setEditName(c.name || "");
              setEditDesc(c.description || "");
              setEditOpen(true);
            }}
          >
            <ListItemIcon>
              <EditOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Редактировать идею")}</ListItemText>
          </MenuItem>
          {c.pinterest_link_id && (
            <MenuItem
              onClick={() => {
                setMenuAnchor(null);
                setAddOpen(true);
              }}
            >
              <ListItemIcon>
                <AddIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Добавить элемент")}</ListItemText>
            </MenuItem>
          )}
          {c.pinterest_link_id && (
            <MenuItem
              disabled={syncingPinterest}
              onClick={() => {
                setMenuAnchor(null);
                void syncLinkedBoard();
              }}
            >
              <ListItemIcon>
                <SyncIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Синхронизировать сейчас")}</ListItemText>
            </MenuItem>
          )}
          {visibleItems.length > 1 && (
            <MenuItem
              onClick={() => {
                setMenuAnchor(null);
                selection.setPicked([]);
              }}
            >
              <ListItemIcon>
                <ChecklistIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Выбрать несколько")}</ListItemText>
            </MenuItem>
          )}
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setPinterestOpen(true);
            }}
          >
            <ListItemIcon>
              <RefreshIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Настройки Pinterest")}</ListItemText>
          </MenuItem>
          {c.pinterest_url && (
            <MenuItem
              onClick={() => {
                setMenuAnchor(null);
                openExternal(c.pinterest_url);
              }}
            >
              <ListItemIcon>
                <OpenInNewIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Открыть доску в Pinterest")}</ListItemText>
            </MenuItem>
          )}
          <MenuItem
            sx={{ color: "error.main" }}
            onClick={() => {
              setMenuAnchor(null);
              void archiveIdeaWithUndo();
            }}
          >
            <ListItemIcon sx={{ color: "error.main" }}>
              <ArchiveOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Архивировать идею")}</ListItemText>
          </MenuItem>
        </Menu>
      </Stack>

      <Stack
        direction={{ xs: "column", sm: "row" }}
        justifyContent="space-between"
        alignItems={{ xs: "stretch", sm: "flex-end" }}
        spacing={2}
      >
        <Box>
          <Typography variant="h1">{c.name}</Typography>
          {c.description && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {c.description}
            </Typography>
          )}
          {c.pinterest_link_id && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
              {c.pinterest_last_synced_at
                ? t("Синхронизируется с доской Pinterest, обновлено {{date}}", {
                    date: new Date(String(c.pinterest_last_synced_at)).toLocaleString("ru-KZ", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
                  })
                : t("Связано с доской Pinterest")}
            </Typography>
          )}
        </Box>
        <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
          {isDesktop && c.pinterest_link_id && (
            <Button
              variant="outlined"
              disabled={syncingPinterest || Boolean(c.pinterest_syncing)}
              startIcon={c.pinterest_syncing ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
              onClick={() => void syncLinkedBoard()}
              sx={{ whiteSpace: "nowrap" }}
            >
              {syncingPinterest || c.pinterest_syncing ? t("Синхронизация…") : t("Синхронизировать")}
            </Button>
          )}
          {isDesktop && (
            <>
              {!c.pinterest_link_id && (
                <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setAddOpen(true)} sx={{ whiteSpace: "nowrap" }}>
                  {t("Добавить элемент")}
                </Button>
              )}
              <Button
                variant="contained"
                disabled={creatingProject}
                sx={{ whiteSpace: "nowrap" }}
                onClick={async () => {
                  if (creatingProjectRef.current) return;
                  creatingProjectRef.current = true;
                  setCreatingProject(true);
                  try {
                    const p = await post<AnyRec>(`/api/v1/collections/${id}/to-project`, {});
                    qc.invalidateQueries({ queryKey: ["projects"] });
                    toast(t("Изделие создано из идеи"));
                    void navigate({ to: "/projects/$id", params: { id: p.id } });
                  } finally {
                    creatingProjectRef.current = false;
                    setCreatingProject(false);
                  }
                }}
              >
                {creatingProject ? t("Сохранение…") : t("Создать изделие")}
              </Button>
            </>
          )}
        </Stack>
      </Stack>

      {c.pinterest_syncing && !c.pinterest_last_synced_at && (
        <Box
          sx={{
            px: 1.5,
            py: 1,
            borderRadius: "12px",
            bgcolor: theme.md3.surfaceContainerLow,
          }}
        >
          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("Загружаем пины из Pinterest в фоне…")}
            </Typography>
            <LinearProgress sx={{ height: 4 }} />
          </Stack>
        </Box>
      )}

      {query.isPlaceholderData ? (
        <Grid container spacing={1.5}>
          {[0, 1, 2, 3].map((i) => (
            <Grid key={i} size={{ xs: 6, sm: 4, md: 3 }}>
              <Skeleton variant="rectangular" sx={{ aspectRatio: "4 / 5", borderRadius: "16px", height: "auto" }} />
            </Grid>
          ))}
        </Grid>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title={t("Пока пусто")}
          text={t("Добавьте ткани из каталога, ссылку на референс или собственное фото.")}
          action={
            <Button variant="contained" onClick={() => setAddOpen(true)}>
              {t("Добавить элемент")}
            </Button>
          }
        />
      ) : (
        <Stack spacing={2.5}>
          {nonMediaItems.length > 0 && (
            <Grid container spacing={{ xs: 1.5, md: 2 }}>
              {nonMediaItems.map((it: AnyRec) => {
                const idx = visibleIndexById.get(String(it.id)) ?? 0;
                return (
                  <Grid key={it.id} data-mid={it.id} size={{ xs: 6, sm: 4, md: 3 }}>
                    <Card
                      {...selection.cardProps(String(it.id))}
                      sx={{ position: "relative", height: "100%", display: "flex", flexDirection: "column" }}
                    >
                      <PickMark picked={selection.picked} id={String(it.id)} />
                      <Box
                        sx={{
                          height: 40,
                          px: 1,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          borderBottom: `1px solid ${theme.md3.outlineVariant}`,
                          bgcolor: theme.md3.surfaceContainerLow,
                        }}
                      >
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500, pl: 0.5 }}>
                          {t(KIND_LABELS[it.kind] || it.kind)}
                        </Typography>
                        <Stack direction="row" alignItems="center" spacing={0}>
                          {it.kind !== "project" && (
                            <IconButton
                              size="small"
                              aria-label={t("Создать изделие")}
                              title={t("Создать изделие")}
                              disabled={creatingItemId === it.id}
                              onClick={() => void createProjectFromItem(it.id)}
                              sx={{ minWidth: 36, minHeight: 36 }}
                            >
                              <ContentCutOutlinedIcon fontSize="small" />
                            </IconButton>
                          )}
                          <IconButton
                            size="small"
                            aria-label={t("Действия с элементом")}
                            onClick={(e) => setItemMenu({ anchor: e.currentTarget, idx, id: it.id, url: it.url, kind: it.kind })}
                            sx={{ minWidth: 36, minHeight: 36, mr: -0.5 }}
                          >
                            <MoreVertIcon fontSize="small" />
                          </IconButton>
                        </Stack>
                      </Box>

                      {it.thumb_url ? (
                        <Box
                          sx={{
                            position: "relative",
                            cursor:
                              ((it.kind === "material" || it.kind === "project") && it.ref_id) ||
                              (it.kind === "pattern" && (it.pdf_url || it.pattern_url))
                                ? "pointer"
                                : "default",
                          }}
                          onClick={() => {
                            if (it.kind === "material" && it.ref_id) {
                              void navigate({ to: "/materials/$id", params: { id: it.ref_id } });
                            } else if (it.kind === "project" && it.ref_id) {
                              void navigate({ to: "/projects/$id", params: { id: it.ref_id } });
                            } else if (it.kind === "pattern" && (it.pdf_url || it.pattern_url)) {
                              openExternal(it.pdf_url ? apiUrl(it.pdf_url) : it.pattern_url);
                            }
                          }}
                        >
                          <SwatchImage src={it.thumb_url} alt={it.ref_name || t("Элемент идеи")} aspectRatio="4 / 3" />
                          {it.kind === "pattern" && it.pdf_url && (
                            <Chip
                              size="small"
                              icon={<PictureAsPdfOutlinedIcon sx={{ fontSize: 13 }} />}
                              label="PDF"
                              sx={{
                                position: "absolute",
                                top: 8,
                                left: 8,
                                height: 22,
                                fontSize: "0.6875rem",
                                fontWeight: 600,
                                bgcolor: theme.palette.background.paper,
                                color: theme.md3.onSurface,
                              }}
                            />
                          )}
                        </Box>
                      ) : it.kind === "pattern" ? (
                        <Box
                          onClick={() => {
                            if (it.pdf_url || it.pattern_url) {
                              openExternal(it.pdf_url ? apiUrl(it.pdf_url) : it.pattern_url);
                            }
                          }}
                          sx={{
                            minHeight: 112,
                            p: 1.5,
                            flex: 1,
                            display: "flex",
                            flexDirection: "column",
                            justifyContent: "center",
                            gap: 0.5,
                            bgcolor: theme.md3.surfaceContainerLow,
                            cursor: it.pdf_url || it.pattern_url ? "pointer" : "default",
                          }}
                        >
                          <PictureAsPdfOutlinedIcon fontSize="small" color={it.pdf_url ? "primary" : "action"} />
                          <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
                            {it.ref_name || it.title}
                          </Typography>
                          {(it.sizes || it.recommended_usage) && (
                            <Typography variant="caption" color="text.secondary">
                              {[it.sizes, it.recommended_usage].filter(Boolean).join(" - ")}
                            </Typography>
                          )}
                        </Box>
                      ) : it.kind === "link" ? (
                        <Box
                          onClick={() => openExternal(it.url)}
                          sx={{
                            minHeight: 112,
                            p: 1.5,
                            flex: 1,
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            textAlign: "center",
                            gap: 0.75,
                            cursor: "pointer",
                            bgcolor: theme.md3.secondaryContainer,
                            color: theme.md3.onSecondaryContainer,
                          }}
                        >
                          <LinkIcon fontSize="small" />
                          <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
                            {it.title || it.url}
                          </Typography>
                        </Box>
                      ) : it.kind === "note" ? (
                        <Box
                          sx={{
                            p: 1.5,
                            flex: 1,
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-start",
                            justifyContent: "flex-start",
                            gap: 0.75,
                            bgcolor: theme.md3.tertiaryContainer,
                            color: theme.md3.onTertiaryContainer,
                          }}
                        >
                          <NotesIcon fontSize="small" />
                          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.4 }}>
                            {it.text}
                          </Typography>
                        </Box>
                      ) : (
                        <Box
                          onClick={() => {
                            if (it.kind === "material" && it.ref_id) {
                              void navigate({ to: "/materials/$id", params: { id: it.ref_id } });
                            } else if (it.kind === "project" && it.ref_id) {
                              void navigate({ to: "/projects/$id", params: { id: it.ref_id } });
                            }
                          }}
                          sx={{
                            p: 1.5,
                            flex: 1,
                            display: "flex",
                            flexDirection: "column",
                            justifyContent: "center",
                            gap: 0.75,
                            bgcolor: theme.md3.surfaceContainerLow,
                            cursor: (it.kind === "material" || it.kind === "project") && it.ref_id ? "pointer" : "default",
                          }}
                        >
                          <TextureOutlinedIcon fontSize="small" color="action" />
                          <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
                            {it.ref_name || it.title}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {t("Без фото")}
                          </Typography>
                        </Box>
                      )}

                      {it.thumb_url && (it.ref_name || it.title) && it.kind !== "link" && (
                        <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                          <Typography
                            variant="body2"
                            sx={{
                              fontWeight: 600,
                              cursor: (it.kind === "material" || it.kind === "project") && it.ref_id ? "pointer" : "default",
                            }}
                            noWrap
                            onClick={() => {
                              if (it.kind === "material" && it.ref_id) {
                                void navigate({ to: "/materials/$id", params: { id: it.ref_id } });
                              } else if (it.kind === "project" && it.ref_id) {
                                void navigate({ to: "/projects/$id", params: { id: it.ref_id } });
                              }
                            }}
                          >
                            {it.ref_name || it.title}
                          </Typography>
                        </CardContent>
                      )}
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          )}

          {mediaItems.length > 0 && (
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: `repeat(${masonryCols}, minmax(0, 1fr))`,
                gap: { xs: 1.25, md: 1.5 },
                alignItems: "start",
              }}
            >
              {mediaColumns.map((col, colIdx) => (
                <Stack key={colIdx} spacing={{ xs: 1.25, md: 1.5 }} sx={{ minWidth: 0 }}>
                  {col.map(({ item: it, index: mIdx }) => {
                    const idx = visibleIndexById.get(String(it.id)) ?? 0;
                    const label = it.ref_name || it.title;
                    const fullSrc =
                      it.full_url ||
                      (it.media_id
                        ? `/api/v1/media/${it.media_id}/content`
                        : String(it.thumb_url).split("?")[0]);
                    return (
                      <Card
                        key={it.id}
                        data-mid={it.id}
                        onPointerDown={() => void preloadImage(fullSrc, { priority: "high" })}
                        onMouseEnter={() => void preloadImage(fullSrc, { priority: "high" })}
                        onClick={() => {
                          const targetIdx = mediaIndexById.get(String(it.id)) ?? mIdx;
                          setLightboxIdx(targetIdx);
                        }}
                        {...selection.cardProps(String(it.id))}
                        sx={{
                          position: "relative",
                          borderRadius: "16px",
                          overflow: "hidden",
                          cursor: "pointer",
                          bgcolor: theme.md3.surfaceContainerLow,
                          transition: "transform var(--sw-fast) var(--sw-ease)",
                          "&:active": { transform: "scale(0.985)" },
                          ...(mIdx >= 16
                            ? { contentVisibility: "auto", containIntrinsicSize: "auto 260px" }
                            : {}),
                        }}
                      >
                        <PickMark picked={selection.picked} id={String(it.id)} />
                        <SwatchImage
                          src={it.thumb_url}
                          alt={label || t("Фото")}
                          aspectRatio={clampedAspectRatio(it.width, it.height).css}
                          priority={mIdx < 3 ? "high" : mIdx < 8 ? "eager" : false}
                        />
                        <IconButton
                          className="tap"
                          size="small"
                          aria-label={t("Действия с элементом")}
                          onClick={(e) => {
                            e.stopPropagation();
                            setItemMenu({ anchor: e.currentTarget, idx, id: it.id, url: it.url, kind: it.kind });
                          }}
                          sx={{
                            position: "absolute",
                            top: 8,
                            right: 8,
                            zIndex: 2,
                            color: "#fff",
                            bgcolor: "rgba(20, 16, 12, 0.56)",
                            "&:hover": { bgcolor: "rgba(20, 16, 12, 0.76)" },
                            minWidth: 36,
                            minHeight: 36,
                          }}
                        >
                          <MoreVertIcon fontSize="small" />
                        </IconButton>
                        {label && (
                          <Box sx={{ px: 1.25, py: 0.75 }}>
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 600,
                                lineHeight: 1.3,
                                display: "-webkit-box",
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: "vertical",
                                overflow: "hidden",
                              }}
                            >
                              {label}
                            </Typography>
                          </Box>
                        )}
                      </Card>
                    );
                  })}
                </Stack>
              ))}
            </Box>
          )}
        </Stack>
      )}

      {/* Меню действий над элементом идеи */}
      <Menu
        anchorEl={itemMenu?.anchor || null}
        open={Boolean(itemMenu)}
        onClose={() => setItemMenu(null)}
      >
        {itemMenu && itemMenu.kind !== "project" && (
          <MenuItem
            disabled={creatingItemId === itemMenu.id}
            onClick={() => {
              const targetId = itemMenu.id;
              setItemMenu(null);
              void createProjectFromItem(targetId);
            }}
          >
            <ListItemIcon>
              <ContentCutOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Создать изделие")}</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            const targetId = itemMenu?.id;
            setItemMenu(null);
            if (targetId) setMoveTarget([{ id: targetId, collectionId: id }]);
          }}
        >
          <ListItemIcon>
            <DriveFileMoveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("Перенести в другую идею")}</ListItemText>
        </MenuItem>
        {visibleItems.length > 1 && (
          <MenuItem
            onClick={() => {
              const targetId = itemMenu?.id;
              setItemMenu(null);
              if (targetId) selection.setPicked([String(targetId)]);
            }}
          >
            <ListItemIcon>
              <ChecklistIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("Выбрать несколько")}</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          disabled={!itemMenu || itemMenu.idx === 0}
          onClick={() => {
            const idx = itemMenu?.idx;
            setItemMenu(null);
            if (idx !== undefined) void moveItem(idx, -1);
          }}
        >
          <ListItemIcon>
            <ArrowUpwardIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("Переместить выше")}</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={!itemMenu || itemMenu.idx >= visibleItems.length - 1}
          onClick={() => {
            const idx = itemMenu?.idx;
            setItemMenu(null);
            if (idx !== undefined) void moveItem(idx, 1);
          }}
        >
          <ListItemIcon>
            <ArrowDownwardIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("Переместить ниже")}</ListItemText>
        </MenuItem>
        {menuPinLink && (
          <MenuItem
            onClick={() => {
              const targetUrl = menuPinLink.url;
              setItemMenu(null);
              openExternal(targetUrl);
            }}
          >
            <ListItemIcon>
              <OpenInNewIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t(menuPinLink.label)}</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            const targetId = itemMenu?.id;
            setItemMenu(null);
            if (!targetId) return;
            scheduleDelete({
              key: `item:${targetId}`,
              message: t("Элемент в корзине"),
              commit: async () => {
                await del(`/api/v1/collections/${id}/items/${targetId}`);
                void qc.invalidateQueries({ queryKey: ["trash"] });
                invalidate();
              },
            });
          }}
        >
          <ListItemIcon>
            <DeleteOutlineIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("Удалить из идеи")}</ListItemText>
        </MenuItem>
      </Menu>

      {/* Добавить элемент */}
      <ResponsiveSheet open={addOpen} onClose={() => setAddOpen(false)} title={t("Элемент идеи")}>
        <Stack spacing={2}>
          <Box
            className="no-scrollbar"
            sx={{
              display: "flex",
              gap: 0.5,
              overflowX: "auto",
              pb: 0.25,
              "& .MuiChip-root": { fontSize: "0.75rem" },
              "& .MuiChip-label": { px: 1 },
            }}
          >
            {([
              ["material", t("Материал")],
              ["pattern", t("Выкройка")],
              ["photo", t("Фото")],
              ["link", t("Ссылка")],
              ["note", t("Заметка")],
            ] as const).map(([val, label]) => (
              <Chip
                key={val}
                label={label}
                clickable
                color={tab === val ? "primary" : "default"}
                variant={tab === val ? "filled" : "outlined"}
                onClick={() => setTab(val)}
                sx={{
                  flexShrink: 0,
                  whiteSpace: "nowrap",
                  fontWeight: 500,
                  ...(tab !== val ? { bgcolor: theme.md3.surfaceContainerLow } : {}),
                }}
              />
            ))}
          </Box>

          {tab === "material" && (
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
              {topCats.length > 0 && (
                <Box className="no-scrollbar" sx={{ display: "flex", gap: 0.75, overflowX: "auto", pb: 0.25 }}>
                  <Chip
                    label={t("Все")}
                    clickable
                    color={!pickerCat ? "primary" : "default"}
                    variant={!pickerCat ? "filled" : "outlined"}
                    onClick={() => setPickerCat("")}
                  />
                  {topCats.map((cat: AnyRec) => (
                    <Chip
                      key={cat.id}
                      label={cat.name}
                      clickable
                      color={pickerCat === cat.id ? "primary" : "default"}
                      variant={pickerCat === cat.id ? "filled" : "outlined"}
                      onClick={() => setPickerCat(pickerCat === cat.id ? "" : cat.id)}
                    />
                  ))}
                </Box>
              )}
              <Grid container spacing={1} sx={{ maxHeight: "48dvh", overflowY: "auto" }}>
                {filteredMaterials.map((m: AnyRec) => {
                  const alreadyAdded = existingMaterialIds.has(String(m.id));
                  return (
                    <Grid key={m.id} size={{ xs: 4 }}>
                      <Card sx={{ height: "100%", opacity: alreadyAdded ? 0.65 : 1 }}>
                        <CardActionArea
                          disabled={alreadyAdded || addingItem}
                          onClick={async () => {
                            if (addingItemRef.current || alreadyAdded) return;
                            addingItemRef.current = true;
                            setAddingItem(true);
                            try {
                              await post(`/api/v1/collections/${id}/items`, { kind: "material", ref_id: m.id });
                              setAddOpen(false);
                              invalidate();
                            } finally {
                              addingItemRef.current = false;
                              setAddingItem(false);
                            }
                          }}
                        >
                          <Box sx={{ position: "relative" }}>
                            <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="4 / 5" />
                            {alreadyAdded && (
                              <Chip
                                size="small"
                                label={t("Уже в идее")}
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
                            )}
                          </Box>
                          <Box sx={{ p: 0.75 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, lineHeight: 1.25, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                              {m.name}
                            </Typography>
                          </Box>
                        </CardActionArea>
                      </Card>
                    </Grid>
                  );
                })}
                {filteredMaterials.length === 0 && (
                  <Grid size={{ xs: 12 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 3 }}>
                      {t("Ничего не найдено")}
                    </Typography>
                  </Grid>
                )}
              </Grid>
            </Stack>
          )}

          {tab === "pattern" && (
            <Stack spacing={1.5} data-draft="off">
              <TextField
                size="small"
                placeholder={t("Поиск выкройки…")}
                value={patternQ}
                onChange={(e) => setPatternQ(e.target.value)}
                slotProps={{
                  htmlInput: { "aria-label": t("Поиск выкройки…") },
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon fontSize="small" color="action" />
                      </InputAdornment>
                    ),
                  },
                }}
              />
              <Grid container spacing={1} sx={{ maxHeight: "48dvh", overflowY: "auto" }}>
                {filteredPatterns.map((pat: AnyRec) => {
                  const alreadyAdded = existingPatternIds.has(String(pat.id));
                  const hasCover = Boolean(pat.primary_media_url && pat.primary_media_kind !== "pdf");
                  const hasPdf = Boolean(pat.pdf_media_url || pat.primary_media_kind === "pdf");
                  return (
                    <Grid key={pat.id} size={{ xs: 4 }}>
                      <Card sx={{ height: "100%", opacity: alreadyAdded ? 0.65 : 1 }}>
                        <CardActionArea
                          disabled={alreadyAdded || addingItem}
                          onClick={async () => {
                            if (addingItemRef.current || alreadyAdded) return;
                            addingItemRef.current = true;
                            setAddingItem(true);
                            try {
                              await post(`/api/v1/collections/${id}/items`, {
                                kind: "pattern",
                                ref_id: pat.id,
                                title: pat.name,
                              });
                              setAddOpen(false);
                              invalidate();
                            } finally {
                              addingItemRef.current = false;
                              setAddingItem(false);
                            }
                          }}
                        >
                          <Box sx={{ position: "relative" }}>
                            <SwatchImage
                              src={hasCover ? pat.primary_media_url : null}
                              alt={pat.name}
                              aspectRatio="4 / 5"
                              isPdf={!hasCover && hasPdf}
                            />
                            {alreadyAdded && (
                              <Chip
                                size="small"
                                label={t("Уже в идее")}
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
                            )}
                          </Box>
                          <Box sx={{ p: 0.75 }}>
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 600,
                                display: "-webkit-box",
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: "vertical",
                                overflow: "hidden",
                                lineHeight: 1.25,
                              }}
                            >
                              {pat.name}
                            </Typography>
                          </Box>
                        </CardActionArea>
                      </Card>
                    </Grid>
                  );
                })}
                {filteredPatterns.length === 0 && (
                  <Grid size={{ xs: 12 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 3 }}>
                      {(patternsQuery.data || []).length === 0 ? t("Выкроек пока нет — добавьте их в Профиле.") : t("Ничего не найдено")}
                    </Typography>
                  </Grid>
                )}
              </Grid>
            </Stack>
          )}

          {tab === "photo" && (
            photoUpload ? (
              <Box
                sx={{
                  p: 2,
                  borderRadius: "16px",
                  border: `1px dashed ${theme.palette.primary.main}`,
                  bgcolor: theme.md3.surfaceContainerLow,
                }}
              >
                <Stack spacing={1.5} alignItems="center">
                  <Box
                    component="img"
                    src={photoUpload.url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    sx={{ width: "100%", maxHeight: 220, borderRadius: "12px", objectFit: "cover" }}
                  />
                  <Stack spacing={0.75} sx={{ width: "100%" }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "center" }}>
                      {photoUpload.phase === "processing"
                        ? t("Обработка…")
                        : `${t("Загрузка иллюстрации…")} ${photoUpload.percent}%`}
                      {photoUpload.total > 1 && ` (${photoUpload.n}/${photoUpload.total})`}
                    </Typography>
                    <LinearProgress
                      variant={photoUpload.phase === "processing" ? "indeterminate" : "determinate"}
                      value={photoUpload.percent}
                      sx={{ height: 6 }}
                    />
                  </Stack>
                </Stack>
              </Box>
            ) : (
              <Button
                component="label"
                variant="outlined"
                startIcon={<PhotoCameraOutlinedIcon />}
                sx={{ py: 4, borderRadius: "16px" }}
              >
                {t("Загрузить фото референса")}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  data-draft="off"
                  hidden
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = "";
                    let added = 0;
                    for (const [i, f] of files.entries()) {
                      const url = URL.createObjectURL(f);
                      setPhotoUpload({ url, percent: 0, phase: "uploading", n: i + 1, total: files.length });
                      try {
                        const media = await uploadMedia(f, "collection", id, (prog) => {
                          setPhotoUpload((prev) => (prev ? { ...prev, ...prog } : null));
                        });
                        await post(`/api/v1/collections/${id}/items`, {
                          kind: "media",
                          media_id: media.id,
                          title: f.name,
                        });
                        added += 1;
                      } catch {
                        // об ошибке уже сказали uploadMedia и api(), остальные фото грузим дальше
                      } finally {
                        URL.revokeObjectURL(url);
                      }
                    }
                    setPhotoUpload(null);
                    if (!added) return;
                    invalidate();
                    if (added < files.length) {
                      toast(t("Добавлено {{added}} из {{total}} фото", { added, total: files.length }), "error");
                      return;
                    }
                    setAddOpen(false);
                  }}
                />
              </Button>
            )
          )}

          {tab === "link" && (
            <Stack spacing={2}>
              <TextField
                label={t("Ссылка")}
                placeholder="https://…"
                value={linkUrl}
                onChange={(e) => {
                  setLinkUrl(e.target.value);
                  setLinkError("");
                }}
                error={!!linkError}
                helperText={linkError}
                slotProps={{ htmlInput: { inputMode: "url", autoCapitalize: "none" } }}
                fullWidth
              />
              <TextField label={t("Подпись")} value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} fullWidth />
              <Button
                variant="contained"
                fullWidth
                onClick={async () => {
                  if (!linkUrl.trim()) {
                    setLinkError(t("Укажите ссылку"));
                    return;
                  }
                  await post(`/api/v1/collections/${id}/items`, {
                    kind: "link",
                    url: linkUrl.trim(),
                    title: linkTitle.trim(),
                  });
                  setAddOpen(false);
                  setLinkUrl("");
                  setLinkTitle("");
                  invalidate();
                }}
              >
                {t("Добавить ссылку")}
              </Button>
            </Stack>
          )}

          {tab === "note" && (
            <Stack spacing={2}>
              <TextField
                label={t("Заметка")}
                multiline
                rows={3}
                value={noteText}
                onChange={(e) => {
                  setNoteText(e.target.value);
                  setNoteError("");
                }}
                error={!!noteError}
                helperText={noteError}
                fullWidth
              />
              <Button
                variant="contained"
                fullWidth
                onClick={async () => {
                  if (!noteText.trim()) {
                    setNoteError(t("Введите запись"));
                    return;
                  }
                  await post(`/api/v1/collections/${id}/items`, { kind: "note", text: noteText.trim() });
                  setAddOpen(false);
                  setNoteText("");
                  invalidate();
                }}
              >
                {t("Добавить заметку")}
              </Button>
            </Stack>
          )}
        </Stack>
      </ResponsiveSheet>

      {/* Редактировать идею */}
      <ResponsiveSheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={t("Редактировать идею")}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={!editName.trim()}
            onClick={async () => {
              await patch(`/api/v1/collections/${id}`, {
                name: editName.trim(),
                description: editDesc.trim(),
              });
              setEditOpen(false);
              invalidate();
              toast(t("Идея обновлена"));
            }}
          >
            {t("Сохранить")}
          </Button>
        }
      >
        <Stack spacing={2}>
          <TextField label={t("Название")} value={editName} onChange={(e) => setEditName(e.target.value)} fullWidth />
          <TextField
            label={t("Описание")}
            multiline
            rows={3}
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
            fullWidth
          />
        </Stack>
      </ResponsiveSheet>

      {pinterestOpen && (
        <PinterestBoardsSheet
          open
          onClose={() => setPinterestOpen(false)}
          onOpenCollection={(cid) => void navigate({ to: "/collections/$id", params: { id: cid } })}
        />
      )}

      {selection.picked && (
        <SelectionBar
          count={pickedItems.length}
          onCancel={() => selection.setPicked(null)}
          onMove={() => setMoveTarget(pickedItems)}
        />
      )}
      {moveTarget && (
        <MoveIdeaItemSheet
          items={moveTarget}
          onClose={() => setMoveTarget(null)}
          onMoved={() => selection.setPicked(null)}
        />
      )}

      {lightboxIdx !== null && mediaItems.length > 0 && (() => {
        const safeLightboxIdx = Math.min(lightboxIdx, mediaItems.length - 1);
        const currentMedia = mediaItems[safeLightboxIdx];
        const pinLink =
          currentMedia.url || c.pinterest_link_id
            ? resolvePinterestItemLink(currentMedia.url, c.pinterest_url)
            : null;
        return (
          <Lightbox
            images={detailLightboxImages}
            index={safeLightboxIdx}
            onClose={() => setLightboxIdx(null)}
            onIndex={setLightboxIdx}
          >
            <Stack spacing={1.25} alignItems="center" sx={{ width: "100%", maxWidth: 640 }}>
              {currentMedia.title && (
                <Typography
                  variant="body2"
                  sx={{
                    color: "rgba(255,255,255,0.85)",
                    textAlign: "center",
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {currentMedia.title}
                </Typography>
              )}
              <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap>
                {pinLink && (
                  <Button
                    variant="outlined"
                    startIcon={<OpenInNewIcon fontSize="small" />}
                    onClick={() => openExternal(pinLink.url)}
                    sx={{
                      color: "#fff",
                      borderColor: "rgba(255,255,255,0.45)",
                      "&:hover": {
                        borderColor: "#fff",
                        bgcolor: "rgba(255,255,255,0.08)",
                      },
                    }}
                  >
                    {t(pinLink.label)}
                  </Button>
                )}
                <Button
                  variant="outlined"
                  startIcon={<DriveFileMoveOutlinedIcon fontSize="small" />}
                  onClick={() => {
                    setLightboxIdx(null);
                    setMoveTarget([{ id: String(currentMedia.id), collectionId: id }]);
                  }}
                  sx={{
                    color: "#fff",
                    bgcolor: "rgba(255,255,255,0.16)",
                    "&:hover": { bgcolor: "rgba(255,255,255,0.24)" },
                  }}
                >
                  {t("Перенести")}
                </Button>
                <Button
                  variant="contained"
                  disabled={creatingItemId === currentMedia.id}
                  startIcon={<ContentCutOutlinedIcon fontSize="small" />}
                  onClick={() => {
                    const targetId = String(currentMedia.id);
                    setLightboxIdx(null);
                    void createProjectFromItem(targetId);
                  }}
                >
                  {t("Создать изделие")}
                </Button>
              </Stack>
            </Stack>
          </Lightbox>
        );
      })()}

      {!selection.picked && (
        <MobileBottomBar>
          {c.pinterest_link_id ? (
            <Button
              variant="outlined"
              disabled={syncingPinterest || Boolean(c.pinterest_syncing)}
              startIcon={c.pinterest_syncing ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
              onClick={() => void syncLinkedBoard()}
              sx={{ flex: 1, minHeight: 46, whiteSpace: "nowrap" }}
            >
              {syncingPinterest || c.pinterest_syncing ? t("Синхронизация…") : t("Синхронизировать")}
            </Button>
          ) : (
            <Button
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={() => setAddOpen(true)}
              sx={{ flex: 1, minHeight: 46, whiteSpace: "nowrap" }}
            >
              {t("Элемент")}
            </Button>
          )}
          <Button
            variant="contained"
            disabled={creatingProject}
            onClick={async () => {
              if (creatingProjectRef.current) return;
              creatingProjectRef.current = true;
              setCreatingProject(true);
              try {
                const p = await post<AnyRec>(`/api/v1/collections/${id}/to-project`, {});
                qc.invalidateQueries({ queryKey: ["projects"] });
                toast(t("Изделие создано из идеи"));
                void navigate({ to: "/projects/$id", params: { id: p.id } });
              } finally {
                creatingProjectRef.current = false;
                setCreatingProject(false);
              }
            }}
            sx={{ flex: 1.25, minHeight: 46, whiteSpace: "nowrap" }}
          >
            {creatingProject ? t("Сохранение…") : t("Создать изделие")}
          </Button>
        </MobileBottomBar>
      )}
    </Stack>
  );
}

export function CollectionDetailRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <CollectionDetailPage id={id} />;
}
