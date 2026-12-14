import { Check, ChevronDown, ChevronLeft, ChevronRight, Minus, Plus, SlidersHorizontal, X } from "lucide-react";
import {
  Children, Fragment, cloneElement, isValidElement, useEffect, useId, useMemo, useRef, useState,
  type ReactElement, type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Модальное поведение MD3: фокус входит в диалог, держится внутри по Tab,
 * фон недоступен (inert/aria-hidden), после закрытия фокус возвращается.
 */
function useModalFocus(open: boolean, panelRef: { current: HTMLElement | null }, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const previous = document.activeElement as HTMLElement | null;
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    app?.setAttribute("aria-hidden", "true");
    const items = () => Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
    const raf = requestAnimationFrame(() => ((items()[0] || panel) as HTMLElement).focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== "Tab") return;
      const list = items();
      if (!list.length) { e.preventDefault(); panel.focus(); return; }
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      cancelAnimationFrame(raf);
      app?.removeAttribute("inert");
      app?.removeAttribute("aria-hidden");
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [open, panelRef]);
}

/** Фото с зумом: щипок двумя пальцами, колесо мыши, двойной тап и кнопки +/−. Сдвиг — при увеличении. */
function ZoomableImage({ src, alt }: { src: string; alt: string }) {
  const { t } = useTranslation();
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; scale: number } | null>(null);
  const lastTap = useRef(0);
  const clamp = (v: number) => Math.min(5, Math.max(1, v));
  const zoomTo = (scale: number) => setView((v) => {
    const next = clamp(scale);
    return next === 1 ? { scale: 1, x: 0, y: 0 } : { ...v, scale: next };
  });
  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  return (
    <>
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ touchAction: view.scale > 1 ? "none" : "pan-y" }}
        onWheel={(e) => zoomTo(view.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15))}
        onPointerDown={(e) => {
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          if (pointers.current.size === 2) gesture.current = { dist: dist(), scale: view.scale };
          const now = Date.now();
          if (pointers.current.size === 1 && now - lastTap.current < 300) zoomTo(view.scale > 1 ? 1 : 2.5);
          lastTap.current = now;
        }}
        onPointerMove={(e) => {
          const prev = pointers.current.get(e.pointerId);
          if (!prev) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size === 2 && gesture.current) {
            zoomTo(gesture.current.scale * (dist() / gesture.current.dist));
          } else if (pointers.current.size === 1 && view.scale > 1) {
            setView((v) => ({ ...v, x: v.x + e.clientX - prev.x, y: v.y + e.clientY - prev.y }));
          }
        }}
        onPointerUp={(e) => { pointers.current.delete(e.pointerId); gesture.current = null; }}
        onPointerCancel={(e) => { pointers.current.delete(e.pointerId); gesture.current = null; }}
      >
        <img src={src} alt={alt} draggable={false}
          className="animate-fade max-h-full max-w-full select-none object-contain"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
      </div>
      <div className="absolute bottom-3 right-3 flex flex-col gap-2">
        <button type="button" onClick={() => zoomTo(view.scale * 1.5)} aria-label={t("lightbox.zoomIn")}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10"><Plus size={22} /></button>
        <button type="button" onClick={() => zoomTo(view.scale / 1.5)} aria-label={t("lightbox.zoomOut")}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10"><Minus size={22} /></button>
      </div>
    </>
  );
}

/** Держит компонент смонтированным на время анимации ухода. */
export function usePresence(open: boolean, ms = 200) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const id = window.setTimeout(() => setMounted(false), ms);
    return () => window.clearTimeout(id);
  }, [open, ms]);
  return { mounted: open || mounted, closing: !open };
}

