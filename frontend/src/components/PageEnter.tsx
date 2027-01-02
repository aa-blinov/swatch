import Box from "@mui/material/Box";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

import { canAnimate, EASE, FADE_MS } from "../lib/motion";

/**
 * Новый экран проявляется. Только прозрачность: transform сдвинул бы кнопки с position: fixed.
 * Назад без анимации: на iPhone жест «назад» уже анимирует система, вторая выглядела бы миганием.
 */
export function PageEnter({ children }: { children: ReactNode }) {
  const router = useRouter();
  const page = useRouterState({ select: (s) => s.matches[s.matches.length - 1]?.pathname });
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef(page);
  const isBack = useRef(false);

  useEffect(
    () =>
      router.history.subscribe(({ action }) => {
        isBack.current = action.type === "BACK" || action.type === "FORWARD" || action.type === "GO";
      }),
    [router],
  );

  useLayoutEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    if (isBack.current || !canAnimate()) return;
    // Не с нуля: иначе между экранами мелькает пустой кадр
    ref.current?.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: FADE_MS, easing: EASE });
  }, [page]);

  return <Box ref={ref}>{children}</Box>;
}
