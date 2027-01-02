import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import CloseIcon from "@mui/icons-material/Close";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import LayersOutlinedIcon from "@mui/icons-material/LayersOutlined";
import PauseIcon from "@mui/icons-material/Pause";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import StopIcon from "@mui/icons-material/Stop";
import SyncIcon from "@mui/icons-material/Sync";
import SyncProblemOutlinedIcon from "@mui/icons-material/SyncProblemOutlined";
import WifiOffIcon from "@mui/icons-material/WifiOff";
import Alert from "@mui/material/Alert";
import AppBar from "@mui/material/AppBar";
import Badge from "@mui/material/Badge";
import BottomNavigation from "@mui/material/BottomNavigation";
import BottomNavigationAction from "@mui/material/BottomNavigationAction";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Container from "@mui/material/Container";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import IconButton from "@mui/material/IconButton";
import InputLabel from "@mui/material/InputLabel";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Popover from "@mui/material/Popover";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import Toolbar from "@mui/material/Toolbar";
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../lib/i18n";
import { lazyNow } from "../lib/lazyNow";

import { prefetchRoute, scheduleIdlePrefetch } from "../app/router";
import { sessionElapsed, useActiveSession, useNowTicking } from "../features/timer/useTimer";
import { del, get, type AnyRec } from "../lib/api";
import { coalesceBootstrap } from "../lib/bootstrap";
import { setCurrency } from "../lib/currency";
import { clock } from "../lib/format";
import { toast, toastError, useIsStaff, useMe, useStages } from "../lib/hooks";
import {
  listQueuedMutations,
  pendingMutationsCount,
  removeQueuedMutation,
  syncMutationQueue,
  type QueuedMutation,
} from "../lib/offline";
import { useKeepAwake, useWakeLock } from "../lib/wakeLock";
import { haptic } from "../platform";
import { useAppTheme, type ThemeMode } from "../theme/ThemeProvider";
import { Logo } from "./Logo";
import { PullToRefresh } from "./PullToRefresh";
import { ResponsiveSheet } from "./ResponsiveSheet";
import { CelebrateHost } from "./CelebrateHost";
import { PageEnter } from "./PageEnter";
import { ToastHost } from "./ToastHost";
import { UploadProgressHost } from "./UploadProgressHost";

const OnboardingDialog = lazyNow(() => import("./OnboardingDialog").then((m) => m.OnboardingDialog));

const RAIL_WIDTH = 88;

function LiveSessionClock({ session, compact = false }: { session: AnyRec; compact?: boolean }) {
  const now = useNowTicking(session.status === "running");
  const text = clock(sessionElapsed(session, now));
  return <>{compact ? text.replace(/^00:/, "") : text}</>;
}

function LongSessionNotice({ session }: { session: AnyRec }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const now = useNowTicking(session.status === "running");
  const hours = Math.floor(sessionElapsed(session, now) / 3600);
  return (
    <Typography
      variant="caption"
      sx={{
        color: theme.md3.onWarningContainer,
        bgcolor: theme.md3.warningContainer,
        px: 1.25,
        py: 0.75,
        borderRadius: "12px",
      }}
    >
      {t("timer.longRunning", { hours })}
    </Typography>
  );
}

