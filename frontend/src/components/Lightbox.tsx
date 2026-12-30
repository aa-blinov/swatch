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
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "../lib/i18n";

import { deriveThumbUrl, isImageReady, markImageReady, preloadImageBatch } from "../lib/imagePreload";
import { apiUrl } from "../platform";

const SLIDE_MS = 260;
const DISMISS_MS = 160;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

export interface LightboxImage {
  src: string;
  thumbSrc?: string | null;
  width?: number | null;
  height?: number | null;
  alt: string;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function touchDistance(
  a: { clientX: number; clientY: number },
  b: { clientX: number; clientY: number },
): number {
  return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
}

const LightboxSlide = memo(function LightboxSlide({
  img,
  offsetPercent,
  isCurrent,
  scale,
  isPinching,
  onToggleZoom,
}: {
  img: LightboxImage;
  offsetPercent: number;
  isCurrent: boolean;
  scale: number;
  isPinching: boolean;
  onToggleZoom: () => void;
}) {
  const fullUrl = apiUrl(img.src);
  const rawThumb = img.thumbSrc ?? deriveThumbUrl(img.src);
  const thumbUrl = rawThumb && rawThumb !== img.src ? apiUrl(rawThumb) : null;
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [fullLoaded, setFullLoaded] = useState(() => isImageReady(fullUrl));
  const [skipFade, setSkipFade] = useState(() => isImageReady(fullUrl));

  useLayoutEffect(() => {
    const ready =
      isImageReady(fullUrl) ||
      Boolean(imgRef.current?.complete && imgRef.current.naturalWidth > 0);
    if (ready) {
      markImageReady(fullUrl);
      setSkipFade(true);
      setFullLoaded(true);
    } else {
      setSkipFade(false);
      setFullLoaded(false);
    }
  }, [fullUrl]);

  return (
    <Box
      sx={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        px: 1,
        pb: 2,
        transform: `translate3d(${offsetPercent}%, 0, 0)`,
        pointerEvents: isCurrent ? "auto" : "none",
      }}
    >
      <Box
        sx={{
          position: "relative",
          width: "100%",
          height: "100%",
          maxWidth: img.width && img.width > 0 ? `${img.width}px` : "100%",
          maxHeight: img.height && img.height > 0 ? `${img.height}px` : "100%",
          transform: isCurrent && scale !== 1 ? `scale(${scale.toFixed(3)})` : "none",
          transition: isCurrent && !isPinching ? `transform 180ms ${EASE}` : "none",
          transformOrigin: "center center",
        }}
      >
        {thumbUrl && !fullLoaded && (
          <Box
            component="img"
            src={thumbUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            data-lightbox-thumb={img.src}
            sx={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "contain",
              borderRadius: "8px",
              opacity: 1,
              userSelect: "none",
              WebkitUserDrag: "none",
              pointerEvents: "none",
            }}
          />
        )}
        <Box
          ref={imgRef}
          component="img"
          src={fullUrl}
          alt={img.alt}
          draggable={false}
          decoding="async"
          fetchPriority={isCurrent ? "high" : "auto"}
          data-lightbox-img={img.src}
          onDoubleClick={isCurrent ? onToggleZoom : undefined}
          onLoad={() => {
            markImageReady(fullUrl);
            setFullLoaded(true);
          }}
          sx={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "contain",
            borderRadius: "8px",
            opacity: fullLoaded ? 1 : 0,
            transition: skipFade ? "none" : "opacity 140ms ease",
            userSelect: "none",
            WebkitUserDrag: "none",
          }}
        />
      </Box>
    </Box>
  );
});

