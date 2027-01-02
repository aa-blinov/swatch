import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { haptic } from "../platform";

const TRIGGER_THRESHOLD = 96;
const OPEN_SNAP = 92;
const MAX_SWIPE = 132;

/**
 * Обёртка Material Design 3 для свайпа влево с раскрытием действия «Удалить».
 * Работает на таче и мышке через Pointer Events, не мешает вертикальной прокрутке.
 */
export function SwipeToDeleteCard({
  children,
  onDelete,
  disabled = false,
  deleteLabel = "Удалить",
  borderRadius = 16,
  motionId,
}: {
  children: ReactNode;
  onDelete: () => void;
  disabled?: boolean;
  deleteLabel?: string;
  borderRadius?: string | number;
  /** Для ListMotion: соседние строки подъезжают на место удалённой */
  motionId?: string;
}) {
  const theme = useTheme();
  const [offsetX, setOffsetX] = useState(0);
  const offsetXRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyOffset = (val: number) => {
    offsetXRef.current = val;
    setOffsetX(val);
  };

  const triggerDismiss = () => {
    if (dismissing) return;
    startRef.current = null;
    setDragging(false);
    setDismissing(true);
    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null;
      onDelete();
    }, 180);
  };

  const startRef = useRef<{
    id: number;
    x: number;
    y: number;
    baseOffset: number;
    axis: "none" | "x" | "y";
    triggeredHaptic: boolean;
  } | null>(null);
  const didSwipeRef = useRef(false);

  useEffect(() => () => {
    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
  }, []);

  const radiusCss = typeof borderRadius === "number" ? `${borderRadius}px` : borderRadius;

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest("button, a, input, textarea, select, [role='button'], [role='menuitem']"));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || dismissing || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (offsetXRef.current === 0 && isInteractiveTarget(e.target)) return;
    startRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      baseOffset: offsetXRef.current,
      axis: "none",
      triggeredHaptic: false,
    };
    didSwipeRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = startRef.current;
    if (!st || st.id !== e.pointerId) return;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;

    if (st.axis === "none") {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) {
        st.axis = "y";
        return;
      }
      if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        st.axis = "x";
        didSwipeRef.current = true;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
      } else if (st.baseOffset < 0 && dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        st.axis = "x";
        didSwipeRef.current = true;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
      } else {
        return;
      }
    }

    if (st.axis !== "x") return;

    const raw = st.baseOffset + dx;
    let clamped: number;
    if (raw >= 0) {
      clamped = 0;
    } else if (raw < -TRIGGER_THRESHOLD) {
      const extra = raw + TRIGGER_THRESHOLD;
      clamped = Math.max(-MAX_SWIPE, -TRIGGER_THRESHOLD + extra * 0.45);
    } else {
      clamped = raw;
    }

    if (clamped <= -TRIGGER_THRESHOLD && !st.triggeredHaptic) {
      st.triggeredHaptic = true;
      haptic("medium");
    } else if (clamped > -TRIGGER_THRESHOLD && st.triggeredHaptic) {
      st.triggeredHaptic = false;
    }
    applyOffset(clamped);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = startRef.current;
    if (!st || st.id !== e.pointerId) return;
    startRef.current = null;

    if (st.axis !== "x") {
      setDragging(false);
      return;
    }

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    setDragging(false);

    const finalX = offsetXRef.current;
    if (finalX <= -TRIGGER_THRESHOLD) {
      triggerDismiss();
    } else if (finalX <= -48) {
      applyOffset(-OPEN_SNAP);
    } else {
      applyOffset(0);
    }
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (didSwipeRef.current) {
      e.stopPropagation();
      e.preventDefault();
      didSwipeRef.current = false;
      return;
    }
    if (offsetXRef.current < 0 && !isInteractiveTarget(e.target)) {
      e.stopPropagation();
      e.preventDefault();
      applyOffset(0);
    }
  };

  if (disabled) {
    return <Box data-mid={motionId}>{children}</Box>;
  }

  const revealed = dismissing || offsetX < -4;
  const activeDanger = dismissing || offsetX <= -TRIGGER_THRESHOLD;

  return (
    <Box
      data-mid={motionId}
      data-dismissed={dismissing || undefined}
      sx={{
        position: "relative",
        overflow: "hidden",
        borderRadius: radiusCss,
        bgcolor: revealed ? theme.palette.error.main : "transparent",
        transition: dragging ? "none" : "background-color var(--sw-fast) ease",
      }}
    >
      <Box
        component="button"
        type="button"
        tabIndex={offsetX < -40 ? 0 : -1}
        aria-label={deleteLabel}
        onClick={() => triggerDismiss()}
        sx={{
          position: "absolute",
          inset: 0,
          border: 0,
          m: 0,
          p: 0,
          pr: 2.5,
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 0.75,
          bgcolor: theme.palette.error.main,
          color: theme.palette.error.contrastText,
          cursor: "pointer",
          opacity: revealed ? 1 : 0,
          pointerEvents: offsetX < -30 ? "auto" : "none",
          transition: "opacity var(--sw-fast) ease",
        }}
      >
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 0.25,
            minWidth: 56,
            transform: activeDanger ? "scale(1.06)" : "scale(1)",
            transition: "transform var(--sw-fast) ease",
          }}
        >
          <DeleteOutlineIcon sx={{ fontSize: 22 }} />
          <Typography variant="caption" sx={{ fontWeight: 600, lineHeight: 1.1, color: "inherit" }}>
            {deleteLabel}
          </Typography>
        </Box>
      </Box>

      <Box
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClickCapture={handleClickCapture}
        sx={{
          position: "relative",
          zIndex: 1,
          touchAction: "pan-y",
          transform: dismissing ? "translate3d(-105%, 0, 0)" : `translate3d(${offsetX}px, 0, 0)`,
          opacity: dismissing ? 0 : 1,
          transition: dragging
            ? "none"
            : dismissing
              ? "transform 180ms ease-out, opacity 160ms ease-out"
              : "transform var(--sw-move) var(--sw-ease)",
          willChange: "transform, opacity",
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
