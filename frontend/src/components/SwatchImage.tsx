import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import TextureOutlinedIcon from "@mui/icons-material/TextureOutlined";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useLayoutEffect, useRef, useState } from "react";

import { isImageReady, markImageReady } from "../lib/imagePreload";
import { apiUrl } from "../platform";

/**
 * Единое изображение/заглушка с фиксированной пропорцией (по умолчанию 4:5).
 * Устраняет скачки высоты карточек и обрезку текста на маленьких превью.
 */
export function SwatchImage({
  src,
  alt,
  aspectRatio = "4 / 5",
  compact = false,
  isPdf = false,
  borderRadius = 0,
  priority = false,
}: {
  src?: string | null;
  alt: string;
  aspectRatio?: string;
  compact?: boolean;
  isPdf?: boolean;
  borderRadius?: number | string;
  priority?: boolean | "high" | "eager";
}) {
  const theme = useTheme();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const resolvedSrc = src ? apiUrl(src) : null;
  const isHigh = priority === true || priority === "high";
  const isEager = Boolean(priority);
  const [loaded, setLoaded] = useState(() => Boolean(resolvedSrc && isImageReady(resolvedSrc)));
  const [wasWarmOnMount, setWasWarmOnMount] = useState(loaded);
  const [errored, setErrored] = useState(false);

  useLayoutEffect(() => {
    setErrored(false);
    const warm =
      Boolean(resolvedSrc && isImageReady(resolvedSrc)) ||
      Boolean(imgRef.current?.complete && imgRef.current.naturalWidth > 0);
    if (warm) {
      if (resolvedSrc) markImageReady(resolvedSrc);
      setWasWarmOnMount(true);
      setLoaded(true);
    } else {
      setWasWarmOnMount(false);
      setLoaded(false);
    }
  }, [resolvedSrc]);

  if (isPdf) {
    return (
      <Box
        sx={{
          aspectRatio,
          width: "100%",
          borderRadius,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 1,
          bgcolor: theme.md3.secondaryContainer,
          color: theme.md3.onSecondaryContainer,
          px: 2,
          textAlign: "center",
        }}
      >
        <DescriptionOutlinedIcon sx={{ fontSize: compact ? 24 : 44, opacity: 0.9 }} />
        {!compact && (
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            PDF
          </Typography>
        )}
      </Box>
    );
  }

  if (src && !errored) {
    return (
      <Box
        sx={{
          position: "relative",
          aspectRatio,
          width: "100%",
          overflow: "hidden",
          isolation: "isolate",
          borderRadius,
          bgcolor: theme.md3.surfaceContainer,
        }}
      >
        {!loaded && (
          <Skeleton
            variant="rectangular"
            animation="wave"
            sx={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
          />
        )}
        <Box
          ref={imgRef}
          component="img"
          src={resolvedSrc ?? ""}
          alt={alt}
          loading={isEager ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={isHigh ? "high" : "auto"}
          onLoad={() => {
            if (resolvedSrc) markImageReady(resolvedSrc);
            setLoaded(true);
          }}
          onError={() => setErrored(true)}
          sx={{
            position: "absolute",
            inset: 0,
            zIndex: 1,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            opacity: wasWarmOnMount || isHigh || loaded ? 1 : 0,
            transition: wasWarmOnMount || isHigh ? "none" : "opacity var(--sw-fast) ease",
          }}
        />
      </Box>
    );
  }

  return (
    <Box
      sx={{
        aspectRatio,
        width: "100%",
        borderRadius,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 0.75,
        px: compact ? 0.5 : 2,
        textAlign: "center",
        bgcolor: theme.md3.surfaceContainerLow,
        color: theme.md3.onSurfaceVariant,
        borderBottom: compact || borderRadius ? "none" : `1px solid ${theme.md3.outlineVariant}`,
        overflow: "hidden",
      }}
    >
      <TextureOutlinedIcon sx={{ fontSize: compact ? 20 : 28, opacity: 0.45 }} />
    </Box>
  );
}
