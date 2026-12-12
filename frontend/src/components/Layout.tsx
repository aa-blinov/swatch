import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Camera, Check, CheckCircle2, ChevronRight, FolderOpen, Layers, ListChecks, Pause, Play, Plus, Scissors, Share, Square, Timer, User, X } from "lucide-react";
import { useEffect, useState } from "react";

import { sessionElapsed, useActiveSession, useNowTicking } from "../features/timer/useTimer";
import { get, type AnyRec } from "../lib/api";
import { clock } from "../lib/format";
import { toast, useMe, useStages } from "../lib/hooks";
import { Field, GhostButton, PrimaryButton, Select, Sheet, inputCls } from "./ui";
import { useTheme } from "../lib/theme";

function NavItem({ to, icon, label, active, indicator = false }: {
  to: string; icon: React.ReactNode; label: string; active: boolean; indicator?: boolean;
}) {
  return (
    <Link to={to} aria-current={active ? "page" : undefined}
      className={`flex flex-col items-center justify-center gap-1 rounded-2xl px-3 text-[11px] font-medium sm:flex-row sm:gap-2 sm:px-4 sm:text-sm ${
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
  const ticking = session?.status === "running";
  const now = useNowTicking(!!ticking);
  const [addOpen, setAddOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const navigate = useNavigate();
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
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
      const msg = (e as CustomEvent<string>).detail;
      const id = Date.now() + Math.random();
      setToasts((t) => [...t, { id, text: msg }]);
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

  const pauseOrResume = async () => {
    if (!session) return;
    try {
      if (session.status === "running") {
        await act("pause", { session_id: session.id }, { ...session, status: "paused", started_at: null, accumulated_seconds: elapsed });
      } else {
        await act("resume", { session_id: session.id }, { ...session, status: "running", started_at: new Date().toISOString() });
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : t("timer.actionFailed"));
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
      toast(e instanceof Error ? e.message : t("timer.startFailed"));
    }
  };

  const onCenterTimer = () => {
    if (!session) { setTimerSheetOpen(true); return; }
    void pauseOrResume();
  };

  const [onboardingOpen, setOnboardingOpen] = useState(false);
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
    enabled: onboardingOpen,
  });
  const onboardSessions = useQuery({
    queryKey: ["onboarding-sessions"],
    queryFn: () => get<AnyRec[]>("/api/v1/work-sessions?page_size=1"),
    enabled: onboardingOpen,
  });
  const dismissOnboarding = (persist = true) => {
    setOnboardingOpen(false);
    if (persist) {
      try { localStorage.setItem("swatch-onboarding-done", "1"); } catch { /* noop */ }
    }
  };
  useEffect(() => {
    if (!me.data || !onboardMaterials.data) return;
    try {
      if (localStorage.getItem("swatch-onboarding-done")) return;
    } catch { /* noop */ }
    if (Number(onboardMaterials.data.total || 0) === 0) setOnboardingOpen(true);
  }, [me.data, onboardMaterials.data]);
  useEffect(() => {
    const show = () => setOnboardingOpen(true);
    window.addEventListener("swatch-show-onboarding", show);
    return () => window.removeEventListener("swatch-show-onboarding", show);
  }, []);
  const firstMaterial = onboardMaterials.data?.items?.[0] as AnyRec | undefined;
  const onboardingSteps = [
    {
      icon: <Camera size={20} />, title: t("onboarding.step1Title"), text: t("onboarding.step1Text"),
      done: Number(onboardMaterials.data?.total || 0) > 0,
      action: () => { setOnboardingOpen(false); navigate({ to: "/", search: { add: "material" } }); },
    },
    {
      icon: <ListChecks size={20} />, title: t("onboarding.step2Title"), text: t("onboarding.step2Text"),
      done: !!firstMaterial?.composition,
      action: firstMaterial ? () => { setOnboardingOpen(false); (navigate as any)({ to: `/materials/${firstMaterial.id}` }); } : null,
    },
    {
      icon: <FolderOpen size={20} />, title: t("onboarding.step3Title"), text: t("onboarding.step3Text"),
      done: (onboardCollections.data || []).length > 0,
      action: () => { setOnboardingOpen(false); navigate({ to: "/collections", search: { add: "collection" } }); },
    },
    {
      icon: <Scissors size={20} />, title: t("onboarding.step4Title"), text: t("onboarding.step4Text"),
      done: Number(onboardProjects.data?.total || 0) > 0,
      action: () => { setOnboardingOpen(false); navigate({ to: "/projects", search: { add: "project" } }); },
    },
    {
      icon: <Timer size={20} />, title: t("onboarding.step5Title"), text: t("onboarding.step5Text"),
      done: (onboardSessions.data || []).length > 0,
      action: null,
    },
  ];

  return (
    <div className="min-h-dvh bg-[var(--color-bg)] pb-[calc(6.5rem+env(safe-area-inset-bottom))] text-[var(--color-ink)] md:pb-8">
      {/* Десктоп + шапка мобильной */}
      <header className="sticky top-0 z-30 border-b border-[var(--color-line)] bg-[var(--color-bg)] pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
          <Link to="/" className="flex items-center gap-2" aria-label={t("nav.homeAria")}>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--color-sage)] text-[var(--color-ink)]">
              <Scissors size={20} />
            </span>
            <span className="font-display text-3xl leading-none">Swatch</span>
          </Link>
          {!online && (
            <span className="rounded-full bg-[var(--color-powder)] px-3 py-1 text-xs font-semibold" role="status">
              {t("Нет сети")}{localPending ? ` · ${t("timer.offlineSuffix")}` : ""}
            </span>
          )}
          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label={t("nav.mainAria")}>
            <NavItem to="/" icon={<Layers size={20} />} label={t("nav.materials")} active={pathname === "/"} />
            <NavItem to="/collections" icon={<FolderOpen size={20} />} label={t("nav.collections")} active={pathname.startsWith("/collections")} />
            <NavItem to="/projects" icon={<Scissors size={20} />} label={t("nav.projects")} active={pathname.startsWith("/projects")} />
            <NavItem to="/profile" icon={<User size={20} />} label={t("nav.profile")} active={pathname.startsWith("/profile")} />
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 pt-5">
        {/* Подсказка установки PWA: Android — нативный prompt, iOS — инструкция */}
        {installVisible && (
          <div className="mb-4 rounded-3xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4" role="status">
            <div className="flex items-start gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--color-sage)] text-[var(--color-ink)]">
                <Scissors size={22} />
              </span>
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
              <button type="button" className="mt-3 min-h-12 w-full rounded-full bg-[var(--color-ink)] px-4 text-sm font-semibold text-[var(--color-bg)]"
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
        <div className="fixed inset-x-3 bottom-[calc(9.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-xl md:bottom-24" role="status" aria-label={t("timer.activeLabel")}>
          <div className="flex items-center gap-3 rounded-full bg-[var(--color-ink)] py-2 pl-3 pr-2 text-[var(--color-bg)]">
            <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => navigate({ to: "/projects/$id", params: { id: session.project_id } })}>
              {session.project_name ? (
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{session.project_name}</span>
                  <span className="block text-xs opacity-70">{session.stage_name || t("timer.workNoStage")}{localPending ? ` · ${t("timer.offlineSuffix")}` : ""}</span>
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
                catch (e) { toast(e instanceof Error ? e.message : t("common.error")); }
              }}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/30">
              <Square size={16} />
            </button>
          </div>
          {session.is_long_running && (
            <p className="mt-2 rounded-2xl bg-[var(--color-powder)] px-4 py-2 text-center text-sm text-[var(--color-ink)]">
              {t("timer.longRunning", { hours: Math.floor(elapsed / 3600) })}
            </p>
          )}
        </div>
      )}

      {/* Онбординг: чек-лист первого запуска и повторный показ из настроек */}
      <Sheet open={onboardingOpen} onClose={() => dismissOnboarding(true)} title={t("onboarding.title")}>
        <div className="space-y-4">
          <p className="text-sm text-[var(--color-muted)]">{t("onboarding.subtitle")}</p>
          <ol className="space-y-2">
            {onboardingSteps.map((step) => (
              <li key={step.title}>
                <button
                  type="button"
                  disabled={!step.action}
                  onClick={step.action || undefined}
                  className={`flex w-full items-center gap-3 rounded-2xl border border-[var(--color-line)] bg-[var(--color-bg)] p-3 text-left transition ${step.action ? "active:scale-[0.99]" : "cursor-default opacity-80"}`}
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--color-sage)]/40 text-[var(--color-ink)]">
                    {step.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{step.title}</span>
                    <span className="block text-sm text-[var(--color-muted)]">{step.text}</span>
                  </span>
                  {step.done ? (
                    <CheckCircle2 size={22} className="shrink-0 text-[var(--color-success)]" aria-label={t("onboarding.done")} />
                  ) : step.action ? (
                    <ChevronRight size={20} className="shrink-0 text-[var(--color-muted)]" aria-hidden="true" />
                  ) : null}
                </button>
              </li>
            ))}
          </ol>
          <div className="flex gap-2">
            <GhostButton className="flex-1" onClick={() => dismissOnboarding(true)}>{t("onboarding.skip")}</GhostButton>
            <PrimaryButton className="flex-1" onClick={() => dismissOnboarding(true)}>{t("onboarding.done")}</PrimaryButton>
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
            <p className="rounded-2xl bg-[var(--color-bg)] px-4 py-3 text-sm text-[var(--color-muted)]">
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
      <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-40 md:bottom-6 md:right-6">
        {addOpen && (
          <div className="animate-fade mb-3 flex gap-2 whitespace-nowrap rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] p-2" role="menu">
            <button className="inline-flex min-h-12 items-center rounded-full px-4 py-2 text-sm font-semibold" onClick={() => { setAddOpen(false); navigate({ to: "/", search: { add: "material" } }); }}>{t("timer.menuMaterial")}</button>
            <button className="inline-flex min-h-12 items-center rounded-full px-4 py-2 text-sm font-semibold" onClick={() => { setAddOpen(false); navigate({ to: "/projects", search: { add: "project" } }); }}>{t("timer.menuProject")}</button>
            <button className="inline-flex min-h-12 items-center rounded-full px-4 py-2 text-sm font-semibold" onClick={() => { setAddOpen(false); navigate({ to: "/collections", search: { add: "collection" } }); }}>{t("timer.menuCollection")}</button>
          </div>
        )}
        <button onClick={() => setAddOpen((v) => !v)} aria-label={t("common.add")} title={t("common.add")} aria-expanded={addOpen}
          className="ml-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--color-ink)] text-[var(--color-bg)] shadow-[0_6px_16px_rgba(0,0,0,0.28)] transition active:scale-95">
          <Plus size={26} className={addOpen ? "rotate-45 transition" : "transition"} />
        </button>
      </div>

      {/* Нижняя навигация (моб.) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-line)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] md:hidden" aria-label={t("nav.mainMobileAria")}>
        <div className="grid grid-cols-5">
          <NavItem to="/" indicator icon={<Layers size={22} />} label={t("nav.materials")} active={pathname === "/"} />
          <NavItem to="/collections" indicator icon={<FolderOpen size={22} />} label={t("nav.collections")} active={pathname.startsWith("/collections")} />
          <span className="relative flex items-center justify-center">
            <button
              type="button"
              onClick={onCenterTimer}
              aria-label={session ? (session.status === "running" ? t("timer.pauseTimer") : t("timer.resumeTimer")) : t("timer.startTimer")}
              title={session ? (session.status === "running" ? t("timer.pauseTitle") : t("timer.resumeTitle")) : t("timer.startTimer")}
              className="absolute -top-5 flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-full bg-[var(--color-ink)] text-[var(--color-bg)] shadow-[0_6px_16px_rgba(0,0,0,0.28)] transition active:scale-95"
            >
              {session?.status === "running" ? <Pause size={24} /> : <Play size={24} />}
              {session && (
                <span className="font-mono text-[10px] font-bold leading-none tabular-nums">
                  {clock(elapsed).replace(/^00:/, "")}
                </span>
              )}
            </button>
          </span>
          <NavItem to="/projects" indicator icon={<Scissors size={22} />} label={t("nav.projects")} active={pathname.startsWith("/projects")} />
          <NavItem to="/profile" indicator icon={<User size={22} />} label={t("nav.profile")} active={pathname.startsWith("/profile")} />
        </div>
      </nav>

      {/* Тосты */}
      <div className="fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] flex flex-col gap-2 md:inset-x-auto md:bottom-6 md:left-auto md:right-6 md:w-96" aria-live="polite">
        {toasts.map((toastItem) => (
          <div key={toastItem.id} className="flex items-center gap-2 rounded-full bg-[var(--color-ink)] py-2 pl-4 pr-2 text-sm font-medium text-[var(--color-bg)]">
            <Check size={16} className="shrink-0 text-[var(--color-sage)]" />
            <span className="min-w-0 flex-1">{toastItem.text}</span>
            <button type="button" aria-label={t("common.closeNotification")} title={t("common.close")}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full"
              onClick={() => setToasts((list) => list.filter((x) => x.id !== toastItem.id))}>
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
