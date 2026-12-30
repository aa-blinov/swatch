import AddIcon from "@mui/icons-material/Add";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import CloseIcon from "@mui/icons-material/Close";
import RemoveIcon from "@mui/icons-material/Remove";
import Box from "@mui/material/Box";
import Dialog from "@mui/material/Dialog";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "../lib/i18n";

import { apiUrl } from "../platform";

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
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    setScale(1);
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") onIndex(Math.min(images.length - 1, index + 1));
      if (e.key === "ArrowLeft") onIndex(Math.max(0, index - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, images.length, onIndex]);

  if (!images.length) return null;
  const safeIdx = Math.min(Math.max(0, index), images.length - 1);
  const current = images[safeIdx];

  return (
    <Dialog
      open
      fullScreen
      onClose={onClose}
      aria-label={t("lightbox.viewPhoto")}
      PaperProps={{
        sx: {
          bgcolor: "rgba(10,10,12,0.96)",
          color: "#fff",
          borderRadius: 0,
        },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", p: 1.5 }}>
        <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.75)", pl: 1 }}>
          {safeIdx + 1} / {Math.max(totalCount ?? images.length, images.length)}
        </Typography>
        <IconButton onClick={onClose} aria-label={t("lightbox.closeView")} sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.1)" }}>
          <CloseIcon />
        </IconButton>
      </Box>

      <Box
        onTouchStart={(e) => {
          if (e.touches.length === 1 && scale === 1) {
            touchStartXRef.current = e.touches[0].clientX;
          } else {
            touchStartXRef.current = null;
          }
        }}
        onTouchEnd={(e) => {
          if (touchStartXRef.current !== null && scale === 1 && images.length > 1) {
            const dx = e.changedTouches[0].clientX - touchStartXRef.current;
            touchStartXRef.current = null;
            if (dx < -50) onIndex(Math.min(images.length - 1, safeIdx + 1));
            else if (dx > 50) onIndex(Math.max(0, safeIdx - 1));
          } else {
            touchStartXRef.current = null;
          }
        }}
        sx={{
          position: "relative",
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "auto",
          px: 2,
          pb: 2,
        }}
      >
        <Box
          component="img"
          src={apiUrl(current.src)}
          alt={current.alt}
          onDoubleClick={() => setScale((s) => (s > 1 ? 1 : 2))}
          sx={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            transform: `scale(${scale})`,
            transition: "transform 180ms ease",
            userSelect: "none",
          }}
        />
        {images.length > 1 && (
          <>
            <IconButton
              aria-label={t("lightbox.previous")}
              disabled={safeIdx === 0}
              onClick={() => onIndex(Math.max(0, safeIdx - 1))}
              sx={{
                position: "absolute",
                left: 8,
                top: "50%",
                transform: "translateY(-50%)",
                color: "#fff",
                bgcolor: "rgba(255,255,255,0.12)",
                "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" },
              }}
            >
              <ChevronLeftIcon />
            </IconButton>
            <IconButton
              aria-label={t("lightbox.next")}
              disabled={safeIdx === images.length - 1}
              onClick={() => onIndex(Math.min(images.length - 1, safeIdx + 1))}
              sx={{
                position: "absolute",
                right: 8,
                top: "50%",
                transform: "translateY(-50%)",
                color: "#fff",
                bgcolor: "rgba(255,255,255,0.12)",
                "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" },
              }}
            >
              <ChevronRightIcon />
            </IconButton>
          </>
        )}
        <Stack spacing={1} sx={{ position: "absolute", right: 12, bottom: 12 }}>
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
        <Box sx={{ display: "flex", justifyContent: "center", pb: "max(16px, env(safe-area-inset-bottom))", px: 2 }}>
          {children}
        </Box>
      )}
    </Dialog>
  );
}
