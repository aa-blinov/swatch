import AddIcon from "@mui/icons-material/Add";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import CloseIcon from "@mui/icons-material/Close";
import RemoveIcon from "@mui/icons-material/Remove";
import Box from "@mui/material/Box";
import Dialog from "@mui/material/Dialog";
import Fade from "@mui/material/Fade";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "../lib/i18n";

import { apiUrl } from "../platform";

const SLIDE_MS = 260;

export function Lightbox({
  images,
  index,
  totalCount,
  onClose,
  onIndex,
  children,
}: {
  images: { src: string; alt: string }[];
  index: number;
  totalCount?: number;
  onClose: () => void;
  onIndex: (i: number) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [scale, setScale] = useState(1);
  const [trackX, setTrackX] = useState(0);
  const [dragY, setDragY] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const animTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
    lastY: number;
    axis: "x" | "y" | null;
  } | null>(null);

  const safeIdx = images.length ? Math.min(Math.max(0, index), images.length - 1) : 0;

  const clearAnimTimer = useCallback(() => {
    if (animTimerRef.current !== null) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearAnimTimer(), [clearAnimTimer]);

  useEffect(() => {
    setScale(1);
    setTrackX(0);
    setDragY(0);
    setIsAnimating(false);
  }, [safeIdx]);

  // Предзагрузка соседних слайдов на 2 шага вперёд/назад для мгновенного свайпа
  useEffect(() => {
    if (!images.length) return;
    for (const offset of [-2, 2]) {
      const target = images[safeIdx + offset];
      if (!target) continue;
      const pre = new Image();
      pre.src = apiUrl(target.src);
    }
  }, [images, safeIdx]);

  const getStageWidth = useCallback(
    () => stageRef.current?.clientWidth || window.innerWidth || 390,
    [],
  );

  const animateTo = useCallback(
    (dir: -1 | 1) => {
      const next = safeIdx + dir;
      if (next < 0 || next >= images.length) return;
      clearAnimTimer();
      const w = getStageWidth();
      setIsAnimating(true);
      setDragY(0);
      setTrackX(-dir * w);
      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = null;
        setIsAnimating(false);
        setTrackX(0);
        onIndex(next);
      }, SLIDE_MS);
    },
    [safeIdx, images.length, clearAnimTimer, getStageWidth, onIndex],
  );

  const settleBack = useCallback(
    (ms = SLIDE_MS) => {
      clearAnimTimer();
      setIsAnimating(true);
      setTrackX(0);
      setDragY(0);
      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = null;
        setIsAnimating(false);
      }, ms);
    },
    [clearAnimTimer],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") animateTo(1);
      if (e.key === "ArrowLeft") animateTo(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [animateTo]);

  if (!images.length) return null;
  const prevImg = safeIdx > 0 ? images[safeIdx - 1] : null;
  const current = images[safeIdx];
  const nextImg = safeIdx < images.length - 1 ? images[safeIdx + 1] : null;

  const backdropAlpha = 0.96 * Math.max(0.25, 1 - dragY / 380);
  const dismissScale = 1 - Math.min(0.14, dragY / 1600);
  const ease = "cubic-bezier(0.22, 1, 0.36, 1)";

  const renderSlide = (
    img: { src: string; alt: string } | null,
    offsetPercent: number,
    isCurrent: boolean,
  ) => (
    <Box
      key={img ? `${offsetPercent}-${img.src}` : `empty-${offsetPercent}`}
      sx={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        px: 2,
        pb: 2,
        transform: `translate3d(${offsetPercent}%, 0, 0)`,
        pointerEvents: isCurrent ? "auto" : "none",
      }}
    >
      {img && (
        <Box
          component="img"
          src={apiUrl(img.src)}
          alt={img.alt}
          draggable={false}
          onDoubleClick={isCurrent ? () => setScale((s) => (s > 1 ? 1 : 2)) : undefined}
          sx={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            borderRadius: "8px",
            transform: isCurrent
              ? `scale(${(scale * dismissScale).toFixed(3)})`
              : "scale(0.96)",
            transition: isCurrent
              ? isAnimating
                ? `transform 240ms ${ease}`
                : scale > 1
                  ? `transform 180ms ${ease}`
                  : "none"
              : "none",
            userSelect: "none",
            WebkitUserDrag: "none",
          }}
        />
      )}
    </Box>
  );

  return (
    <Dialog
      open
      fullScreen
      onClose={onClose}
      aria-label={t("lightbox.viewPhoto")}
      slots={{ transition: Fade }}
      slotProps={{
        transition: { timeout: 200 },
        paper: {
          sx: {
            bgcolor: `rgba(10,10,12,${backdropAlpha.toFixed(3)})`,
            color: "#fff",
            borderRadius: 0,
            overflow: "hidden",
            transition: isAnimating ? "background-color 240ms ease" : "none",
          },
        },
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          p: 1.5,
          opacity: Math.max(0, 1 - dragY / 220),
          transition: isAnimating ? "opacity 200ms ease" : "none",
        }}
      >
        <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.75)", pl: 1 }}>
          {safeIdx + 1} / {Math.max(totalCount ?? images.length, images.length)}
        </Typography>
        <IconButton
          onClick={onClose}
          aria-label={t("lightbox.closeView")}
          sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.1)" }}
        >
          <CloseIcon />
        </IconButton>
      </Box>

      <Box
        ref={stageRef}
        onTouchStart={(e) => {
          if (e.touches.length !== 1 || scale > 1) return;
          clearAnimTimer();
          setIsAnimating(false);
          const touch = e.touches[0];
          gestureRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            startTime: performance.now(),
            lastX: touch.clientX,
            lastY: touch.clientY,
            axis: null,
          };
        }}
        onTouchMove={(e) => {
          const g = gestureRef.current;
          if (!g || e.touches.length !== 1 || scale > 1) return;
          const touch = e.touches[0];
          const dx = touch.clientX - g.startX;
          const dy = touch.clientY - g.startY;
          g.lastX = touch.clientX;
          g.lastY = touch.clientY;
          if (!g.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
            g.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
          }
          if (g.axis === "x") {
            const atStart = safeIdx === 0 && dx > 0;
            const atEnd = safeIdx >= images.length - 1 && dx < 0;
            const effectiveDx = atStart || atEnd ? dx * 0.28 : dx;
            setTrackX(effectiveDx);
            setDragY(0);
          } else if (g.axis === "y") {
            setDragY(Math.max(0, dy > 0 ? dy : dy * 0.2));
            setTrackX(0);
          }
        }}
        onTouchEnd={() => {
          const g = gestureRef.current;
          gestureRef.current = null;
          if (!g || scale > 1) return;
          const dt = Math.max(1, performance.now() - g.startTime);
          const dx = g.lastX - g.startX;
          const dy = g.lastY - g.startY;
          if (g.axis === null) {
            const now = performance.now();
            if (now - lastTapRef.current < 280) {
              setScale((s) => (s > 1 ? 1 : 2));
              lastTapRef.current = 0;
            } else {
              lastTapRef.current = now;
            }
            return;
          }
          if (g.axis === "x") {
            const w = getStageWidth();
            const threshold = Math.min(72, w * 0.18);
            const vx = Math.abs(dx) / dt;
            const wantSwipe = Math.abs(dx) >= threshold || (Math.abs(dx) > 20 && vx > 0.35);
            if (wantSwipe && dx < 0 && safeIdx < images.length - 1) {
              animateTo(1);
            } else if (wantSwipe && dx > 0 && safeIdx > 0) {
              animateTo(-1);
            } else {
              settleBack(SLIDE_MS);
            }
            return;
          }
          const vy = dy / dt;
          if (dy > 95 || (dy > 36 && vy > 0.45)) {
            onClose();
          } else {
            settleBack(240);
          }
        }}
        onTouchCancel={() => {
          gestureRef.current = null;
          settleBack(240);
        }}
        sx={{
          position: "relative",
          flex: 1,
          overflow: scale > 1 ? "auto" : "hidden",
          touchAction: scale > 1 ? "pan-x pan-y" : "none",
        }}
      >
        <Box
          sx={{
            position: "absolute",
            inset: 0,
            transform: `translate3d(${trackX}px, ${dragY}px, 0)`,
            transition: isAnimating ? `transform ${SLIDE_MS}ms ${ease}` : "none",
            willChange: "transform",
          }}
        >
          {renderSlide(prevImg, -100, false)}
          {renderSlide(current, 0, true)}
          {renderSlide(nextImg, 100, false)}
        </Box>

        {images.length > 1 && (
          <>
            <IconButton
              aria-label={t("lightbox.previous")}
              disabled={safeIdx === 0}
              onClick={() => animateTo(-1)}
              sx={{
                position: "absolute",
                left: 8,
                top: "50%",
                transform: "translateY(-50%)",
                zIndex: 2,
                color: "#fff",
                bgcolor: "rgba(255,255,255,0.12)",
                opacity: Math.max(0, 1 - dragY / 180),
                "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" },
              }}
            >
              <ChevronLeftIcon />
            </IconButton>
            <IconButton
              aria-label={t("lightbox.next")}
              disabled={safeIdx === images.length - 1}
              onClick={() => animateTo(1)}
              sx={{
                position: "absolute",
                right: 8,
                top: "50%",
                transform: "translateY(-50%)",
                zIndex: 2,
                color: "#fff",
                bgcolor: "rgba(255,255,255,0.12)",
                opacity: Math.max(0, 1 - dragY / 180),
                "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" },
              }}
            >
              <ChevronRightIcon />
            </IconButton>
          </>
        )}
        <Stack
          spacing={1}
          sx={{
            position: "absolute",
            right: 12,
            bottom: 12,
            zIndex: 2,
            opacity: Math.max(0, 1 - dragY / 180),
          }}
        >
          <IconButton
            aria-label={t("lightbox.zoomIn")}
            onClick={() => setScale((s) => Math.min(4, s + 0.5))}
            sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.12)" }}
          >
            <AddIcon />
          </IconButton>
          <IconButton
            aria-label={t("lightbox.zoomOut")}
            onClick={() => setScale((s) => Math.max(1, s - 0.5))}
            sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.12)" }}
          >
            <RemoveIcon />
          </IconButton>
        </Stack>
      </Box>

      {children && (
        <Box
          sx={{
            display: "flex",
            justifyContent: "center",
            pb: "max(16px, env(safe-area-inset-bottom))",
            px: 2,
            opacity: Math.max(0, 1 - dragY / 220),
            transition: isAnimating ? "opacity 200ms ease" : "none",
          }}
        >
          {children}
        </Box>
      )}
    </Dialog>
  );
}