/** Полноэкранный просмотр фото (lightbox): стрелки, Esc, счётчик. */
export function Lightbox({ images, index, onClose, onIndex, children }: {
  images: { src: string; alt: string }[];
  index: number;
  onClose: () => void;
  onIndex: (i: number) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, panelRef, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") onIndex(Math.min(images.length - 1, index + 1));
      if (e.key === "ArrowLeft") onIndex(Math.max(0, index - 1));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, images.length, onIndex]);
  if (!images.length) return null;
  const current = images[Math.min(index, images.length - 1)];
  return createPortal(
    <div ref={panelRef} tabIndex={-1} className="animate-fade fixed inset-0 z-[70] flex flex-col bg-black/95 text-white" role="dialog" aria-modal="true" aria-label={t("lightbox.viewPhoto")}>
      <div className="flex items-center justify-between p-3">
        <span className="text-sm text-white/70">{index + 1} / {images.length}</span>
        <button onClick={onClose} aria-label={t("lightbox.closeView")} className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
          <X size={22} />
        </button>
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden px-2 pb-2">
        <ZoomableImage key={current.src} src={current.src} alt={current.alt} />
        {images.length > 1 && (
          <>
            <button onClick={() => onIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label={t("lightbox.previous")}
              className="absolute left-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 disabled:opacity-30">
              <ChevronLeft size={26} />
            </button>
            <button onClick={() => onIndex(Math.min(images.length - 1, index + 1))} disabled={index === images.length - 1} aria-label={t("lightbox.next")}
              className="absolute right-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 disabled:opacity-30">
              <ChevronRight size={26} />
            </button>
          </>
        )}
      </div>
      {children && <div className="flex justify-center pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>}
    </div>,
    document.body,
  );
}

export function Sheet({ open, onClose, title, children }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode;
}) {
  const { t } = useTranslation();
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { mounted, closing } = usePresence(open, 200);
  useModalFocus(open, panelRef, onClose);
  useEffect(() => { if (open) setDragY(0); }, [open]);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button aria-label={t("common.close")} className={`absolute inset-0 bg-black/32 ${closing ? "animate-fade-out" : "animate-fade"}`} onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`${closing ? "animate-sheet-out" : dragY === 0 ? "animate-sheet" : ""} sheet-max no-scrollbar relative w-full overflow-y-auto rounded-t-xl bg-[var(--color-surface)] px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-xl outline-none sm:max-w-lg sm:rounded-xl`}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        {/* MD3 drag handle: полоса 32×4 в 48dp-зоне, тянется вниз и закрывает шит */}
        <button
          type="button"
          aria-label={t("common.dragToClose")}
          className="sheet-handle group flex h-12 w-full cursor-grab touch-none items-start justify-center pt-4 active:cursor-grabbing sm:hidden"
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            dragStart.current = e.clientY;
          }}
          onPointerMove={(e) => {
            if (dragStart.current !== null) setDragY(Math.max(0, e.clientY - dragStart.current));
          }}
          onPointerUp={() => {
            if (dragY > 90) onClose();
            setDragY(0);
            dragStart.current = null;
          }}
          onPointerCancel={() => { setDragY(0); dragStart.current = null; }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClose(); }
          }}
        >
          <span className="h-1 w-8 rounded-full bg-[var(--color-muted)] group-focus-visible:bg-[var(--color-primary)]" />
        </button>
        <div className="mb-4 flex items-center justify-between">
          <h2 id={titleId} className="font-display text-2xl">{title}</h2>
          <IconButton label={t("common.close")} onClick={onClose} variant="tonal"><X size={20} /></IconButton>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Панель действий внизу шита: прижата к нижнему краю, закрывает поле шита целиком, отделена линией. */
export function SheetActions({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`sheet-actions ${className}`}>{children}</div>;
}

