/** MD3 ripple: волна от точки касания. Позиция и размер уходят в CSS-переменные, рисует index.css. */
const TARGET = 'button:not(:disabled), a.md3-card, [role="tab"]';

export function installRipple() {
  document.addEventListener("pointerdown", (e) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>(TARGET);
    if (!el || el.classList.contains("sheet-handle") || el.classList.contains("inset-0")) return;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const max = Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
    el.style.setProperty("--rx", `${x}px`);
    el.style.setProperty("--ry", `${y}px`);
    el.style.setProperty("--rmax", `${max}px`);
    el.classList.remove("ripple");
    void el.offsetWidth;
    el.classList.add("ripple");
    window.setTimeout(() => el.classList.remove("ripple"), 650);
  }, { passive: true });
}