export function Lightbox({
  images,
  index,
  totalCount,
  onClose,
  onIndex,
  children,
}: {
  images: LightboxImage[];
  index: number;
  totalCount?: number;
  onClose: () => void;
  onIndex: (i: number) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [scale, setScale] = useState(1);
  const [isPinching, setIsPinching] = useState(false);

  const paperRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const prevBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const scaleRef = useRef(1);
  const lastDirRef = useRef<-1 | 1>(1);
  const pendingIdxRef = useRef<number | null>(null);
  const animatingRef = useRef(false);
  const closingRef = useRef(false);
  const transitionCleanupRef = useRef<(() => void) | null>(null);
  const lastTapRef = useRef<number>(0);
  const pinchRef = useRef<{ startDist: number; startScale: number } | null>(null);
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
    lastY: number;
    axis: "x" | "y" | null;
  } | null>(null);

  const safeIdx = images.length ? Math.min(Math.max(0, index), images.length - 1) : 0;

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  const clearPendingTransition = useCallback(() => {
    if (transitionCleanupRef.current) {
      transitionCleanupRef.current();
      transitionCleanupRef.current = null;
    }
  }, []);

  useEffect(() => () => clearPendingTransition(), [clearPendingTransition]);

  const applyDragStyles = useCallback(
    (dx: number, dy: number, transition = "none", fadeAlphaOverride?: number) => {
      const dismissScale = dy > 0 ? 1 - Math.min(0.14, dy / 1600) : 1;
      const backdropAlpha =
        fadeAlphaOverride !== undefined
          ? fadeAlphaOverride
          : 0.995 * Math.max(0.25, 1 - Math.max(0, dy) / 380);
      const chromeOpacity =
        fadeAlphaOverride !== undefined
          ? Math.min(1, fadeAlphaOverride / 0.995)
          : Math.max(0, 1 - Math.max(0, dy) / 220);
      const controlOpacity =
        fadeAlphaOverride !== undefined
          ? Math.min(1, fadeAlphaOverride / 0.995)
          : Math.max(0, 1 - Math.max(0, dy) / 180);

      const track = trackRef.current;
      if (track) {
        track.style.transition = transition;
        track.style.transform = `translate3d(${dx}px, ${dy}px, 0)${
          dismissScale !== 1 ? ` scale(${dismissScale.toFixed(3)})` : ""
        }`;
      }
      const paper = paperRef.current;
      if (paper) {
        paper.style.transition =
          transition === "none" ? "none" : `background-color ${SLIDE_MS}ms ease`;
        paper.style.backgroundColor = `rgba(10,10,12,${backdropAlpha.toFixed(3)})`;
      }
      const chromeTransition = transition === "none" ? "none" : "opacity 200ms ease";
      if (headerRef.current) {
        headerRef.current.style.transition = chromeTransition;
        headerRef.current.style.opacity = chromeOpacity.toFixed(3);
      }
      if (footerRef.current) {
        footerRef.current.style.transition = chromeTransition;
        footerRef.current.style.opacity = chromeOpacity.toFixed(3);
      }
      if (controlsRef.current) {
        controlsRef.current.style.transition = chromeTransition;
        controlsRef.current.style.opacity = controlOpacity.toFixed(3);
      }
      if (prevBtnRef.current) {
        prevBtnRef.current.style.transition = chromeTransition;
        prevBtnRef.current.style.opacity = controlOpacity.toFixed(3);
      }
      if (nextBtnRef.current) {
        nextBtnRef.current.style.transition = chromeTransition;
        nextBtnRef.current.style.opacity = controlOpacity.toFixed(3);
      }
    },
    [],
  );

  // Атомарный сброс позиции трека ДО отрисовки нового кадра — 0px и 0 кадров скачка.
  useLayoutEffect(() => {
    clearPendingTransition();
    pendingIdxRef.current = null;
    animatingRef.current = false;
    closingRef.current = false;
    scaleRef.current = 1;
    setScale(1);
    applyDragStyles(0, 0, "none");
  }, [safeIdx, applyDragStyles, clearPendingTransition]);

  // Направленная предзагрузка и декодирование соседних слайдов вне главного потока.
  useEffect(() => {
    if (!images.length) return;
    const d = lastDirRef.current;
    void preloadImageBatch(
      [images[safeIdx + d]?.src, images[safeIdx + 2 * d]?.src],
      { priority: "high", concurrency: 2 },
    );
    void preloadImageBatch(
      [
        images[safeIdx + 3 * d]?.src,
        images[safeIdx + 4 * d]?.src,
        images[safeIdx - d]?.src,
        images[safeIdx - 2 * d]?.src,
      ],
      { priority: "low", concurrency: 2 },
    );
  }, [images, safeIdx]);

  const getStageWidth = useCallback(
    () => stageRef.current?.getBoundingClientRect().width || window.innerWidth || 390,
    [],
  );

  const animateTo = useCallback(
    (dir: -1 | 1) => {
      if (closingRef.current || !images.length) return;
      const baseIdx = pendingIdxRef.current !== null ? pendingIdxRef.current : safeIdx;
      const next = baseIdx + dir;
      if (next < 0 || next >= images.length) return;

      lastDirRef.current = dir;
      clearPendingTransition();

      if (prefersReducedMotion()) {
        pendingIdxRef.current = null;
        animatingRef.current = false;
        onIndex(next);
        return;
      }

      if (pendingIdxRef.current !== null) {
        pendingIdxRef.current = next;
        onIndex(next);
        return;
      }

      const track = trackRef.current;
      const w = getStageWidth();
      pendingIdxRef.current = next;
      animatingRef.current = true;

      const commit = () => {
        clearPendingTransition();
        const targetIdx = pendingIdxRef.current;
        pendingIdxRef.current = null;
        animatingRef.current = false;
        if (targetIdx !== null && targetIdx !== safeIdx) {
          // Не сбрасываем transform здесь — useLayoutEffect([safeIdx]) сделает это атомарно до paint.
          onIndex(targetIdx);
        } else {
          applyDragStyles(0, 0, "none");
        }
      };

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        commit();
      };

      const onEnd = (e: TransitionEvent) => {
        if (e.target === track && e.propertyName === "transform") {
          finish();
        }
      };
      track?.addEventListener("transitionend", onEnd);
      const timer = window.setTimeout(finish, SLIDE_MS + 70);
      transitionCleanupRef.current = () => {
        track?.removeEventListener("transitionend", onEnd);
        window.clearTimeout(timer);
      };

      applyDragStyles(-dir * w, 0, `transform ${SLIDE_MS}ms ${EASE}`);
    },
    [safeIdx, images.length, clearPendingTransition, getStageWidth, applyDragStyles, onIndex],
  );

  const settleBack = useCallback(
    (ms = SLIDE_MS) => {
      clearPendingTransition();
      animatingRef.current = true;
      const track = trackRef.current;
      const onEnd = (e: TransitionEvent) => {
        if (e.target === track && e.propertyName === "transform") {
          clearPendingTransition();
          animatingRef.current = false;
          applyDragStyles(0, 0, "none");
        }
      };
      track?.addEventListener("transitionend", onEnd);
      const timer = window.setTimeout(() => {
        clearPendingTransition();
        animatingRef.current = false;
        applyDragStyles(0, 0, "none");
      }, ms + 60);
      transitionCleanupRef.current = () => {
        track?.removeEventListener("transitionend", onEnd);
        window.clearTimeout(timer);
      };
      applyDragStyles(0, 0, `transform ${ms}ms ${EASE}`);
    },
    [clearPendingTransition, applyDragStyles],
  );

  const dismissWithMotion = useCallback(
    (startDy: number) => {
      if (closingRef.current) return;
      closingRef.current = true;
      clearPendingTransition();
      if (prefersReducedMotion()) {
        onClose();
        return;
      }
      const track = trackRef.current;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearPendingTransition();
        onClose();
      };
      const onEnd = (e: TransitionEvent) => {
        if (e.target === track && e.propertyName === "transform") finish();
      };
      track?.addEventListener("transitionend", onEnd);
      const timer = window.setTimeout(finish, DISMISS_MS + 60);
      transitionCleanupRef.current = () => {
        track?.removeEventListener("transitionend", onEnd);
        window.clearTimeout(timer);
      };
      applyDragStyles(0, startDy + 140, `transform ${DISMISS_MS}ms ${EASE}`, 0);
    },
    [clearPendingTransition, applyDragStyles, onClose],
  );

  const toggleZoom = useCallback(() => {
    setScale((s) => {
      const next = s > 1 ? 1 : 2;
      scaleRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") animateTo(1);
      if (e.key === "ArrowLeft") animateTo(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [animateTo]);

  if (!images.length) return null;

  const slots: { idx: number; offset: number; img: LightboxImage | null }[] = [
    { idx: safeIdx - 1, offset: -100, img: safeIdx > 0 ? images[safeIdx - 1] : null },
    { idx: safeIdx, offset: 0, img: images[safeIdx] },
    { idx: safeIdx + 1, offset: 100, img: safeIdx < images.length - 1 ? images[safeIdx + 1] : null },
  ];

  return (
    <Dialog
      open
      fullScreen
      onClose={onClose}
      aria-label={t("lightbox.viewPhoto")}
      slots={{ transition: Fade }}
      slotProps={{
        transition: { timeout: 180 },
        paper: {
          ref: paperRef,
          sx: {
            bgcolor: "rgba(10,10,12,0.995)",
            color: "#fff",
            borderRadius: 0,
            overflow: "hidden",
          },
        },
      }}
    >
      <Box
        ref={headerRef}
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          p: 1.5,
        }}
      >
        <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.75)", pl: 1 }}>
          {safeIdx + 1} / {Math.max(totalCount ?? images.length, images.length)}
        </Typography>
        <Stack ref={controlsRef} direction="row" spacing={0.75} alignItems="center">
          <IconButton
            aria-label={t("lightbox.zoomOut")}
            onClick={() =>
              setScale((s) => {
                const next = Math.max(1, s - 0.5);
                scaleRef.current = next;
                return next;
              })
            }
            sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.1)" }}
          >
            <RemoveIcon />
          </IconButton>
          <IconButton
            aria-label={t("lightbox.zoomIn")}
            onClick={() =>
              setScale((s) => {
                const next = Math.min(4, s + 0.5);
                scaleRef.current = next;
                return next;
              })
            }
            sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.1)" }}
          >
            <AddIcon />
          </IconButton>
          <IconButton
            onClick={onClose}
            aria-label={t("lightbox.closeView")}
            sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.1)" }}
          >
            <CloseIcon />
          </IconButton>
        </Stack>
      </Box>

      <Box
        ref={stageRef}
        onTouchStart={(e) => {
          if (closingRef.current) return;
          if (e.touches.length === 2) {
            gestureRef.current = null;
            const d = touchDistance(e.touches[0], e.touches[1]);
            if (d > 0) {
              pinchRef.current = { startDist: d, startScale: scaleRef.current };
              setIsPinching(true);
            }
            return;
          }
          if (e.touches.length !== 1 || scaleRef.current > 1) return;
          if (pendingIdxRef.current !== null) {
            const committed = pendingIdxRef.current;
            clearPendingTransition();
            pendingIdxRef.current = null;
            animatingRef.current = false;
            onIndex(committed);
          } else {
            clearPendingTransition();
            animatingRef.current = false;
          }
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
          if (closingRef.current) return;
          if (e.touches.length === 2 && pinchRef.current) {
            const d = touchDistance(e.touches[0], e.touches[1]);
            if (d > 0) {
              const next = Math.min(
                4,
                Math.max(1, pinchRef.current.startScale * (d / pinchRef.current.startDist)),
              );
              scaleRef.current = next;
              setScale(next);
            }
            return;
          }
          const g = gestureRef.current;
          if (!g || e.touches.length !== 1 || scaleRef.current > 1) return;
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
            applyDragStyles(effectiveDx, 0, "none");
          } else if (g.axis === "y") {
            applyDragStyles(0, Math.max(0, dy > 0 ? dy : dy * 0.2), "none");
          }
        }}
        onTouchEnd={(e) => {
          if (pinchRef.current) {
            if (e.touches.length < 2) {
              pinchRef.current = null;
              setIsPinching(false);
              if (scaleRef.current < 1.05) {
                scaleRef.current = 1;
                setScale(1);
              }
            }
            return;
          }
          const g = gestureRef.current;
          gestureRef.current = null;
          if (!g || scaleRef.current > 1 || closingRef.current) return;
          const dt = Math.max(1, performance.now() - g.startTime);
          const dx = g.lastX - g.startX;
          const dy = g.lastY - g.startY;
          if (g.axis === null) {
            const now = performance.now();
            if (now - lastTapRef.current < 280) {
              toggleZoom();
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
            dismissWithMotion(Math.max(0, dy));
          } else {
            settleBack(240);
          }
        }}
        onTouchCancel={() => {
          pinchRef.current = null;
          setIsPinching(false);
          gestureRef.current = null;
          if (!closingRef.current) settleBack(240);
        }}
        sx={{
          position: "relative",
          flex: 1,
          overflow: scale > 1 ? "auto" : "hidden",
          touchAction: scale > 1 ? "pan-x pan-y" : "none",
        }}
      >
        <Box
          ref={trackRef}
          sx={{
            position: "absolute",
            inset: 0,
            transform: "translate3d(0px, 0px, 0)",
            willChange: "transform",
          }}
        >
          {slots.map((slot) =>
            slot.img ? (
              <LightboxSlide
                key={`${slot.idx}-${slot.img.src}`}
                img={slot.img}
                offsetPercent={slot.offset}
                isCurrent={slot.offset === 0}
                scale={slot.offset === 0 ? scale : 1}
                isPinching={slot.offset === 0 && isPinching}
                onToggleZoom={toggleZoom}
              />
            ) : (
              <Box
                key={`empty-${slot.offset}`}
                sx={{
                  position: "absolute",
                  inset: 0,
                  transform: `translate3d(${slot.offset}%, 0, 0)`,
                  pointerEvents: "none",
                }}
              />
            ),
          )}
        </Box>

        {images.length > 1 && (
          <>
            <IconButton
              ref={prevBtnRef}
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
                bgcolor: "rgba(10,10,12,0.72)",
                border: "1px solid rgba(255,255,255,0.24)",
                backdropFilter: "blur(6px)",
                "&:hover": { bgcolor: "rgba(10,10,12,0.88)" },
                "&.Mui-disabled": { color: "rgba(255,255,255,0.3)", bgcolor: "rgba(10,10,12,0.35)" },
              }}
            >
              <ChevronLeftIcon />
            </IconButton>
            <IconButton
              ref={nextBtnRef}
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
                bgcolor: "rgba(10,10,12,0.72)",
                border: "1px solid rgba(255,255,255,0.24)",
                backdropFilter: "blur(6px)",
                "&:hover": { bgcolor: "rgba(10,10,12,0.88)" },
                "&.Mui-disabled": { color: "rgba(255,255,255,0.3)", bgcolor: "rgba(10,10,12,0.35)" },
              }}
            >
              <ChevronRightIcon />
            </IconButton>
          </>
        )}
      </Box>

      {children && (
        <Box
          ref={footerRef}
          sx={{
            display: "flex",
            justifyContent: "center",
            pb: "max(16px, env(safe-area-inset-bottom))",
            px: 2,
          }}
        >
          {children}
        </Box>
      )}
    </Dialog>
  );
}