export function AppShell() {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const { setMode } = useAppTheme();
  const me = useMe();
  const staff = useIsStaff();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const locationSearch = useRouterState({ select: (s) => s.location.search as { tab?: string } });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr || "" });
  const { session, act, localPending } = useActiveSession();
  const keepAwake = useKeepAwake();
  useWakeLock(keepAwake && session?.status === "running");

  const [online, setOnline] = useState(navigator.onLine);
  const [queueCount, setQueueCount] = useState<{ total: number; conflicts: number }>({ total: 0, conflicts: 0 });
  const [queueSheetOpen, setQueueSheetOpen] = useState(false);
  const [queueItems, setQueueItems] = useState<QueuedMutation[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [timerPopoverAnchor, setTimerPopoverAnchor] = useState<null | HTMLElement>(null);
  const [timerSheetOpen, setTimerSheetOpen] = useState(false);
  const [timerProjectId, setTimerProjectId] = useState("");
  const [timerStageId, setTimerStageId] = useState("");
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const autoOnboardingShown = useRef(false);
  const [removingDemo, setRemovingDemo] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<unknown> } | null>(null);
  const [installVisible, setInstallVisible] = useState(false);

  const stages = useStages(!staff && (timerSheetOpen || !!session));

  useEffect(() => {
    if (!me.data) return;
    scheduleIdlePrefetch();
    if (!autoOnboardingShown.current && me.data.settings?.onboarding_done === false) {
      autoOnboardingShown.current = true;
      setOnboardingOpen(true);
    }
  }, [me.data]);

  useEffect(() => {
    setCurrency(me.data?.settings?.currency);
  }, [me.data?.settings?.currency]);

  useEffect(() => {
    const mode = me.data?.settings?.theme as ThemeMode | undefined;
    if (mode === "light" || mode === "dark" || mode === "system") {
      setMode(mode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data?.settings?.theme]);

  const refreshQueue = useCallback(async () => {
    const counts = await pendingMutationsCount();
    setQueueCount(counts);
    if (queueSheetOpen) {
      setQueueItems(await listQueuedMutations());
    }
  }, [queueSheetOpen]);

  const runQueueSync = useCallback(
    async (includeConflicts = false) => {
      setSyncingQueue(true);
      try {
        const res = await syncMutationQueue(includeConflicts);
        if (res.synced > 0) {
          await qc.invalidateQueries();
          toast(t("queue.syncedToast", { count: res.synced }));
        }
        if (res.conflicts > 0) {
          toast(t("queue.conflictsToast", { count: res.conflicts }), "error");
        }
      } finally {
        setSyncingQueue(false);
        await refreshQueue();
      }
    },
    [qc, refreshQueue, t],
  );

  const myId = me.data?.id;
  useEffect(() => {
    if (!myId) return;
    void refreshQueue();
    if (navigator.onLine) {
      void pendingMutationsCount().then((c) => {
        if (c.total > c.conflicts) void runQueueSync(false);
      });
    }
  }, [refreshQueue, runQueueSync, myId]);

  useEffect(() => {
    if (queueSheetOpen) {
      void listQueuedMutations().then(setQueueItems);
    }
  }, [queueSheetOpen]);

  useEffect(() => {
    const on = () => {
      setOnline(true);
      void runQueueSync(false);
    };
    const off = () => setOnline(false);
    const onQueueChange = () => void refreshQueue();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshQueue();
        if (navigator.onLine) void runQueueSync(false);
      }
    };
    const onShowOnboarding = () => setOnboardingOpen(true);
    const onOpenTimer = () => setTimerSheetOpen(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("swatch-offline-queue-change", onQueueChange);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("swatch-show-onboarding", onShowOnboarding);
    window.addEventListener("swatch-open-timer", onOpenTimer);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("swatch-offline-queue-change", onQueueChange);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("swatch-show-onboarding", onShowOnboarding);
      window.removeEventListener("swatch-open-timer", onOpenTimer);
    };
  }, [refreshQueue, runQueueSync]);

  useEffect(() => {
    try {
      if (window.matchMedia("(display-mode: standalone)").matches) return;
      if (localStorage.getItem("swatch-install-dismissed")) return;
      const handler = (e: Event) => {
        e.preventDefault();
        setInstallPrompt(e as unknown as { prompt: () => Promise<void>; userChoice: Promise<unknown> });
        setInstallVisible(true);
      };
      window.addEventListener("beforeinstallprompt", handler);
      return () => window.removeEventListener("beforeinstallprompt", handler);
    } catch {
      /* noop */
    }
  }, []);

  const timerProjectsQuery = useQuery({
    queryKey: ["timer-picker-projects"],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=100"),
    enabled: timerSheetOpen,
  });

  const pickableProjects = useMemo(
    () =>
      ((timerProjectsQuery.data?.items || []) as AnyRec[]).filter(
        (p) => !["completed", "cancelled", "archived"].includes(p.status),
      ),
    [timerProjectsQuery.data],
  );

  // Защита от залипшего timerProjectId после завершения/архивации изделия
  const effectiveProjectId = useMemo(() => {
    if (timerProjectId && pickableProjects.some((p) => p.id === timerProjectId)) return timerProjectId;
    return pickableProjects.find((p) => p.status === "in_progress")?.id || pickableProjects[0]?.id || "";
  }, [timerProjectId, pickableProjects]);

  const onboardMaterials = useQuery({
    queryKey: ["onboarding-materials"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=1"),
    enabled: !!me.data && !staff && installVisible,
  });

  const ordersSummary = useQuery({
    queryKey: ["orders", "summary"],
    queryFn: () =>
      coalesceBootstrap(
        (d) => d.orders_summary,
        () => get<{ active: number; overdue: number }>("/api/v1/orders/summary"),
      ),
    enabled: !!me.data,
    staleTime: 60_000,
  });

  const activeOrdersCount = ordersSummary.data?.active ?? 0;
  const overdueOrdersCount = ordersSummary.data?.overdue ?? 0;
  const showOrdersNav = me.data?.settings?.work_mode !== "self" || activeOrdersCount > 0;
  const demoIds = (me.data?.settings?.demo_ids || null) as { project_id?: string; material_id?: string } | null;

  const handleRemoveDemo = async () => {
    setRemovingDemo(true);
    try {
      await del("/api/v1/onboarding/demo");
      await qc.invalidateQueries();
      toast(t("onboarding.demoRemoved"), "success");
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      setRemovingDemo(false);
    }
  };

  const navValue = useMemo(() => {
    if (pathname === "/" || pathname.startsWith("/materials")) return "materials";
    if (pathname.startsWith("/collections")) return "collections";
    if (
      pathname === "/projects" &&
      (locationSearch?.tab === "orders" || new URLSearchParams(searchStr).get("tab") === "orders")
    ) {
      return "orders";
    }
    if (pathname.startsWith("/projects")) return "projects";
    if (pathname.startsWith("/profile")) return "profile";
    return "materials";
  }, [pathname, locationSearch?.tab, searchStr]);

  const [pressedTab, setPressedTab] = useState<string | null>(null);
  const tabValue = pressedTab ?? navValue;

  const isDetailRoute = /^\/(materials|collections|projects)\/[^/]+/.test(pathname);

  const pauseOrResume = async () => {
    if (!session) return;
    haptic("light");
    try {
      if (session.status === "running") {
        await act(
          "pause",
          { session_id: session.id },
          { ...session, status: "paused", started_at: null, accumulated_seconds: sessionElapsed(session, Date.now()) },
        );
      } else {
        await act(
          "resume",
          { session_id: session.id },
          { ...session, status: "running", started_at: new Date().toISOString() },
        );
      }
      if (!navigator.onLine) {
        toast(t("timer.savedOffline"), "info");
      }
    } catch (e) {
      toastError(e, t("timer.actionFailed"));
    }
  };

  const stopSession = async () => {
    if (!session) return;
    haptic("medium");
    try {
      await act("complete", { session_id: session.id }, null);
      setTimerPopoverAnchor(null);
      if (!navigator.onLine) {
        toast(t("timer.savedOffline"), "info");
      } else {
        toast(t("timer.sessionFinished"));
      }
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };

  // На странице самого изделия плашки нет, там кнопки таймера внизу
  const timerPill = !isDesktop && session && pathname !== `/projects/${session.project_id}`;
  // 12 px над плашкой таймера, панелью кнопок или нижним меню
  const toastOffset = timerPill ? 156 : isDetailRoute ? 80 : 88;

  const startTimer = async () => {
    const project = pickableProjects.find((p) => p.id === effectiveProjectId);
    if (!project) return;
    haptic("light");
    const localId = crypto.randomUUID();
    const stageName = (stages.data || []).find((s: AnyRec) => s.id === timerStageId)?.name || "";
    try {
      await act(
        "start",
        { project_id: project.id, stage_id: timerStageId || null, __local_id: localId },
        {
          id: localId,
          project_id: project.id,
          project_name: project.name,
          status: "running",
          accumulated_seconds: 0,
          started_at: new Date().toISOString(),
          stage_name: stageName,
          hourly_rate: project.hourly_rate ?? null,
        },
      );
      setTimerSheetOpen(false);
      setTimerStageId("");
      toast(!navigator.onLine ? t("timer.savedOffline") : t("timer.started", { name: project.name }), !navigator.onLine ? "info" : "success");
    } catch (e) {
      toastError(e, t("timer.startFailed"));
    }
  };

  const allDestinations: { value: string; label: string; icon: React.ReactNode; to: string; search?: Record<string, string>; badge?: number }[] = [
    { value: "materials", label: t("nav.materials"), icon: <LayersOutlinedIcon />, to: "/" },
    { value: "collections", label: t("nav.collections"), icon: <FolderOutlinedIcon />, to: "/collections" },
    { value: "projects", label: t("nav.projects"), icon: <ContentCutOutlinedIcon />, to: "/projects", search: { tab: "projects" } },
    ...(showOrdersNav
      ? [
          {
            value: "orders",
            label: t("orders.title"),
            icon: <ReceiptLongOutlinedIcon />,
            to: "/projects",
            search: { tab: "orders" },
            badge: overdueOrdersCount > 0 ? overdueOrdersCount : undefined,
          },
        ]
      : []),
    { value: "profile", label: t("nav.profile"), icon: <PersonOutlineIcon />, to: "/profile" },
  ];
  const railDestinations = staff ? allDestinations.filter((d) => ["orders", "profile"].includes(d.value)) : allDestinations;

  // На телефоне верхняя полоса нужна только для состояния сети и очереди: название экрана и так есть на странице
  const showTopBar = isDesktop || (!isDetailRoute && (!online || queueCount.total > 0));

  const mobileBottomReserve = isDetailRoute
    ? session && pathname !== `/projects/${session.project_id}`
      ? 168
      : 112
    : session
      ? 152
      : 96;

  return (
    <Box sx={{ display: "flex", minHeight: "100dvh", bgcolor: theme.palette.background.default }}>
      {/* Десктоп: левый MD3 Navigation Rail */}
      {isDesktop && (
        <Box
          component="nav"
          aria-label={t("nav.mainAria")}
          sx={{
            position: "fixed",
            left: 0,
            top: 0,
            bottom: 0,
            width: RAIL_WIDTH,
            zIndex: 1200,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            py: 2.5,
            gap: 2,
            bgcolor: theme.palette.background.paper,
            borderRight: `1px solid ${theme.md3.outlineVariant}`,
          }}
        >
          <Stack spacing={1} sx={{ width: "100%", px: 1 }}>
            {railDestinations.map((dest) => {
              const active = navValue === dest.value;
              return (
                <Box
                  key={dest.value}
                  component="button"
                  type="button"
                  title={
                    dest.value === "orders" && overdueOrdersCount > 0
                      ? `${t("orders.title")} — ${t("orders.overdue")}: ${overdueOrdersCount}`
                      : undefined
                  }
                  aria-label={
                    dest.value === "orders" && overdueOrdersCount > 0
                      ? `${t("orders.title")}, ${t("orders.overdue")}: ${overdueOrdersCount}`
                      : undefined
                  }
                  aria-current={active ? "page" : undefined}
                  onMouseEnter={() => prefetchRoute(dest.value === "orders" ? "/orders" : dest.to)}
                  onTouchStart={() => prefetchRoute(dest.value === "orders" ? "/orders" : dest.to)}
                  onClick={() => void navigate({ to: dest.to as never, ...(dest.search ? { search: dest.search as never } : {}) })}
                  sx={{
                    width: "100%",
                    border: 0,
                    bgcolor: "transparent",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 0.5,
                    py: 0.75,
                    color: active ? theme.md3.onSurface : theme.md3.onSurfaceVariant,
                    "&:focus-visible": {
                      outline: `2px solid ${theme.palette.primary.main}`,
                      outlineOffset: -2,
                      borderRadius: "12px",
                    },
                    "&:hover .rail-pill": {
                      bgcolor: active ? theme.md3.primaryContainer : theme.md3.surfaceContainer,
                    },
                  }}
                >
                  <Box
                    className="rail-pill"
                    sx={{
                      width: 56,
                      height: 32,
                      borderRadius: 999,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      bgcolor: active ? theme.md3.primaryContainer : "transparent",
                      color: active ? theme.md3.onPrimaryContainer : "inherit",
                      transition: "background-color var(--sw-fast) ease",
                    }}
                  >
                    {dest.badge ? (
                      <Badge badgeContent={dest.badge} color={overdueOrdersCount > 0 ? "error" : "primary"}>
                        {dest.icon}
                      </Badge>
                    ) : (
                      dest.icon
                    )}
                  </Box>
                  <Typography
                    variant="caption"
                    sx={{ fontWeight: active ? 600 : 500, lineHeight: 1.2 }}
                  >
                    {dest.label}
                  </Typography>
                </Box>
              );
            })}
          </Stack>
        </Box>
      )}

      {/* Основная область */}
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          pl: isDesktop ? `${RAIL_WIDTH}px` : 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {!isDesktop && isDetailRoute && !online && (
          <Box
            role="status"
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 0.75,
              px: 2,
              pt: "env(safe-area-inset-top)",
              minHeight: 32,
              bgcolor: theme.md3.warningContainer,
              color: theme.md3.onWarningContainer,
              fontSize: "0.75rem",
              fontWeight: 500,
            }}
          >
            <WifiOffIcon sx={{ fontSize: 16 }} />
            <span>{t("Нет сети")}</span>
          </Box>
        )}

        {showTopBar && (
        <AppBar position="sticky">
          <Toolbar
            sx={{
              minHeight: { xs: 44, md: 64 },
              px: { xs: 2, md: 3 },
              gap: 1.5,
              pt: "env(safe-area-inset-top)",
            }}
          >
            {isDesktop && (
              <Typography variant="h4" component="span" sx={{ fontWeight: 600, color: theme.md3.onSurface }}>
                {(me.data?.display_name || "").trim() || t("brand.name")}
              </Typography>
            )}

            {!online && (
              <Chip
                size="small"
                icon={<WifiOffIcon />}
                label={isDesktop && localPending ? `${t("Нет сети")} — ${t("timer.offlineSuffix")}` : t("Нет сети")}
                sx={{
                  bgcolor: theme.md3.warningContainer,
                  color: theme.md3.onWarningContainer,
                  flexShrink: 0,
                }}
              />
            )}

            {queueCount.total > 0 && (
              <Chip
                clickable
                size="small"
                icon={queueCount.conflicts > 0 ? <SyncProblemOutlinedIcon /> : <SyncIcon />}
                label={
                  queueCount.conflicts > 0
                    ? t("queue.conflictChip", { count: queueCount.conflicts })
                    : t("queue.pendingChip", { count: queueCount.total })
                }
                onClick={() => setQueueSheetOpen(true)}
                sx={{
                  bgcolor: queueCount.conflicts > 0 ? theme.md3.errorContainer : theme.md3.warningContainer,
                  color: queueCount.conflicts > 0 ? theme.md3.onErrorContainer : theme.md3.onWarningContainer,
                  fontWeight: 500,
                  flexShrink: 0,
                }}
              />
            )}

            <Box sx={{ flex: 1 }} />

            {isDesktop && !staff && (
              <Button
                variant={session ? "contained" : "outlined"}
                size="small"
                startIcon={session?.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                onClick={(e) => {
                  if (!session) setTimerSheetOpen(true);
                  else setTimerPopoverAnchor(e.currentTarget);
                }}
                sx={
                  session
                    ? {
                        bgcolor: theme.md3.primaryContainer,
                        color: theme.md3.onPrimaryContainer,
                        "&:hover": { bgcolor: theme.md3.primaryContainer },
                      }
                    : undefined
                }
              >
                <span className={session ? "tabular-nums" : undefined}>
                  {session ? <LiveSessionClock session={session} compact /> : t("nav.timer")}
                </span>
              </Button>
            )}
          </Toolbar>
        </AppBar>
        )}

        {/* Popover таймера на десктопе — никаких плавающих полос поверх карточек! */}
        <Popover
          open={Boolean(timerPopoverAnchor) && !!session}
          anchorEl={timerPopoverAnchor}
          onClose={() => setTimerPopoverAnchor(null)}
          anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
          transformOrigin={{ vertical: "top", horizontal: "right" }}
          PaperProps={{ sx: { width: 320, p: 2, borderRadius: "16px", mt: 1, border: `1px solid ${theme.md3.outlineVariant}` } }}
        >
          {session && (
            <Stack spacing={1.5}>
              <Box
                onClick={() => {
                  setTimerPopoverAnchor(null);
                  void navigate({ to: "/projects/$id", params: { id: session.project_id } });
                }}
                sx={{ cursor: "pointer" }}
              >
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
                  {session.project_name || t("timer.activeSessionFallback")}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t(session.stage_name || "") || t("timer.workNoStage")}
                  {localPending ? ` — ${t("timer.offlineSuffix")}` : ""}
                </Typography>
              </Box>
              <Typography variant="h2" className="tabular-nums">
                <LiveSessionClock session={session} />
              </Typography>
              {session.is_long_running && <LongSessionNotice session={session} />}
              <Divider />
              <Stack direction="row" spacing={1}>
                <Button
                  variant="contained"
                  size="small"
                  startIcon={session.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                  onClick={() => void pauseOrResume()}
                  sx={{ flex: 1, whiteSpace: "nowrap", flexShrink: 0 }}
                >
                  {session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")}
                </Button>
                <Button
                  variant="outlined"
                  color="error"
                  size="small"
                  startIcon={<StopIcon />}
                  onClick={() => void stopSession()}
                  sx={{ flex: 1, whiteSpace: "nowrap", flexShrink: 0 }}
                >
                  {t("Завершить")}
                </Button>
              </Stack>
            </Stack>
          )}
        </Popover>

        <Container
          component="main"
          maxWidth={false}
          sx={{
            flex: 1,
            pt: { xs: showTopBar || (isDetailRoute && !online) ? 1.25 : "calc(10px + env(safe-area-inset-top))", md: 3 },
            px: { xs: 2, md: 3.5 },
            pb: {
              xs: `calc(${mobileBottomReserve}px + env(safe-area-inset-bottom))`,
              md: 6,
            },
          }}
        >
          {demoIds && (
            <Paper
              sx={{
                mb: 2,
                px: 1.5,
                py: 1.25,
                borderRadius: "16px",
                bgcolor: theme.md3.primaryContainer,
                color: theme.md3.onPrimaryContainer,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 1,
              }}
            >
              <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                <AutoAwesomeOutlinedIcon fontSize="small" sx={{ flexShrink: 0 }} />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {t("onboarding.demoBanner")}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                {demoIds.project_id && (
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => void navigate({ to: "/projects/$id", params: { id: demoIds.project_id! } })}
                    sx={{
                      minHeight: 36,
                      whiteSpace: "nowrap",
                      bgcolor: theme.palette.background.paper,
                      color: theme.md3.onSurface,
                      borderColor: "transparent",
                      "&:hover": { bgcolor: theme.md3.surfaceContainerLow, borderColor: "transparent" },
                    }}
                  >
                    {t("onboarding.demoOpenProject")}
                  </Button>
                )}
                <Button
                  size="small"
                  variant="text"
                  disabled={removingDemo}
                  onClick={() => void handleRemoveDemo()}
                  sx={{ minHeight: 36, whiteSpace: "nowrap", color: "inherit" }}
                >
                  {t("onboarding.demoRemove")}
                </Button>
              </Stack>
            </Paper>
          )}
          {installVisible && Number(onboardMaterials.data?.total || 0) > 0 && installPrompt && (
            <Paper
              sx={{
                mb: 2,
                p: 2,
                borderRadius: "16px",
                border: `1px solid ${theme.md3.outlineVariant}`,
                display: "flex",
                alignItems: "center",
                gap: 2,
                flexWrap: "wrap",
              }}
            >
              <Logo size={64} animated="idle" />
              <Box sx={{ flex: 1, minWidth: 180 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {t("install.title")}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t("install.androidText")}
                </Typography>
              </Box>
              <Button
                variant="contained"
                size="small"
                onClick={async () => {
                  try {
                    await installPrompt.prompt();
                    await installPrompt.userChoice;
                  } catch {
                    /* noop */
                  }
                  setInstallVisible(false);
                  try {
                    localStorage.setItem("swatch-install-dismissed", "1");
                  } catch {
                    /* noop */
                  }
                }}
              >
                {t("install.install")}
              </Button>
              <IconButton
                size="small"
                aria-label={t("install.dismiss")}
                onClick={() => {
                  setInstallVisible(false);
                  try {
                    localStorage.setItem("swatch-install-dismissed", "1");
                  } catch {
                    /* noop */
                  }
                }}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </Paper>
          )}
          <PullToRefresh enabled={!isDesktop && !isDetailRoute} onRefresh={() => qc.invalidateQueries()}>
            <PageEnter>
              <Outlet />
            </PageEnter>
          </PullToRefresh>
        </Container>
      </Box>

      {/* Мобильная плашка активного таймера */}
      {timerPill && (
        <Paper
          className="hide-on-keyboard sw-rise"
          role="status"
          aria-label={t("timer.activeLabel")}
          elevation={3}
          sx={{
            position: "fixed",
            left: 12,
            right: 12,
            bottom: "calc(84px + env(safe-area-inset-bottom))",
            zIndex: 1150,
            borderRadius: 999,
            px: 1.5,
            py: 0.75,
            bgcolor: theme.md3.onSurface,
            color: theme.palette.background.paper,
            display: "flex",
            alignItems: "center",
            gap: 1,
          }}
        >
          <Box
            component="button"
            type="button"
            onClick={() => void navigate({ to: "/projects/$id", params: { id: session.project_id } })}
            sx={{
              flex: 1,
              minWidth: 0,
              border: 0,
              bgcolor: "transparent",
              color: "inherit",
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              textAlign: "left",
              cursor: "pointer",
              p: 0.5,
            }}
          >
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                {session.project_name || t("timer.activeSessionFallback")}
              </Typography>
              <Typography variant="caption" sx={{ opacity: 0.75, display: "block" }} noWrap>
                {t(session.stage_name || "") || t("timer.workNoStage")}
                {localPending ? ` — ${t("timer.offlineSuffix")}` : ""}
              </Typography>
            </Box>
            <Typography variant="subtitle1" className="tabular-nums" sx={{ fontWeight: 600, flexShrink: 0 }}>
              <LiveSessionClock session={session} />
            </Typography>
          </Box>
          <IconButton
            aria-label={session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")}
            onClick={() => void pauseOrResume()}
            size="small"
            sx={{
              bgcolor: theme.palette.background.paper,
              color: theme.md3.onSurface,
              "&:hover": { bgcolor: theme.md3.surfaceContainerHigh },
            }}
          >
            {session.status === "running" ? <PauseIcon fontSize="small" /> : <PlayArrowIcon fontSize="small" />}
          </IconButton>
          <IconButton
            aria-label={t("timer.stopSession")}
            onClick={() => void stopSession()}
            size="small"
            sx={{
              color: theme.palette.background.paper,
              border: `1px solid ${alpha(theme.palette.background.paper, 0.35)}`,
            }}
          >
            <StopIcon fontSize="small" />
          </IconButton>
        </Paper>
      )}

      {/* Мобильная MD3 Bottom Navigation (скрыта на детальных экранах, где свой нижний бар действий) */}
      {!isDesktop && !isDetailRoute && (
        <Box
          component="nav"
          className="hide-on-keyboard"
          aria-label={t("nav.mainMobileAria")}
          sx={{
            position: "fixed",
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 1160,
            pb: "env(safe-area-inset-bottom)",
            bgcolor: theme.palette.background.paper,
          }}
        >
          <BottomNavigation
            showLabels
            value={tabValue}
            onChange={(_e, next) => {
              // Сначала кадр с новой подсветкой, потом страница: иначе нажатие видно только вместе с ней
              setPressedTab(next);
              requestAnimationFrame(() =>
                window.setTimeout(() => {
                  const dest = railDestinations.find((d) => d.value === next);
                  if (!dest) return;
                  const go = navigate({ to: dest.to as never, ...(dest.search ? { search: dest.search as never } : {}) });
                  void go.finally(() => setPressedTab((tab) => (tab === next ? null : tab)));
                }),
              );
            }}
          >
            {railDestinations.map((dest) => {
              const prefetch = () => prefetchRoute(dest.value === "orders" ? "/orders" : dest.to);
              return (
                <BottomNavigationAction
                  key={dest.value}
                  value={dest.value}
                  label={dest.label}
                  centerRipple
                  onMouseEnter={prefetch}
                  onTouchStart={prefetch}
                  icon={
                    <Box className="nav-pill">
                      <Badge badgeContent={dest.badge} color="error">
                        {dest.icon}
                      </Badge>
                    </Box>
                  }
                />
              );
            })}
          </BottomNavigation>
        </Box>
      )}

      {/* Шит выбора изделия для центрального таймера */}
      {timerSheetOpen && (
      <ResponsiveSheet
        open
        onClose={() => setTimerSheetOpen(false)}
        title={t("timer.sheetTitle")}
        maxWidth="xs"
        footer={
          pickableProjects.length > 0 ? (
            <Button
              variant="contained"
              fullWidth
              startIcon={<PlayArrowIcon />}
              disabled={!effectiveProjectId}
              onClick={() => void startTimer()}
            >
              {t("timer.startWork")}
            </Button>
          ) : undefined
        }
      >
        <Stack spacing={2} data-draft="off">
          <Typography variant="body2" color="text.secondary">
            {t("timer.sheetHint")}
          </Typography>
          {pickableProjects.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("timer.noActiveProjects")}
            </Typography>
          ) : (
            <>
              <FormControl fullWidth>
                <InputLabel id="timer-project-label">{t("timer.project")}</InputLabel>
                <Select
                  labelId="timer-project-label"
                  label={t("timer.project")}
                  value={effectiveProjectId}
                  onChange={(e) => setTimerProjectId(String(e.target.value))}
                >
                  {pickableProjects.map((p) => (
                    <MenuItem key={p.id} value={p.id}>
                      {p.name}
                      {p.status === "in_progress" ? ` — ${t("timer.inWork")}` : ""}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl fullWidth>
                <InputLabel id="timer-stage-label">{t("timer.stageOptional")}</InputLabel>
                <Select
                  labelId="timer-stage-label"
                  label={t("timer.stageOptional")}
                  value={timerStageId}
                  onChange={(e) => setTimerStageId(String(e.target.value))}
                >
                  <MenuItem value="">{t("timer.stageNone")}</MenuItem>
                  {(stages.data || []).map((s: AnyRec) => (
                    <MenuItem key={s.id} value={s.id}>
                      {t(s.name)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </>
          )}
        </Stack>
      </ResponsiveSheet>
      )}

      {queueSheetOpen && (
      <ResponsiveSheet
        open
        onClose={() => setQueueSheetOpen(false)}
        title={t("queue.title")}
        maxWidth="sm"
        footer={
          queueItems.length > 0 ? (
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
              <Button variant="outlined" onClick={() => setQueueSheetOpen(false)}>
                {t("common.close")}
              </Button>
              <Button
                variant="contained"
                startIcon={<SyncIcon />}
                disabled={syncingQueue}
                onClick={() => void runQueueSync(true)}
              >
                {syncingQueue ? t("queue.syncing") : t("queue.retryNow")}
              </Button>
            </Stack>
          ) : undefined
        }
      >
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            {t("queue.subtitle")}
          </Typography>
          {queueItems.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("queue.empty")}
            </Typography>
          ) : (
            <List disablePadding>
              {queueItems.map((item, idx) => (
                <ListItem
                  key={item.id}
                  disableGutters
                  divider={idx < queueItems.length - 1}
                  sx={{ flexDirection: "column", alignItems: "stretch", gap: 0.75, py: 1.25 }}
                >
                  <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
                    <ListItemText
                      sx={{ m: 0 }}
                      primary={item.label}
                      secondary={new Date(item.created_at).toLocaleString()}
                    />
                    <Chip
                      size="small"
                      label={item.status === "conflict" ? t("queue.statusConflict") : t("queue.statusPending")}
                      sx={{
                        bgcolor: item.status === "conflict" ? theme.md3.errorContainer : theme.md3.surfaceContainerHigh,
                        color: item.status === "conflict" ? theme.md3.onErrorContainer : theme.md3.onSurfaceVariant,
                        flexShrink: 0,
                      }}
                    />
                  </Stack>
                  {item.errorMessage && (
                    <Alert severity="error" sx={{ py: 0.25 }}>
                      {item.errorMessage}
                    </Alert>
                  )}
                  <Stack direction="row" justifyContent="flex-end">
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      onClick={async () => {
                        await removeQueuedMutation(item.id);
                        await refreshQueue();
                      }}
                    >
                      {t("common.delete")}
                    </Button>
                  </Stack>
                </ListItem>
              ))}
            </List>
          )}
        </Stack>
      </ResponsiveSheet>
      )}

      {onboardingOpen && (
      <OnboardingDialog
        open
        onClose={() => setOnboardingOpen(false)}
        onOpenTimer={() => setTimerSheetOpen(true)}
      />
      )}

      <UploadProgressHost bottomOffset={toastOffset} />
      <ToastHost bottomOffset={toastOffset} />
      <CelebrateHost />
    </Box>
  );
}
