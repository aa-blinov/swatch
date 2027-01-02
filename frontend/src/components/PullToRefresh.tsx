import CircularProgress from "@mui/material/CircularProgress";
import Box from "@mui/material/Box";
import { alpha, useTheme } from "@mui/material/styles";
import { useRef, useState, type ReactNode } from "react";

const THRESHOLD = 56;
const MAX_PULL = 80;

function shouldIgnoreTarget(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body) {
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.getAttribute("role") === "dialog" || el.classList.contains("MuiModal-root")) return true;
    const cs = window.getComputedStyle(el);
    if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 4) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

export function PullToRefresh({
  enabled = true,
  onRefresh,
  children,
}: {
  enabled?: boolean;
  onRefresh: () => Promise<unknown> | void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const activeRef = useRef(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!enabled || refreshing) return;
    if (window.scrollY > 2) return;
    if (shouldIgnoreTarget(e.target)) return;
    const touch = e.touches[0];
    if (!touch) return;
    startYRef.current = touch.clientY;
    startXRef.current = touch.clientX;
    activeRef.current = true;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!activeRef.current || startYRef.current === null || startXRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dy = touch.clientY - startYRef.current;
    const dx = Math.abs(touch.clientX - startXRef.current);
    if (dy <= 0 || dx > dy) {
      if (pull > 0) setPull(0);
      return;
    }
    const damped = Math.min(MAX_PULL, dy * 0.45);
    setPull(damped);
  };

  const handleTouchEnd = async () => {
    if (!activeRef.current) return;
    activeRef.current = false;
    startYRef.current = null;
    startXRef.current = null;
    if (pull >= THRESHOLD && !refreshing) {
      setRefreshing(true);
      setPull(THRESHOLD * 0.72);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
        setPull(0);
      }
    } else {
      setPull(0);
    }
  };

  return (
    <Box
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => void handleTouchEnd()}
      onTouchCancel={() => {
        activeRef.current = false;
        setPull(0);
      }}
      sx={{ position: "relative", flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}
    >
      {(pull > 4 || refreshing) && (
        <Box
          aria-hidden="true"
          sx={{
            position: "fixed",
            top: `calc(8px + env(safe-area-inset-top) + ${Math.round(pull * 0.35)}px)`,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1300,
            width: 36,
            height: 36,
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            bgcolor: theme.palette.background.paper,
            boxShadow: `0 4px 12px ${alpha(theme.md3.onSurface, 0.16)}`,
            opacity: refreshing ? 1 : Math.min(1, pull / THRESHOLD),
            transition: activeRef.current ? "none" : "opacity var(--sw-fast) ease, top var(--sw-fast) ease",
            pointerEvents: "none",
          }}
        >
          <CircularProgress
            size={20}
            thickness={4}
            variant={refreshing ? "indeterminate" : "determinate"}
            value={Math.min(100, Math.round((pull / THRESHOLD) * 100))}
          />
        </Box>
      )}
      {children}
    </Box>
  );
}