/** MD3 alertdialog вместо нативного window.confirm. */
export function ConfirmDialog({ open, title, text, confirmLabel, cancelLabel, destructive = true, onConfirm, onCancel }: {
  open: boolean; title: string; text: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const textId = useId();
  const { mounted, closing } = usePresence(open, 200);
  useModalFocus(open, panelRef, onCancel);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-4">
      <button aria-label={t("common.close")} className={`absolute inset-0 bg-black/32 ${closing ? "animate-fade-out" : "animate-fade"}`} onClick={onCancel} />
      <div ref={panelRef} tabIndex={-1} role="alertdialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={textId}
        className={`${closing ? "animate-sheet-out" : "animate-sheet"} relative w-full max-w-sm rounded-xl bg-[var(--color-surface)] p-6 shadow-xl outline-none`}>
        <h2 id={titleId} className="font-display text-xl">{title}</h2>
        <p id={textId} className="mt-2 text-sm text-[var(--color-muted)]">{text}</p>
        <div className="mt-4 flex justify-end gap-2">
          <GhostButton onClick={onCancel}>{cancelLabel || t("common.cancel")}</GhostButton>
          <button type="button" onClick={onConfirm}
            className={`flex min-h-12 items-center justify-center rounded-full px-4 text-sm font-semibold ${
              destructive ? "bg-[var(--color-error)] text-[var(--color-on-error)]"
                : "bg-[var(--color-primary)] text-[var(--color-on-primary)]"}`}>
            {confirmLabel || t("common.delete")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, children, hint, error }: { label: string; children: ReactNode; hint?: string; error?: string }) {
  const hintId = useId();
  const errorId = useId();
  let content = children;
  // Один дочерний элемент получает aria-label: внутри label не должно быть
  // других интерактивных элементов (Select — это button + listbox).
  if (Children.count(children) === 1 && isValidElement(children)) {
    const child = children as ReactElement<any>;
    const props: Record<string, unknown> = {};
    if (!child.props["aria-label"] && !child.props["aria-labelledby"]) props["aria-label"] = label;
    const describedBy = [
      child.props["aria-describedby"],
      hint ? hintId : "",
      error ? errorId : "",
    ].filter(Boolean).join(" ");
    if (describedBy) props["aria-describedby"] = describedBy;
    if (error) props["aria-invalid"] = true;
    if (Object.keys(props).length) content = cloneElement(child, props);
  }
  return (
    <div className="relative pt-2">
      {/* MD3 outlined: подпись сидит на верхней рамке; нижняя половина плашки в цвет поля, верхняя прозрачна */}
      <span className="pointer-events-none absolute left-3 top-0 z-[1] px-1 text-xs font-medium leading-4 text-[var(--color-muted)] [background:linear-gradient(to_bottom,transparent_50%,var(--color-surface-container)_50%)]">{label}</span>
      {content}
      {hint && <span id={hintId} className="mt-1 block text-xs text-[var(--color-muted)]">{hint}</span>}
      {error && <span id={errorId} role="alert" className="mt-1 block text-xs font-medium text-[var(--color-error)]">{error}</span>}
    </div>
  );
}

export const inputCls =
  "min-h-14 w-full rounded-xs border border-[var(--color-line)] bg-[var(--color-surface-container)] px-4 py-3 text-[var(--color-ink)] placeholder:text-[var(--color-muted)]";

interface SelectOption { value: string; label: string; disabled?: boolean }

/**
 * Стилизованная выпадашка взамен нативного <select> (который в тёмной теме
 * отдаётся системным попапом). Дети — обычные <option>, onChange получает
 * синтетическое событие как у нативного select.
 */
export function Select({ value, onChange, children, className = "", disabled, ...rest }: {
  value?: string;
  onChange?: (e: { target: { value: string } }) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  [key: string]: unknown;
}) {
  const { t } = useTranslation();
  const options = useMemo<SelectOption[]>(() => {
    const out: SelectOption[] = [];
    const walk = (nodes: ReactNode) => {
      Children.forEach(nodes, (child) => {
        if (!isValidElement(child)) return;
        const props = (child as any).props;
        if (child.type === Fragment) { walk(props.children); return; }
        if (child.type === "option") {
          const label = Children.toArray(props.children)
            .map((part) => (typeof part === "string" || typeof part === "number" ? String(part) : ""))
            .join("")
            .trim();
          out.push({
            value: String(props.value ?? label),
            label,
            disabled: !!props.disabled,
          });
        }
      });
    };
    walk(children);
    return out;
  }, [children]);

  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxH: number } | null>(null);
  const menu = usePresence(open, 150);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const typeahead = useRef({ text: "", at: 0 });

  const selectedIndex = options.findIndex((o) => o.value === String(value ?? ""));
  const selectedLabel = selectedIndex >= 0 ? options[selectedIndex].label : "";

  const reposition = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Список открывается туда, где больше места, и никогда не вылезает за экран
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const wanted = Math.min(320, options.length * 48 + 12);
    const below = vh - rect.bottom - 12;
    const above = rect.top - 12;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8));
    if (below >= wanted || below >= above) {
      setPos({ top: rect.bottom + 6, left, width: rect.width, maxH: Math.max(96, Math.min(wanted, below)) });
    } else {
      setPos({ bottom: window.innerHeight - rect.top + 6, left, width: rect.width, maxH: Math.max(96, Math.min(wanted, above)) });
    }
  };

  useEffect(() => {
    if (!open) return;
    reposition();
    setHighlight(Math.max(0, selectedIndex));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Портал монтируется только после расчёта позиции — фокусуем после появления.
  useEffect(() => {
    if (open && pos) panelRef.current?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false);
    };
    const onScrollOrResize = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      const r = buttonRef.current?.getBoundingClientRect();
      // Кнопку прокрутили за пределы экрана: закрываем, а не таскаем список за ней
      if (!r || r.bottom < 0 || r.top > window.innerHeight) { setOpen(false); return; }
      reposition();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (idx: number) => {
    const opt = options[idx];
    if (!opt || opt.disabled) return;
    onChange?.({ target: { value: opt.value } });
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onButtonKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen(true);
    }
  };

  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); buttonRef.current?.focus(); return; }
    if (e.key === "Tab") { setOpen(false); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(options.length - 1, h + 1)); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(0, h - 1)); return; }
    if (e.key === "Home") { e.preventDefault(); setHighlight(0); return; }
    if (e.key === "End") { e.preventDefault(); setHighlight(options.length - 1); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(highlight); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const state = typeahead.current;
      state.text = now - state.at > 600 ? e.key : state.text + e.key;
      state.at = now;
      const found = options.findIndex((o, i) =>
        !o.disabled && o.label.toLocaleLowerCase().startsWith(state.text.toLocaleLowerCase()));
      if (found >= 0) {
        e.preventDefault();
        setHighlight(found);
        document.getElementById(`${listId}-opt-${found}`)?.scrollIntoView({ block: "nearest" });
      }
    }
  };

  // Если в className есть явная ширина (w-auto/w-28) — убираем w-full из inputCls-стилей
  const tokens = className.split(/\s+/).filter(Boolean);
  const hasFixedWidth = tokens.some((t) => /^w-(auto|\d+(\.\d+)?)$/.test(t));
  const buttonCls = tokens.filter((t) => !(hasFixedWidth && t === "w-full")).join(" ");

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="none"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onButtonKeyDown}
        className={`relative inline-flex items-center justify-between gap-2 px-4 py-3 text-left text-base text-[var(--color-ink)] disabled:opacity-50 ${buttonCls}`}
        {...rest}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown size={18} className={`shrink-0 text-[var(--color-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {menu.mounted && pos && createPortal(
        <div
          ref={panelRef}
          tabIndex={-1}
          id={listId}
          role="listbox"
          aria-label={(rest["aria-label"] as string) || t("common.chooseValue")}
          aria-activedescendant={options[highlight] ? `${listId}-opt-${highlight}` : undefined}
          onKeyDown={onListKeyDown}
          className={`${menu.closing ? "animate-fade-out" : "animate-fade"} fixed z-[80] overflow-y-auto overscroll-contain rounded-sm border border-[var(--color-outline-variant)] bg-[var(--color-surface-container)] p-1 shadow-xl outline-none`}
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxH }}
        >
          {options.map((opt, i) => (
            <button
              key={`${opt.value}-${i}`}
              id={`${listId}-opt-${i}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === selectedIndex}
              disabled={opt.disabled}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => choose(i)}
              className={`ripple flex min-h-12 w-full items-center justify-between gap-2 rounded-xs px-3 py-2 text-left text-base ${
                i === selectedIndex
                  ? "bg-[var(--color-primary-container)] font-semibold text-[var(--color-on-primary-container)]"
                  : i === highlight ? "bg-[color-mix(in_srgb,var(--color-ink)_8%,transparent)]" : ""
              } ${opt.disabled ? "opacity-40" : ""}`}
            >
              <span className="truncate">{opt.label}</span>
              {i === selectedIndex && <Check size={18} className="shrink-0" />}
            </button>
          ))}
          {options.length === 0 && <p className="px-3 py-2 text-[var(--color-muted)]">{t("common.noOptions")}</p>}
        </div>,
        document.body,
      )}
    </>
  );
}

