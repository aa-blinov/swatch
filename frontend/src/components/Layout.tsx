import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Check, FolderOpen, Layers, Pause, Play, Plus, Scissors, Share, Square, User, X } from "lucide-react";
import { useEffect, useState } from "react";

import { sessionElapsed, useActiveSession, useNowTicking } from "../features/timer/useTimer";
import { clock } from "../lib/format";
import { toast } from "../lib/hooks";
import { useMe } from "../lib/hooks";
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
      toast(e instanceof Error ? e.message : "Не удалось выполнить действие таймера");
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--color-bg)] pb-[calc(5.5rem+env(safe-area-inset-bottom))] text-[var(--color-ink)] md:pb-8">
      {/* Десктоп + шапка мобильной */}
      <header className="sticky top-0 z-30 border-b border-[var(--color-line)] bg-[var(--color-bg)] pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
          <Link to="/" className="flex items-center gap-2" aria-label="Swatch — на главную">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--color-sage)] text-[var(--color-ink)]">
              <Scissors size={20} />
            </span>
            <span className="font-display text-3xl leading-none">Swatch</span>
          </Link>
          {!online && (
            <span className="rounded-full bg-[var(--color-powder)] px-3 py-1 text-xs font-semibold" role="status">
              Нет сети{localPending ? " · таймер офлайн" : ""}
            </span>
          )}
          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label="Основная">
            <NavItem to="/" icon={<Layers size={20} />} label="Материалы" active={pathname === "/"} />
            <NavItem to="/collections" icon={<FolderOpen size={20} />} label="Подборки" active={pathname.startsWith("/collections")} />
            <NavItem to="/projects" icon={<Scissors size={20} />} label="Изделия" active={pathname.startsWith("/projects")} />
            <NavItem to="/profile" icon={<User size={20} />} label="Профиль" active={pathname.startsWith("/profile")} />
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
                <p className="font-semibold">Установить Swatch</p>
                {isIos ? (
                  <p className="flex flex-wrap items-center gap-1 text-sm text-[var(--color-muted)]">
                    Нажмите <Share size={14} className="inline" /> «Поделиться», затем «На экран „Домой“»
                  </p>
                ) : (
                  <p className="text-sm text-[var(--color-muted)]">Приложение на домашнем экране и работает офлайн</p>
                )}
              </div>
              <button type="button" aria-label="Закрыть подсказку установки" title="Закрыть"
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
                Установить
              </button>
            )}
          </div>
        )}
        <Outlet />
      </main>

      {/* Глобальный таймер над навигацией */}
      {session && (
        <div className="fixed inset-x-3 bottom-[calc(9.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-xl md:bottom-24" role="status" aria-label="Активная сессия таймера">
          <div className="flex items-center gap-3 rounded-full bg-[var(--color-ink)] py-2 pl-3 pr-2 text-[var(--color-bg)]">
            <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => navigate({ to: "/projects/$id", params: { id: session.project_id } })}>
              {session.project_name ? (
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{session.project_name}</span>
                  <span className="block text-xs opacity-70">{session.stage_name || "Работа над изделием"}{localPending ? " · офлайн" : ""}</span>
                </span>
              ) : (
                <span className="text-sm font-semibold">Рабочая сессия</span>
              )}
              <span className="ml-auto font-mono text-lg font-bold tabular-nums">{clock(elapsed)}</span>
            </button>
            <button onClick={pauseOrResume} aria-label={session.status === "running" ? "Пауза" : "Продолжить"}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--color-bg)] text-[var(--color-ink)]">
              {session.status === "running" ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button aria-label="Завершить сессию"
              onClick={async () => {
                try { await act("complete", { session_id: session.id }, null); toast("Рабочая сессия завершена"); }
                catch (e) { toast(e instanceof Error ? e.message : "Ошибка"); }
              }}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/30">
              <Square size={16} />
            </button>
          </div>
          {session.is_long_running && (
            <p className="mt-2 rounded-2xl bg-[var(--color-powder)] px-4 py-2 text-center text-sm text-[var(--color-ink)]">
              Таймер работает уже {Math.floor(elapsed / 3600)} ч. Проверьте, не забыли ли вы его остановить.
            </p>
          )}
        </div>
      )}

      {/* FAB */}
      <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-40 md:bottom-6 md:right-6">
        {addOpen && (
          <div className="animate-fade mb-3 flex gap-2 whitespace-nowrap rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] p-2" role="menu">
            <button className="inline-flex min-h-12 items-center rounded-full px-4 py-2 text-sm font-semibold" onClick={() => { setAddOpen(false); navigate({ to: "/", search: { add: "material" } }); }}>Материал</button>
            <button className="inline-flex min-h-12 items-center rounded-full px-4 py-2 text-sm font-semibold" onClick={() => { setAddOpen(false); navigate({ to: "/projects", search: { add: "project" } }); }}>Изделие</button>
            <button className="inline-flex min-h-12 items-center rounded-full px-4 py-2 text-sm font-semibold" onClick={() => { setAddOpen(false); navigate({ to: "/collections", search: { add: "collection" } }); }}>Подборку</button>
          </div>
        )}
        <button onClick={() => setAddOpen((v) => !v)} aria-label="Добавить" title="Добавить" aria-expanded={addOpen}
          className="ml-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--color-ink)] text-[var(--color-bg)] shadow-[0_6px_16px_rgba(0,0,0,0.28)] transition active:scale-95">
          <Plus size={26} className={addOpen ? "rotate-45 transition" : "transition"} />
        </button>
      </div>

      {/* Нижняя навигация (моб.) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-line)] bg-[var(--color-surface)] pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Основная мобильная">
        <div className="grid grid-cols-5">
          <NavItem to="/" indicator icon={<Layers size={22} />} label="Материалы" active={pathname === "/"} />
          <NavItem to="/collections" indicator icon={<FolderOpen size={22} />} label="Подборки" active={pathname.startsWith("/collections")} />
          <span className="flex items-center justify-center" aria-hidden="true"><span className="h-12 w-12" /></span>
          <NavItem to="/projects" indicator icon={<Scissors size={22} />} label="Изделия" active={pathname.startsWith("/projects")} />
          <NavItem to="/profile" indicator icon={<User size={22} />} label="Профиль" active={pathname.startsWith("/profile")} />
        </div>
      </nav>

      {/* Тосты */}
      <div className="fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] flex flex-col gap-2 md:inset-x-auto md:bottom-6 md:left-auto md:right-6 md:w-96" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="flex items-center gap-2 rounded-full bg-[var(--color-ink)] py-2 pl-4 pr-2 text-sm font-medium text-[var(--color-bg)]">
            <Check size={16} className="shrink-0 text-[var(--color-sage)]" />
            <span className="min-w-0 flex-1">{t.text}</span>
            <button type="button" aria-label="Закрыть уведомление" title="Закрыть"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
              onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}>
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
