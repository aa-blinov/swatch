import { Check, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import {
  Children, Fragment, isValidElement, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";

/** Полноэкранный просмотр фото (lightbox): стрелки, Esc, счётчик. */
export function Lightbox({ images, index, onClose, onIndex, children }: {
  images: { src: string; alt: string }[];
  index: number;
  onClose: () => void;
  onIndex: (i: number) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onIndex(Math.min(images.length - 1, index + 1));
      if (e.key === "ArrowLeft") onIndex(Math.max(0, index - 1));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, images.length, onClose, onIndex]);
  if (!images.length) return null;
  const current = images[Math.min(index, images.length - 1)];
  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-black/95 text-white" role="dialog" aria-modal="true" aria-label={t("lightbox.viewPhoto")}>
      <div className="flex items-center justify-between p-3">
        <span className="text-sm text-white/70">{index + 1} / {images.length}</span>
        <button onClick={onClose} aria-label={t("lightbox.closeView")} className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
          <X size={22} />
        </button>
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden px-2 pb-2">
        <img src={current.src} alt={current.alt} className="max-h-full max-w-full object-contain" />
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
  useEffect(() => {
    if (!open) return;
    setDragY(0);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button aria-label={t("common.close")} className="absolute inset-0 bg-black/32 animate-fade" onClick={onClose} />
      <div
        className={`${dragY === 0 ? "animate-sheet" : ""} sheet-max relative w-full overflow-y-auto rounded-t-[28px] bg-[var(--color-surface)] px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-xl sm:max-w-lg sm:rounded-[28px]`}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        {/* MD3 drag handle: полоса 32×4 в 48dp-зоне, тянется вниз и закрывает шит */}
        <button
          type="button"
          aria-label={t("common.dragToClose")}
          className="flex h-12 w-full cursor-grab touch-none items-start justify-center pt-4 active:cursor-grabbing sm:hidden"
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
        >
          <span className="h-1 w-8 rounded-full bg-[var(--color-muted)]" />
        </button>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-2xl">{title}</h2>
          <button onClick={onClose} aria-label={t("common.close")} className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-bg)]">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-[var(--color-muted)]">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-[var(--color-muted)]">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "min-h-14 w-full rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-ink)] placeholder:text-[var(--color-muted)]";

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
          const label = typeof props.children === "string" ? props.children : String(props.children ?? "");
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
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === String(value ?? "")));
  const selectedLabel = options[selectedIndex]?.label ?? "";

  const reposition = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const panelH = Math.min(320, options.length * 44 + 16);
    const belowTop = rect.bottom + 6;
    if (belowTop + panelH <= window.innerHeight) {
      setPos({ top: belowTop, left: rect.left, width: rect.width });
    } else {
      setPos({ bottom: window.innerHeight - rect.top + 6, left: rect.left, width: rect.width });
    }
  };

  useEffect(() => {
    if (!open) return;
    reposition();
    setHighlight(selectedIndex);
    panelRef.current?.focus();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false);
    };
    const onScrollOrResize = () => reposition();
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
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

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { setOpen(false); buttonRef.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(options.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(0, h - 1)); }
    else if ((e.key === "Enter" || e.key === " ") && open) { e.preventDefault(); choose(highlight); }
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
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onKeyDown}
        className={`relative inline-flex items-center justify-between gap-2 px-4 py-3 text-left text-base text-[var(--color-ink)] disabled:opacity-50 ${buttonCls}`}
        {...rest}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown size={18} className={`shrink-0 text-[var(--color-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && createPortal(
        <div
          ref={panelRef}
          tabIndex={-1}
          role="listbox"
          aria-label={(rest["aria-label"] as string) || t("common.chooseValue")}
          onKeyDown={onKeyDown}
          className="animate-fade fixed z-[80] max-h-80 overflow-y-auto rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-1.5 shadow-xl outline-none"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width }}
        >
          {options.map((opt, i) => (
            <button
              key={`${opt.value}-${i}`}
              type="button"
              role="option"
              aria-selected={i === selectedIndex}
              disabled={opt.disabled}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => choose(i)}
              className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-base ${
                i === highlight ? "bg-[var(--color-bg)] font-semibold" : ""
              } ${opt.disabled ? "opacity-40" : ""}`}
            >
              <span className="truncate">{opt.label}</span>
              {i === selectedIndex && <Check size={18} className="shrink-0 text-[var(--color-success)]" />}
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
      className={`flex min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--color-ink)] px-6 py-3 text-sm font-semibold text-[var(--color-bg)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50 ${className}`}>
      {children}
    </button>
  );
}

export function GhostButton({ children, onClick, className = "", title }: {
  children: ReactNode; onClick?: () => void; className?: string; title?: string;
}) {
  return (
    <button type="button" onClick={onClick} title={title}
      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-2 text-sm font-medium transition hover:bg-[var(--color-bg)] active:scale-[0.98] ${className}`}>
      {children}
    </button>
  );
}

export function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`inline-flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition ${
        active ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-bg)]"
          : "border-[var(--color-line)] bg-[var(--color-surface)] hover:bg-[var(--color-bg)]"}`}>
      {active && <Check size={16} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function EmptyState({ title, text, action }: { title: ReactNode; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-[var(--color-line)] bg-[var(--color-surface)] px-6 py-14 text-center">
      <div className="font-display text-3xl">{title}</div>
      <p className="max-w-sm text-[var(--color-muted)]">{text}</p>
      {action}
    </div>
  );
}

export function SkeletonGrid({ count = 6 }: { count?: number }) {
  const { t } = useTranslation();
  return (
    <div className="masonry" aria-label={t("common.loading")}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-3xl bg-[var(--color-surface)]">
          <div className="animate-pulse bg-[var(--color-line)]" style={{ aspectRatio: i % 2 ? "3/4" : "4/5" }} />
          <div className="space-y-2 p-3">
            <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--color-line)]" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--color-line)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-3xl border border-red-200 bg-red-50 px-6 py-10 text-center text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
      <p className="mb-3">{message}</p>
      {onRetry && <GhostButton onClick={onRetry}>{t("common.retry")}</GhostButton>}
    </div>
  );
}

const SWATCH_TINTS = ["#E3E7DA", "#EFE0D2", "#E6E1D5", "#DDE5E1", "#E9DCD6", "#E2E4D8"];

/** Заглушка без фото — плоский «образец ткани»: ровный тон из палитры, без градиентов. */
export function PhotoFallback({ label, className = "" }: { label: string; className?: string }) {
  const hash = [...label].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const tint = SWATCH_TINTS[hash % SWATCH_TINTS.length];
  return (
    <div
      className={`flex aspect-[4/5] w-full items-center justify-center p-4 text-center ${className}`}
      style={{ backgroundColor: tint, color: "#292825" }}
    >
      <span className="font-display text-xl leading-snug opacity-80">{label}</span>
    </div>
  );
}

export function ImgWithFallback({ src, alt, width, height, className = "" }: {
  src?: string | null; alt: string; width?: number | null; height?: number | null; className?: string;
}) {
  if (src) {
    const style = width && height ? { aspectRatio: `${width}/${height}` } : undefined;
    return <img src={src} alt={alt} loading="lazy" style={style} className={`w-full object-cover ${className}`} />;
  }
  return <PhotoFallback label={alt} className={className} />;
}
