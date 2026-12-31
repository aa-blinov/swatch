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
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "../lib/i18n";

import { prefetchRoute, scheduleIdlePrefetch } from "../app/router";
import { sessionElapsed, useActiveSession, useNowTicking } from "../features/timer/useTimer";
import { get, type AnyRec } from "../lib/api";
import { setCurrency } from "../lib/currency";
import { clock } from "../lib/format";
import { toast, toastError, useMe, useStages } from "../lib/hooks";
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
import { OnboardingDialog } from "./OnboardingDialog";
import { PullToRefresh } from "./PullToRefresh";
import { ResponsiveSheet } from "./ResponsiveSheet";
import { ToastHost } from "./ToastHost";
import { UploadProgressHost } from "./UploadProgressHost";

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
        borderRadius: 2,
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
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<unknown> } | null>(null);
  const [installVisible, setInstallVisible] = useState(false);

  const stages = useStages(timerSheetOpen || !!session);

  useEffect(() => {
    if (!me.data) return;
    scheduleIdlePrefetch();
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

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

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
    if (navigator.onLine) {
      void pendingMutationsCount().then((c) => {
        if (c.total > c.conflicts) void runQueueSync(false);
      });
    }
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
    enabled: !!me.data && installVisible,
  });

  const ordersSummary = useQuery({
    queryKey: ["orders", "", "", "", "deadline"],
    queryFn: () => get<AnyRec>("/api/v1/orders?page_size=100&sort=deadline"),
    enabled: !!me.data,
    staleTime: 60_000,
  });

  const { activeOrdersCount, overdueOrdersCount } = useMemo(() => {
    const list: AnyRec[] = ordersSummary.data?.items || [];
    const active = list.filter(
      (o) => !o.archived && ["new", "confirmed", "waiting_materials", "in_work", "ready"].includes(o.status),
    );
    const overdue = active.filter((o) => {
      if (!o.deadline) return false;
      const d = new Date(o.deadline);
      d.setHours(23, 59, 59, 999);
      return d.getTime() < Date.now();
    });
    return { activeOrdersCount: active.length, overdueOrdersCount: overdue.length };
  }, [ordersSummary.data]);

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

  const railDestinations: { value: string; label: string; icon: React.ReactNode; to: string; search?: Record<string, string>; badge?: number }[] = [
    { value: "materials", label: t("nav.materials"), icon: <LayersOutlinedIcon />, to: "/" },
    { value: "collections", label: t("nav.collections"), icon: <FolderOutlinedIcon />, to: "/collections" },
    { value: "projects", label: t("nav.projects"), icon: <ContentCutOutlinedIcon />, to: "/projects", search: { tab: "projects" } },
    {
      value: "orders",
      label: t("orders.title"),
      icon: <ReceiptLongOutlinedIcon />,
      to: "/projects",
      search: { tab: "orders" },
      badge: overdueOrdersCount > 0 ? overdueOrdersCount : undefined,
    },
    { value: "profile", label: t("nav.profile"), icon: <PersonOutlineIcon />, to: "/profile" },
  ];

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
                      ? `${t("orders.title")} - ${t("orders.overdue")}: ${overdueOrdersCount}`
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
                      borderRadius: 99,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      bgcolor: active ? theme.md3.primaryContainer : "transparent",
                      color: active ? theme.md3.onPrimaryContainer : "inherit",
                      transition: "background-color 180ms ease",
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
            <WifiOffIcon sx={{ fontSize: 15 }} />
            <span>{t("Нет сети")}</span>
          </Box>
        )}

        {(isDesktop || !isDetailRoute) && (
        <AppBar position="sticky">
          <Toolbar
            sx={{
              minHeight: { xs: 56, md: 64 },
              px: { xs: 2, md: 3 },
              gap: 1.5,
              pt: "env(safe-area-inset-top)",
            }}
          >
            {!isDesktop && (
              <Box
                component="button"
                type="button"
                onClick={() => void navigate({ to: "/" })}
                aria-label={t("nav.homeAria")}
                sx={{
                  border: 0,
                  bgcolor: "transparent",
                  p: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 1.25,
                  cursor: "pointer",
                  color: "inherit",
                }}
              >
                <Stack spacing={0} sx={{ minWidth: 0, textAlign: "left" }}>
                  <Typography
                    component="span"
                    noWrap
                    sx={{ fontSize: "0.9375rem", fontWeight: 700, lineHeight: 1.15, letterSpacing: "-0.01em", whiteSpace: "nowrap" }}
                  >
                    {t("brand.shortName")}
                  </Typography>
                  <Typography
                    component="span"
                    noWrap
                    color="text.secondary"
                    sx={{ fontSize: "0.6875rem", fontWeight: 500, lineHeight: 1.15, whiteSpace: "nowrap" }}
                  >
                    {t("brand.subtitle")}
                  </Typography>
                </Stack>
              </Box>
            )}
            {isDesktop && (
              <Typography variant="h4" component="span" sx={{ fontWeight: 600, color: theme.md3.onSurface }}>
                {t("brand.name")}
              </Typography>
            )}

            {!online && (
              <Chip
                size="small"
                icon={<WifiOffIcon />}
                label={isDesktop && localPending ? `${t("Нет сети")} - ${t("timer.offlineSuffix")}` : t("Нет сети")}
                sx={{
                  bgcolor: theme.md3.warningContainer,
                  color: theme.md3.onWarningContainer,
                  ml: 1,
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
                  ml: 1,
                  flexShrink: 0,
                }}
              />
            )}

            <Box sx={{ flex: 1 }} />

            {isDesktop && (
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
          PaperProps={{ sx: { width: 300, p: 2, borderRadius: 3, mt: 1, border: `1px solid ${theme.md3.outlineVariant}` } }}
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
                  {session.stage_name || t("timer.workNoStage")}
                  {localPending ? ` - ${t("timer.offlineSuffix")}` : ""}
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
                  fullWidth
                  startIcon={session.status === "running" ? <PauseIcon /> : <PlayArrowIcon />}
                  onClick={() => void pauseOrResume()}
                >
                  {session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")}
                </Button>
                <Button
                  variant="outlined"
                  color="error"
                  size="small"
                  startIcon={<StopIcon />}
                  onClick={() => void stopSession()}
                >
                  {t("common.close")}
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
            pt: { xs: !isDesktop && isDetailRoute ? (online ? "calc(10px + env(safe-area-inset-top))" : 1.25) : 2, md: 3 },
            px: { xs: 2, md: 3.5 },
            pb: {
              xs: `calc(${mobileBottomReserve}px + env(safe-area-inset-bottom))`,
              md: 6,
            },
          }}
        >
          {installVisible && Number(onboardMaterials.data?.total || 0) > 0 && installPrompt && (
            <Paper
              sx={{
                mb: 2,
                p: 2,
                borderRadius: 3,
                border: `1px solid ${theme.md3.outlineVariant}`,
                display: "flex",
                alignItems: "center",
                gap: 2,
                flexWrap: "wrap",
              }}
            >
              <Logo size={48} animated="idle" />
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
            <Outlet />
          </PullToRefresh>
        </Container>
      </Box>

      {/* Мобильная плашка активного таймера */}
      {timerPill && (
        <Paper
          className="hide-on-keyboard"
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
                {session.stage_name || t("timer.workNoStage")}
                {localPending ? ` - ${t("timer.offlineSuffix")}` : ""}
              </Typography>
            </Box>
            <Typography variant="subtitle1" className="tabular-nums" sx={{ fontWeight: 700, flexShrink: 0 }}>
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
              border: "1px solid rgba(255,255,255,0.35)",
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
                  const go =
                    next === "materials"
                      ? navigate({ to: "/" })
                      : next === "collections"
                        ? navigate({ to: "/collections" })
                        : next === "projects"
                          ? navigate({ to: "/projects", search: { tab: "projects" } as never })
                          : next === "orders"
                            ? navigate({ to: "/projects", search: { tab: "orders" } as never })
                            : navigate({ to: "/profile" });
                  void go.finally(() => setPressedTab((tab) => (tab === next ? null : tab)));
                }),
              );
            }}
          >
            <BottomNavigationAction
              value="materials"
              label={t("nav.materials")}
              onMouseEnter={() => prefetchRoute("/")}
              onTouchStart={() => prefetchRoute("/")}
              icon={
                <Box
                  sx={{
                    width: 52,
                    height: 30,
                    borderRadius: 99,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    bgcolor: tabValue === "materials" ? theme.md3.primaryContainer : "transparent",
                    color: tabValue === "materials" ? theme.md3.onPrimaryContainer : "inherit",
                  }}
                >
                  <LayersOutlinedIcon />
                </Box>
              }
            />
            <BottomNavigationAction
              value="collections"
              label={t("nav.collections")}
              onMouseEnter={() => prefetchRoute("/collections")}
              onTouchStart={() => prefetchRoute("/collections")}
              icon={
                <Box
                  sx={{
                    width: 52,
                    height: 30,
                    borderRadius: 99,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    bgcolor: tabValue === "collections" ? theme.md3.primaryContainer : "transparent",
                    color: tabValue === "collections" ? theme.md3.onPrimaryContainer : "inherit",
                  }}
                >
                  <FolderOutlinedIcon />
                </Box>
              }
            />
            <BottomNavigationAction
              value="projects"
              label={t("nav.projects")}
              onMouseEnter={() => prefetchRoute("/projects")}
              onTouchStart={() => prefetchRoute("/projects")}
              icon={
                <Box
                  sx={{
                    width: 52,
                    height: 30,
                    borderRadius: 99,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    bgcolor: tabValue === "projects" ? theme.md3.primaryContainer : "transparent",
                    color: tabValue === "projects" ? theme.md3.onPrimaryContainer : "inherit",
                  }}
                >
                  <ContentCutOutlinedIcon />
                </Box>
              }
            />
            <BottomNavigationAction
              value="orders"
              label={t("orders.title")}
              onMouseEnter={() => prefetchRoute("/orders")}
              onTouchStart={() => prefetchRoute("/orders")}
              icon={
                <Box
                  sx={{
                    width: 52,
                    height: 30,
                    borderRadius: 99,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    bgcolor: tabValue === "orders" ? theme.md3.primaryContainer : "transparent",
                    color: tabValue === "orders" ? theme.md3.onPrimaryContainer : "inherit",
                  }}
                >
                  <Badge badgeContent={overdueOrdersCount || undefined} color="error">
                    <ReceiptLongOutlinedIcon />
                  </Badge>
                </Box>
              }
            />
            <BottomNavigationAction
              value="profile"
              label={t("nav.profile")}
              onMouseEnter={() => prefetchRoute("/profile")}
              onTouchStart={() => prefetchRoute("/profile")}
              icon={
                <Box
                  sx={{
                    width: 52,
                    height: 30,
                    borderRadius: 99,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    bgcolor: tabValue === "profile" ? theme.md3.primaryContainer : "transparent",
                    color: tabValue === "profile" ? theme.md3.onPrimaryContainer : "inherit",
                  }}
                >
                  <PersonOutlineIcon />
                </Box>
              }
            />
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
                      {p.status === "in_progress" ? ` - ${t("timer.inWork")}` : ""}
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
                      {s.name}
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
    </Box>
  );
}
