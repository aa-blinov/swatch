/**
 * Экранная клавиатура. iOS Safari не сжимает под неё страницу: position: fixed остаётся под клавиатурой.
 * --kb: сколько пикселей снизу перекрыто, --vvh: видимая высота, html[data-kb]: клавиатура открыта.
 */
export function keyboardInset(fixedBottom: number, vv: { height: number; offsetTop: number; scale: number }): number {
  if (vv.scale > 1.01) return 0; // щипковый зум, а не клавиатура
  const inset = Math.round(fixedBottom - vv.height - vv.offsetTop);
  return inset > 40 ? inset : 0; // мелкая разница бывает от панелей браузера
}

const isTextField = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !/^(checkbox|radio|file|button|submit|range|color)$/.test(el.type));

export function initKeyboard() {
  const vv = window.visualViewport;
  if (!vv || !window.matchMedia("(pointer: coarse)").matches) return;
  const root = document.documentElement;
  // Где на самом деле лежит bottom: 0. innerHeight в iOS при открытой клавиатуре бывает разным
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;bottom:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  let width = 0;
  let fullHeight = 0;
  let revealed: Element | null = null;

  const update = () => {
    if (vv.scale > 1.01) return;
    if (width !== window.innerWidth) {
      width = window.innerWidth;
      fullHeight = 0;
    }
    const fixedBottom = probe.getBoundingClientRect().bottom;
    fullHeight = Math.max(fullHeight, vv.height, fixedBottom);
    const field = document.activeElement;
    const open = isTextField(field) && fullHeight - vv.height > 120;
    root.style.setProperty("--kb", `${open ? keyboardInset(fixedBottom, vv) : 0}px`);
    root.style.setProperty("--vvh", `${vv.height}px`);
    root.toggleAttribute("data-kb", open);
    // Окно стало ниже: поле с курсором могло уйти под кнопку или за край
    if (open && field !== revealed && field.closest('[role="dialog"]')) field.scrollIntoView({ block: "center" });
    revealed = open ? field : null;
  };

  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  document.addEventListener("focusin", update);
  document.addEventListener("focusout", () => window.setTimeout(update, 0));
  update();
}