export function PrimaryButton({ children, onClick, type, disabled, className = "" }: {
  children: ReactNode; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean; className?: string;
}) {
  return (
    <button type={type || "button"} disabled={disabled} onClick={onClick}
      className={`flex min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--color-primary)] px-6 py-3 text-sm font-semibold text-[var(--color-on-primary)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50 ${className}`}>
      {children}
    </button>
  );
}

export function GhostButton({ children, onClick, className = "", title, disabled = false }: {
  children: ReactNode; onClick?: () => void; className?: string; title?: string; disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} title={title} disabled={disabled}
      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-2 text-sm font-medium transition hover:bg-[var(--color-bg)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${className}`}>
      {children}
    </button>
  );
}

/** Иконочная кнопка 48×48 (MD3 icon button): plain, outlined или tonal. Подпись обязательна: это aria-label и title. */
export function IconButton({ label, onClick, children, variant = "plain", className = "", disabled }: {
  label: string; onClick?: () => void; children: ReactNode; variant?: "plain" | "outlined" | "tonal";
  className?: string; disabled?: boolean;
}) {
  const look = variant === "outlined"
    ? "border border-[var(--color-line)] bg-[var(--color-surface)]"
    : variant === "tonal" ? "bg-[var(--color-bg)]" : "text-[var(--color-muted)]";
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${look} ${className}`}>
      {children}
    </button>
  );
}

