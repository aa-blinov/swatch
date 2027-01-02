import { Component } from "react";

// Длительности и кривая те же, что в --sw-* из styles/base.css
export const MOVE_MS = 220;
export const FADE_MS = 150;
export const EASE = "cubic-bezier(0.2, 0, 0, 1)";

const MAX_CHANGED = 3;

export function canAnimate(): boolean {
  return (
    typeof Element !== "undefined" &&
    "animate" in Element.prototype &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** Короткая радость, показывает её CelebrateHost. */
export function celebrate() {
  window.dispatchEvent(new Event("swatch-celebrate"));
}

const inView = (r: DOMRect) => r.bottom > 0 && r.top < window.innerHeight && r.width > 0;
const cards = () => document.querySelectorAll<HTMLElement>("[data-mid]");

type Snapshot = Map<string, { el: HTMLElement; rect: DOMRect }>;

/** Сколько карточек пришло и ушло. Правка пары карточек анимируется, смена фильтра или догрузка нет. */
export function isSmallChange(prev: string[], next: string[]): boolean {
  const a = new Set(prev);
  const b = new Set(next);
  const changed = prev.filter((x) => !b.has(x)).length + next.filter((x) => !a.has(x)).length;
  return changed > 0 && changed <= MAX_CHANGED;
}

/**
 * Список с карточками [data-mid]: ушедшая тает на месте, соседние подъезжают, новая проявляется.
 * Класс ради getSnapshotBeforeUpdate: только он видит места карточек прямо перед изменением DOM.
 */
export class ListMotion extends Component<{ ids: string[] }> {
  getSnapshotBeforeUpdate(prev: { ids: string[] }): Snapshot | null {
    if (prev.ids === this.props.ids || !prev.ids.length || !canAnimate() || !isSmallChange(prev.ids, this.props.ids)) return null;
    const map: Snapshot = new Map();
    cards().forEach((el) => map.set(el.dataset.mid!, { el, rect: el.getBoundingClientRect() }));
    return map;
  }

  componentDidUpdate(_p: unknown, _s: unknown, before: Snapshot | null) {
    if (!before?.size) return;
    const after = new Map<string, { el: HTMLElement; rect: DOMRect }>();
    cards().forEach((el) => after.set(el.dataset.mid!, { el, rect: el.getBoundingClientRect() }));

    after.forEach(({ el, rect }, id) => {
      const old = before.get(id);
      if (!old) {
        if (inView(rect)) {
          el.animate([{ opacity: 0, transform: "scale(0.96)" }, { opacity: 1, transform: "none" }], {
            duration: MOVE_MS,
            easing: EASE,
          });
        }
        return;
      }
      const dx = old.rect.left - rect.left;
      const dy = old.rect.top - rect.top;
      if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || !(inView(rect) || inView(old.rect))) return;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
        duration: MOVE_MS,
        easing: EASE,
      });
    });

    before.forEach(({ el, rect }, id) => {
      // Смахнутая карточка уже уехала сама
      if (after.has(id) || !inView(rect) || el.dataset.dismissed) return;
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("data-mid");
      ghost.removeAttribute("id");
      ghost.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      Object.assign(ghost.style, {
        position: "fixed",
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        margin: "0",
        pointerEvents: "none",
      });
      document.body.appendChild(ghost);
      const remove = () => ghost.remove();
      const anim = ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.94)" }], {
        duration: FADE_MS,
        easing: EASE,
        fill: "forwards",
      });
      anim.onfinish = remove;
      anim.oncancel = remove;
    });
  }

  render() {
    return null;
  }
}
