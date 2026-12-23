import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { AlertCircle, Camera, Check, CheckCircle2, ClipboardList, FolderOpen, Info, Layers, ListChecks, Pause, Play, Plus, Scissors, Share, Square, Timer, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Центральная кнопка: запуск, пауза и продолжение таймера; завершение — кнопкой «■» на плашке таймера. */

import { sessionElapsed, useActiveSession, useNowTicking } from "../features/timer/useTimer";
import { get, type AnyRec } from "../lib/api";
import { clock, setCurrency } from "../lib/format";
import { toast, toastError, useMe, useStages, type ToastKind } from "../lib/hooks";
import { Field, GhostButton, Logo, PrimaryButton, Select, Sheet, inputCls, usePresence } from "./ui";
import { useTheme } from "../lib/theme";

function NavItem({ to, icon, label, active, indicator = false }: {
  to: string; icon: React.ReactNode; label: string; active: boolean; indicator?: boolean;
}) {
  return (
    <Link to={to} aria-current={active ? "page" : undefined}
      className={`flex flex-col items-center justify-center gap-1 rounded-sm px-1 text-xs font-medium sm:flex-row sm:gap-2 sm:px-4 ${
        indicator ? "min-h-20" : "min-h-12"
      } ${active ? "text-[var(--color-ink)]" : "text-[var(--color-muted)]"}`}>
      {indicator ? (
        <span className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${active ? "bg-[var(--color-sage)]/40" : ""}`}>
          {icon}
        </span>
      ) : icon}
      <span>{label}</span>
    </Link>
  );
}

export function Layout() {
  const { t } = useTranslation();
  const me = useMe();
  useTheme(me.data?.settings?.theme);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { session, act, localPending } = useActiveSession();
  useEffect(() => { setCurrency(me.data?.settings?.currency); }, [me.data?.settings?.currency]);
  const ticking = session?.status === "running";
  const now = useNowTicking(!!ticking);
  const [addOpen, setAddOpen] = useState(false);
  const menu = usePresence(addOpen, 180);
  // На внутренних страницах (материал, идея, изделие) общий «+» не нужен: у них своё добавление
  const isDetail = /^\/(materials|collections|projects)\/[^/]+/.test(pathname);
  useEffect(() => { if (isDetail) setAddOpen(false); }, [isDetail]);
  // Экранная клавиатура: пока в фокусе текстовое поле, нижние панели скрываются
  useEffect(() => {
    const root = document.documentElement;
    const isField = (el: EventTarget | null) =>
      el instanceof HTMLElement && (el.matches("textarea, select") || (el.matches("input") && !/^(checkbox|radio|button|submit|file|range|color)$/.test((el as HTMLInputElement).type)));
    let timer: number | undefined;
    const on = (e: FocusEvent) => { if (isField(e.target) && matchMedia("(pointer: coarse)").matches) { window.clearTimeout(timer); root.dataset.kbd = "1"; } };
    const off = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { if (!isField(document.activeElement)) delete root.dataset.kbd; }, 120); };
    document.addEventListener("focusin", on);
    document.addEventListener("focusout", off);
    return () => { document.removeEventListener("focusin", on); document.removeEventListener("focusout", off); delete root.dataset.kbd; };
  }, []);
  const [online, setOnline] = useState(navigator.onLine);
  const navigate = useNavigate();
  const [toasts, setToasts] = useState<{ id: number; text: string; kind: ToastKind }[]>([]);
  const lastToast = useRef<{ message: string; kind: ToastKind; at: number } | null>(null);
  const [deferredInstall, setDeferredInstall] = useState<any>(null);
  const [installVisible, setInstallVisible] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [timerSheetOpen, setTimerSheetOpen] = useState(false);
  const [timerProjectId, setTimerProjectId] = useState("");
  const [timerStageId, setTimerStageId] = useState("");
  const stages = useStages();
  const timerProjectsQuery = useQuery({
    queryKey: ["timer-picker-projects"],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=100"),
    enabled: timerSheetOpen,
  });
  const pickableProjects = ((timerProjectsQuery.data?.items || []) as AnyRec[]).filter(
    (p) => !["completed", "cancelled", "archived"].includes(p.status),
  );
  const pickedProjectId = timerProjectId
    || pickableProjects.find((p) => p.status === "in_progress")?.id
    || pickableProjects[0]?.id
    || "";

  useEffect(() => {
    try {
      if (window.matchMedia("(display-mode: standalone)").matches) return;
      if (localStorage.getItem("swatch-install-dismissed")) return;
      const onBeforeInstall = (e: Event) => {
        e.preventDefault();
        setDeferredInstall(e);
        setInstallVisible(true);
      };
      window.addEventListener("beforeinstallprompt", onBeforeInstall);
      const ua = navigator.userAgent;
      if (/iPhone|iPad|iPod/.test(ua)) {
        setIsIos(true);
        setInstallVisible(true);
      }
      return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    } catch { /* установка недоступна */ }
  }, []);

  const dismissInstall = () => {
    setInstallVisible(false);
    try { localStorage.setItem("swatch-install-dismissed", "1"); } catch { /* noop */ }
  };

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<string | { message: string; kind: ToastKind }>).detail;
      const value = typeof detail === "string" ? { message: detail, kind: "success" as ToastKind } : detail;
      const now = Date.now();
      if (lastToast.current && lastToast.current.message === value.message
        && lastToast.current.kind === value.kind && now - lastToast.current.at < 800) return;
      lastToast.current = { message: value.message, kind: value.kind, at: now };
      const id = now + Math.random();
      setToasts((t) => [...t, { id, text: value.message, kind: value.kind }]);
      window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
    };
    window.addEventListener("swatch-toast", onToast);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("swatch-toast", onToast);
    };
  }, []);

    const elapsed = session ? sessionElapsed(session, now) : 0;
  const hasSession = !!session;
  useEffect(() => {
    document.documentElement.style.setProperty("--bottom-reserved", hasSession ? "15.5rem" : "9rem");
    return () => { document.documentElement.style.removeProperty("--bottom-reserved"); };
  }, [hasSession]);

  const pauseOrResume = async () => {
    if (!session) return;
    try {
      if (session.status === "running") {
        await act("pause", { session_id: session.id }, { ...session, status: "paused", started_at: null, accumulated_seconds: elapsed });
      } else {
        await act("resume", { session_id: session.id }, { ...session, status: "running", started_at: new Date().toISOString() });
      }
    } catch (e) {
      toastError(e, t("timer.actionFailed"));
    }
  };

  const startCentralTimer = async () => {
    const project = pickableProjects.find((p) => p.id === pickedProjectId);
    if (!project) return;
    const localId = crypto.randomUUID();
    const stageName = (stages.data || []).find((s: AnyRec) => s.id === timerStageId)?.name || "";
    try {
      await act(
        "start",
        { project_id: pickedProjectId, stage_id: timerStageId || null, __local_id: localId },
        {
          id: localId, project_id: pickedProjectId, project_name: project.name,
          status: "running", accumulated_seconds: 0, started_at: new Date().toISOString(),
          stage_name: stageName, hourly_rate: project.hourly_rate ?? null,
        },
      );
      setTimerSheetOpen(false);
      toast(t("timer.started", { name: project.name }));
    } catch (e) {
      toastError(e, t("timer.startFailed"));
    }
  };

  const onCenterTimer = () => {
    if (!session) { setTimerSheetOpen(true); return; }
    void pauseOrResume();
  };

  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState(0);
  const showOnboarding = () => { setOnboardingStep(0); setOnboardingOpen(true); };
  const onboardMaterials = useQuery({
    queryKey: ["onboarding-materials"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=1"),
    enabled: !!me.data,
  });
  const onboardCollections = useQuery({
    queryKey: ["onboarding-collections"],
    queryFn: () => get<AnyRec[]>("/api/v1/collections"),
    enabled: onboardingOpen,
  });
  const onboardProjects = useQuery({
    queryKey: ["onboarding-projects"],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=1"),
    enabled: !!me.data,
  });
  const onboardOrders = useQuery({
    queryKey: ["onboarding-orders"],
    queryFn: () => get<AnyRec>("/api/v1/orders?page_size=1"),
    enabled: onboardingOpen,
  });
  const onboardSessions = useQuery({
    queryKey: ["onboarding-sessions"],
    queryFn: () => get<AnyRec[]>("/api/v1/work-sessions?page_size=1"),
    enabled: onboardingOpen,
  });
  const hasAnyItem = Number(onboardMaterials.data?.total || 0) > 0 || Number(onboardProjects.data?.total || 0) > 0;
  const dismissOnboarding = (persist = true) => {
    setOnboardingOpen(false);
    if (persist) {
      try { localStorage.setItem("swatch-onboarding-done", "1"); } catch { /* noop */ }
    }
  };
  useEffect(() => {
    const show = () => showOnboarding();
    window.addEventListener("swatch-show-onboarding", show);
    return () => window.removeEventListener("swatch-show-onboarding", show);
  }, []);
  const firstMaterial = onboardMaterials.data?.items?.[0] as AnyRec | undefined;
  const onboardingSteps = [
    {
      icon: <Camera size={20} />, title: t("onboarding.step1Title"), text: t("onboarding.step1Text"),
      done: Number(onboardMaterials.data?.total || 0) > 0,
      action: () => { dismissOnboarding(true); navigate({ to: "/", search: { add: "material" } }); },
    },
    {
      icon: <ListChecks size={20} />, title: t("onboarding.step2Title"), text: t("onboarding.step2Text"),
      done: !!firstMaterial?.composition,
      action: firstMaterial ? () => { dismissOnboarding(true); (navigate as any)({ to: `/materials/${firstMaterial.id}` }); } : null,
    },
    {
      icon: <FolderOpen size={20} />, title: t("onboarding.step3Title"), text: t("onboarding.step3Text"),
      done: (onboardCollections.data || []).length > 0,
      action: () => { dismissOnboarding(true); navigate({ to: "/collections", search: { add: "collection" } }); },
    },
    {
      icon: <Scissors size={20} />, title: t("onboarding.step4Title"), text: t("onboarding.step4Text"),
      done: Number(onboardProjects.data?.total || 0) > 0,
      action: () => { dismissOnboarding(true); navigate({ to: "/projects", search: { add: "project" } }); },
    },
    {
      icon: <Timer size={20} />, title: t("onboarding.step5Title"), text: t("onboarding.step5Text"),
      done: (onboardSessions.data || []).length > 0,
      action: () => { dismissOnboarding(true); setTimerSheetOpen(true); },
    },
    {
      icon: <ClipboardList size={20} />, title: t("onboarding.step6Title"), text: t("onboarding.step6Text"),
      done: Number(onboardOrders.data?.total || 0) > 0,
      action: () => { dismissOnboarding(true); navigate({ to: "/projects", search: { tab: "orders" } as any }); },
    },
  ];
  const onboardingCurrent = onboardingSteps[onboardingStep];

  return (
    <div className="min-h-dvh bg-[var(--color-bg)] pb-[calc(var(--bottom-reserved,9rem)+env(safe-area-inset-bottom))] text-[var(--color-ink)] md:pb-24">
      {/* Десктоп + шапка мобильной */}
      <header className="sticky top-0 z-30 border-b border-[var(--color-line)] bg-[var(--color-bg)] pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
          <Link to="/" className="flex items-center gap-2" aria-label={t("nav.homeAria")}>
            <Logo size={40} />
            <span className="font-display text-2xl leading-none sm:text-3xl">{t("brand.name")}</span>
          </Link>
          {!online && (
            <span className="rounded-full bg-[var(--color-tertiary-container)] text-[var(--color-on-tertiary-container)] px-3 py-1 text-xs font-semibold" role="status">
              {t("Нет сети")}{localPending ? `, ${t("timer.offlineSuffix")}` : ""}
            </span>
          )}
          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label={t("nav.mainAria")}>
            <NavItem to="/" icon={<Layers size={20} />} label={t("nav.materials")} active={pathname === "/"} />
            <NavItem to="/collections" icon={<FolderOpen size={20} />} label={t("nav.collections")} active={pathname.startsWith("/collections")} />
            <NavItem to="/projects" icon={<Scissors size={20} />} label={t("nav.projects")} active={pathname.startsWith("/projects")} />
            <NavItem to="/profile" icon={<User size={20} />} label={t("nav.profile")} active={pathname.startsWith("/profile")} />
            <button type="button" onClick={onCenterTimer}
              aria-label={!session ? t("timer.startTimer") : session.status === "running" ? t("timer.pauseTimer") : t("timer.resumeTimer")}
              title={!session ? t("timer.startTimer") : session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")}
              className={`ml-2 flex min-h-12 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors ${
                session
                  ? "bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]"
                  : "border border-[var(--color-line)] text-[var(--color-ink)] hover:bg-[var(--color-surface)]"
              }`}>
              {session?.status === "running" ? <Pause size={18} /> : <Play size={18} />}
              <span className={session ? "font-mono tabular-nums" : ""}>{session ? clock(elapsed).replace(/^00:/, "") : t("nav.timer")}</span>
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 pt-5">
        {/* Подсказка установки PWA: показываем после первого сохранённого элемента */}
        {installVisible && hasAnyItem && (
          <div className="mb-4 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] p-4 md:max-w-2xl" role="status">
            <div className="flex items-start gap-3">
              <Logo size={48} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t("install.title")}</p>
                {isIos ? (
                  <p className="flex flex-wrap items-center gap-1 text-sm text-[var(--color-muted)]">
                    {t("install.iosText")} <Share size={14} className="inline" /> {t("install.iosText2")}
                  </p>
                ) : (
                  <p className="text-sm text-[var(--color-muted)]">{t("install.androidText")}</p>
                )}
              </div>
              <button type="button" aria-label={t("install.dismiss")} title={t("common.close")}
                className="-mr-2 -mt-2 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--color-muted)]"
                onClick={dismissInstall}>
                <X size={18} />
              </button>
            </div>
            {!isIos && deferredInstall && (
              <button type="button" className="mt-3 min-h-12 w-full rounded-full bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] md:ml-15 md:w-auto md:px-8"
                onClick={async () => {
                  try {
                    await deferredInstall.prompt();
                    await deferredInstall.userChoice;
                  } catch { /* пользователь отказался */ }
                  dismissInstall();
                }}>
                {t("install.install")}
              </button>
            )}
          </div>
        )}
        <Outlet />
      </main>

      {/* Глобальный таймер над навигацией */}
      {session && (
        <div className="kbd-hide animate-rise fixed inset-x-3 bottom-[calc(9.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-xl md:bottom-24" role="status" aria-label={t("timer.activeLabel")}>
          <div className="flex items-center gap-3 rounded-full bg-[var(--color-ink)] py-2 pl-3 pr-2 text-[var(--color-bg)]">
            <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => navigate({ to: "/projects/$id", params: { id: session.project_id } })}>
              {session.project_name ? (
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{session.project_name}</span>
                  <span className="block text-xs opacity-70">{session.stage_name || t("timer.workNoStage")}{localPending ? `, ${t("timer.offlineSuffix")}` : ""}</span>
                </span>
              ) : (
                <span className="text-sm font-semibold">{t("timer.activeSessionFallback")}</span>
              )}
              <span className="ml-auto font-mono text-lg font-bold tabular-nums">{clock(elapsed)}</span>
            </button>
            <button onClick={pauseOrResume} aria-label={session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--color-bg)] text-[var(--color-ink)]">
              {session.status === "running" ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button aria-label={t("timer.stopSession")}
              onClick={async () => {
                try { await act("complete", { session_id: session.id }, null); toast(t("timer.sessionFinished")); }
                catch (e) { toastError(e, t("common.error")); }
              }}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/30">
              <Square size={16} />
            </button>
          </div>
          {session.is_long_running && (
            <p className="mt-2 rounded-sm bg-[var(--color-tertiary-container)] text-[var(--color-on-tertiary-container)] px-4 py-2 text-center text-sm">
              {t("timer.longRunning", { hours: Math.floor(elapsed / 3600) })}
            </p>
          )}
        </div>
      )}

      {/* Онбординг: пошаговый гид первого запуска и повторный показ из настроек */}
      <Sheet open={onboardingOpen} onClose={() => dismissOnboarding(true)} title={t("onboarding.title")}>
        <div className="space-y-4">
          <p className="text-sm text-[var(--color-muted)]">{t("onboarding.subtitle")}</p>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-[var(--color-muted)]" aria-live="polite">
              {t("onboarding.stepOf", { current: onboardingStep + 1, total: onboardingSteps.length })}
            </p>
            <div className="flex flex-1 gap-1" role="progressbar" aria-valuemin={1}
              aria-valuemax={onboardingSteps.length} aria-valuenow={onboardingStep + 1}
              aria-label={t("onboarding.title")}>
              {onboardingSteps.map((_, i) => (
                <span key={i} className={`h-1 flex-1 rounded-full ${i <= onboardingStep ? "bg-[var(--color-ink)]" : "bg-[var(--color-line)]"}`} />
              ))}
            </div>
          </div>
          <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-5">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-sage)]/40 text-[var(--color-ink)]">
              {onboardingCurrent.icon}
            </span>
            <h3 className="mt-3 font-display text-2xl leading-tight">{onboardingCurrent.title}</h3>
            <p className="mt-2 text-sm text-[var(--color-muted)]">{onboardingCurrent.text}</p>
            {onboardingCurrent.done && (
              <p className="mt-3 flex items-center gap-2 text-sm font-medium text-[var(--color-success)]">
                <CheckCircle2 size={18} aria-hidden="true" /> {t("onboarding.stepDone")}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <div className="flex gap-2">
              {onboardingStep > 0 && (
                <GhostButton className="flex-1" onClick={() => setOnboardingStep((i) => i - 1)}>{t("onboarding.back")}</GhostButton>
              )}
              {onboardingCurrent.action && (
                <GhostButton className="flex-1" onClick={onboardingCurrent.action}>{t("onboarding.openScreen")}</GhostButton>
              )}
              <GhostButton className="flex-1" onClick={() => dismissOnboarding(true)}>{t("onboarding.skip")}</GhostButton>
            </div>
            <PrimaryButton className="w-full" onClick={() => {
              if (onboardingStep === onboardingSteps.length - 1) dismissOnboarding(true);
              else setOnboardingStep((i) => i + 1);
            }}>
              {onboardingStep === onboardingSteps.length - 1 ? t("onboarding.done") : t("onboarding.next")}
            </PrimaryButton>
          </div>
        </div>
      </Sheet>

      {/* Центральный таймер: запуск из шита (изделие+этап), пауза/продолжить — повторным нажатием */}
      <Sheet open={timerSheetOpen} onClose={() => setTimerSheetOpen(false)} title={t("timer.sheetTitle")}>
        <div className="space-y-4">
          <p className="text-sm text-[var(--color-muted)]">
            {t("timer.sheetHint")}
          </p>
          {pickableProjects.length === 0 ? (
            <p className="rounded-sm bg-[var(--color-bg)] px-4 py-3 text-sm text-[var(--color-muted)]">
              {t("timer.noActiveProjects")}
            </p>
          ) : (
            <>
              <Field label={t("timer.project")}>
                <Select className={inputCls} value={pickedProjectId} onChange={(e) => setTimerProjectId(e.target.value)} aria-label={t("timer.projectAria")}>
                  {pickableProjects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}{p.status === "in_progress" ? ` — ${t("timer.inWork")}` : ""}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("timer.stageOptional")}>
                <Select className={inputCls} value={timerStageId} onChange={(e) => setTimerStageId(e.target.value)} aria-label={t("timer.stageAria")}>
                  <option value="">{t("timer.stageNone")}</option>
                  {(stages.data || []).map((s: AnyRec) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </Select>
              </Field>
              <PrimaryButton className="w-full" disabled={!pickedProjectId} onClick={() => void startCentralTimer()}>
                <Play size={18} /> {t("timer.startWork")}
              </PrimaryButton>
            </>
          )}
        </div>
      </Sheet>

      {/* FAB */}
      {!isDetail && <div className="kbd-hide fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-40 md:bottom-6 md:right-6">
        {menu.mounted && (
          <div className={`${menu.closing ? "animate-fade-out" : ""} absolute bottom-full right-0 mb-3 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2`} role="menu">
            <div className="animate-rise flex items-center gap-2" style={{ "--i": 3 } as React.CSSProperties}>
              <span className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-container)] px-4 py-2 text-sm font-medium shadow-sm">{t("timer.menuMaterial")}</span>
              <button role="menuitem" aria-label={t("timer.menuMaterial")}
                className="relative flex h-12 w-12 items-center justify-center rounded-md bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)] shadow-md after:absolute after:-inset-1 after:content-[''] active:scale-95"
                onClick={() => { setAddOpen(false); navigate({ to: "/", search: { add: "material" } }); }}>
                <Layers size={18} />
              </button>
            </div>
            <div className="animate-rise flex items-center gap-2" style={{ "--i": 2 } as React.CSSProperties}>
              <span className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-container)] px-4 py-2 text-sm font-medium shadow-sm">{t("timer.menuOrder")}</span>
              <button role="menuitem" aria-label={t("timer.menuOrder")}
                className="relative flex h-12 w-12 items-center justify-center rounded-md bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)] shadow-md after:absolute after:-inset-1 after:content-[''] active:scale-95"
                onClick={() => { setAddOpen(false); navigate({ to: "/projects", search: { tab: "orders", add: "order" } as any }); }}>
                <ClipboardList size={18} />
              </button>
            </div>
            <div className="animate-rise flex items-center gap-2" style={{ "--i": 1 } as React.CSSProperties}>
              <span className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-container)] px-4 py-2 text-sm font-medium shadow-sm">{t("timer.menuProject")}</span>
              <button role="menuitem" aria-label={t("timer.menuProject")}
                className="relative flex h-12 w-12 items-center justify-center rounded-md bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)] shadow-md after:absolute after:-inset-1 after:content-[''] active:scale-95"
                onClick={() => { setAddOpen(false); navigate({ to: "/projects", search: { add: "project" } }); }}>
                <Scissors size={18} />
              </button>
            </div>
            <div className="animate-rise flex items-center gap-2" style={{ "--i": 0 } as React.CSSProperties}>
              <span className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-container)] px-4 py-2 text-sm font-medium shadow-sm">{t("timer.menuCollection")}</span>
              <button role="menuitem" aria-label={t("timer.menuCollection")}
                className="relative flex h-12 w-12 items-center justify-center rounded-md bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)] shadow-md after:absolute after:-inset-1 after:content-[''] active:scale-95"
                onClick={() => { setAddOpen(false); navigate({ to: "/collections", search: { add: "collection" } }); }}>
                <FolderOpen size={18} />
              </button>
            </div>
          </div>
        )}
        <button onClick={() => setAddOpen((v) => !v)} aria-label={t("common.add")} title={t("common.add")} aria-expanded={addOpen}
          className="ml-auto flex h-14 w-14 items-center justify-center rounded-lg bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-[0_6px_16px_rgba(0,0,0,0.28)] transition active:scale-95">
          <Plus size={26} className={`transition-transform duration-300 ease-[var(--ease-out)] ${addOpen ? "rotate-45" : ""}`} />
        </button>
      </div>}

      {/* Нижняя навигация (моб.) */}
      <nav className="kbd-hide fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-line)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] md:hidden" aria-label={t("nav.mainMobileAria")}>
        <div className="grid grid-cols-5">
          <NavItem to="/" indicator icon={<Layers size={22} />} label={t("nav.materials")} active={pathname === "/"} />
          <NavItem to="/collections" indicator icon={<FolderOpen size={22} />} label={t("nav.collections")} active={pathname.startsWith("/collections")} />
          <button type="button" onClick={onCenterTimer}
            aria-label={!session ? t("timer.startTimer") : session.status === "running" ? t("timer.pauseTimer") : t("timer.resumeTimer")}
            title={!session ? t("timer.startTimer") : session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")}
            className={`flex min-h-20 flex-col items-center justify-center gap-1 rounded-sm px-1 text-xs font-medium ${session ? "text-[var(--color-ink)]" : "text-[var(--color-muted)]"}`}>
            <span className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${session ? "bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]" : ""}`}>
              {session?.status === "running" ? <Pause size={22} /> : <Play size={22} />}
            </span>
            <span className={session ? "font-mono tabular-nums" : ""}>{session ? clock(elapsed).replace(/^00:/, "") : t("nav.timer")}</span>
          </button>
          <NavItem to="/projects" indicator icon={<Scissors size={22} />} label={t("nav.projects")} active={pathname.startsWith("/projects")} />
          <NavItem to="/profile" indicator icon={<User size={22} />} label={t("nav.profile")} active={pathname.startsWith("/profile")} />
        </div>
      </nav>

      {/* Тосты */}
      <div className="fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] flex flex-col gap-2 md:inset-x-auto md:bottom-6 md:left-auto md:right-6 md:w-96" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} role={item.kind === "error" ? "alert" : "status"}
            className={`animate-toast flex items-center gap-2 rounded-full py-2 pl-4 pr-2 text-sm font-medium ${
              item.kind === "error"
                ? "bg-[var(--color-error)] text-[var(--color-on-error)]"
                : "bg-[var(--color-ink)] text-[var(--color-bg)]"}`}>
            {item.kind === "error"
              ? <AlertCircle size={16} className="shrink-0" />
              : item.kind === "info"
                ? <Info size={16} className="shrink-0 text-[var(--color-sage)]" />
                : <Check size={16} className="shrink-0 text-[var(--color-sage)]" />}
            <span className="min-w-0 flex-1">{item.text}</span>
            <button type="button" aria-label={t("common.closeNotification")} title={t("common.close")}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full"
              onClick={() => setToasts((list) => list.filter((x) => x.id !== item.id))}>
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