/** Сегментированный переключатель (MD3 segmented button) со скользящим индикатором. */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const n = options.length;
  return (
    <div className="relative flex rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] p-1" role="group" aria-label={label}>
      <span aria-hidden="true"
        className="absolute inset-y-1 left-1 rounded-full bg-[var(--color-primary-container)] transition-transform duration-300 ease-[var(--ease-emph)]"
        style={{ width: `calc((100% - 0.5rem) / ${n})`, transform: `translateX(${index * 100}%)` }} />
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={`relative min-h-12 flex-1 rounded-full text-sm font-semibold ${o.value === value ? "text-[var(--color-on-primary-container)]" : "text-[var(--color-muted)]"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`inline-flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-sm border px-4 py-2 text-sm font-medium transition ${
        active ? "border-[var(--color-primary-container)] bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]"
          : "border-[var(--color-line)] bg-[var(--color-surface)] hover:bg-[var(--color-bg)]"}`}>
      {active && <Check size={16} aria-hidden="true" />}
      {children}
    </button>
  );
}

/** Единая кнопка открытия фильтров: на экранах списков экономит место, бейдж показывает число активных. */
export function FilterButton({ onClick, count, className = "", label }: {
  onClick: () => void; count: number; className?: string; label?: string;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onClick} aria-label={t("Фильтры")} title={t("Фильтры")}
      className={`relative inline-flex h-12 min-w-12 shrink-0 items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] px-3 text-sm font-medium transition hover:bg-[var(--color-bg)] active:scale-[0.98] after:absolute after:-inset-2 after:content-[''] ${className}`}>
      <SlidersHorizontal size={20} aria-hidden="true" />
      {label && <span>{label}</span>}
      {count > 0 && (
        <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--color-sage)] px-1 text-xs font-bold text-[var(--color-ink)]">
          {count}
        </span>
      )}
    </button>
  );
}

export function EmptyState({ title, text, action }: { title: ReactNode; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-[var(--color-line)] bg-[var(--color-surface)] px-6 py-8 text-center">
      <div className="font-display text-3xl">{title}</div>
      <p className="max-w-sm text-[var(--color-muted)]">{text}</p>
      {action}
    </div>
  );
}

export function SkeletonGrid({ count = 6 }: { count?: number }) {
  const { t } = useTranslation();
  return (
    <div className="card-grid" aria-label={t("common.loading")}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="md3-card">
          <div className="animate-pulse bg-[var(--color-line)]" style={{ aspectRatio: i % 2 ? "3/4" : "4/5" }} />
          <div className="space-y-2 p-3">
            <div className="h-4 w-2/3 animate-pulse rounded-xs bg-[var(--color-line)]" />
            <div className="h-3 w-1/2 animate-pulse rounded-xs bg-[var(--color-line)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md border border-[var(--color-error)] bg-[var(--color-error-container)] px-6 py-8 text-center text-[var(--color-on-error-container)]">
      <p className="mb-3">{message}</p>
      {onRetry && <GhostButton onClick={onRetry}>{t("common.retry")}</GhostButton>}
    </div>
  );
}

/* Тона заглушки выводятся из ролей темы: primary-container с долей tertiary.
   Текст on-primary-container держит контраст в обеих темах и при смене seed. */
/** Знак Swatch: образец ткани с зубчатым краем и строчкой. Цвета берутся из ролей темы. */
export function Logo({ size = 40, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className={className}>
      <g transform="rotate(-8 50 50) translate(6 6) scale(.88)">
        <path d="M8.0 0.0 L16.4 4.5 L24.8 0.0 L33.2 4.5 L41.6 0.0 L50.0 4.5 L58.4 0.0 L66.8 4.5 L75.2 0.0 L83.6 4.5 L92.0 0.0 L100.0 8.0 L95.5 16.4 L100.0 24.8 L95.5 33.2 L100.0 41.6 L95.5 50.0 L100.0 58.4 L95.5 66.8 L100.0 75.2 L95.5 83.6 L100.0 92.0 L92.0 100.0 L83.6 95.5 L75.2 100.0 L66.8 95.5 L58.4 100.0 L50.0 95.5 L41.6 100.0 L33.2 95.5 L24.8 100.0 L16.4 95.5 L8.0 100.0 L0.0 92.0 L4.5 83.6 L0.0 75.2 L4.5 66.8 L0.0 58.4 L4.5 50.0 L0.0 41.6 L4.5 33.2 L0.0 24.8 L4.5 16.4 L0.0 8.0Z" fill="var(--color-primary)" stroke="var(--color-primary)" strokeWidth="2" strokeLinejoin="round" />
        <path d="M22 50 H78" stroke="var(--color-on-primary)" strokeWidth="3.6" strokeLinecap="round" strokeDasharray="9 6.5" fill="none" />
      </g>
    </svg>
  );
}

const SWATCH_MIX = [0, 12, 24, 8, 18, 30];

/** Заглушка без фото — плоский «образец ткани»: ровный тон из палитры, без градиентов. */
export function PhotoFallback({ label, className = "" }: { label: string; className?: string }) {
  const hash = [...label].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const mix = SWATCH_MIX[hash % SWATCH_MIX.length];
  return (
    <div
      className={`flex aspect-[4/5] w-full items-center justify-center p-4 text-center ${className}`}
      style={{
        backgroundColor: `color-mix(in oklab, var(--color-tertiary) ${mix}%, var(--color-primary-container))`,
        color: "var(--color-on-primary-container)",
      }}
    >
      <span className="font-display text-xl leading-snug">{label}</span>
    </div>
  );
}

export function ImgWithFallback({ src, alt, width, height, className = "" }: {
  src?: string | null; alt: string; width?: number | null; height?: number | null; className?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  if (src) {
    const style = width && height ? { aspectRatio: `${width}/${height}` } : undefined;
    return (
      <img src={src} alt={alt} loading="lazy" style={style}
        ref={(el) => { if (el?.complete && !loaded) setLoaded(true); }}
        onLoad={() => setLoaded(true)}
        className={`w-full object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"} ${className}`} />
    );
  }
  return <PhotoFallback label={alt} className={className} />;
}
