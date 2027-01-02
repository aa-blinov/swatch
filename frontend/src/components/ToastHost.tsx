import CloseIcon from "@mui/icons-material/Close";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useEffect, useRef, useState } from "react";

import { useTranslation } from "../lib/i18n";
import type { ToastKind, ToastOptions } from "../lib/hooks";

interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  durationMs?: number;
}

type ToastDetail = string | ({ message: string; kind?: ToastKind } & Omit<ToastOptions, "kind">);

export function ToastHost({ bottomOffset = 92 }: { bottomOffset?: number }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const [queue, setQueue] = useState<ToastItem[]>([]);
  const lastRef = useRef<{ message: string; kind: ToastKind; at: number } | null>(null);
  const handledRef = useRef<Set<number>>(new Set());

  const settleDismiss = (item: ToastItem) => {
    if (handledRef.current.has(item.id)) return;
    handledRef.current.add(item.id);
    item.onDismiss?.();
  };

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      const value =
        typeof detail === "string"
          ? { message: detail, kind: "success" as ToastKind }
          : { ...detail, kind: detail.kind ?? ("success" as ToastKind) };
      const now = Date.now();
      if (
        !value.actionLabel &&
        lastRef.current &&
        lastRef.current.message === value.message &&
        lastRef.current.kind === value.kind &&
        now - lastRef.current.at < 800
      ) {
        return;
      }
      lastRef.current = { message: value.message, kind: value.kind, at: now };
      const nextItem: ToastItem = {
        id: now + Math.random(),
        text: value.message,
        kind: value.kind,
        actionLabel: value.actionLabel,
        onAction: value.onAction,
        onDismiss: value.onDismiss,
        durationMs: value.durationMs,
      };
      value.signal?.addEventListener("abort", () => setQueue((prev) => prev.filter((x) => x.id !== nextItem.id)));
      setQueue((prev) => {
        // Предложение (info) не вытесняет «Отменить» и «Повторить», а ждёт за ними.
        // Прошлое «сохранено» новое сообщение сменяет сразу, а непрочитанную ошибку нет
        if (prev.length > 0 && (prev[0].actionLabel || prev[0].kind !== "error") && nextItem.kind !== "info") {
          settleDismiss(prev[0]);
          return [nextItem, ...prev.slice(1)];
        }
        return [...prev, nextItem];
      });
    };
    window.addEventListener("swatch-toast", onToast);
    return () => window.removeEventListener("swatch-toast", onToast);
  }, []);

  const current = queue[0] || null;
  const closeCurrent = () => {
    if (current) settleDismiss(current);
    setQueue((prev) => prev.slice(1));
  };
  const handleAction = () => {
    if (!current || handledRef.current.has(current.id)) return;
    handledRef.current.add(current.id);
    current.onAction?.();
    setQueue((prev) => prev.slice(1));
  };

  const inverseBg = theme.md3.onSurface;
  const inverseFg =
    theme.palette.mode === "light" ? theme.md3.surfaceContainerLow : theme.md3.surfaceContainerLowest;
  const actionColor = theme.md3.primaryContainer;

  const calm = current?.kind === "info";

  return (
    <Snackbar
      key={current?.id ?? "empty"}
      open={!!current}
      autoHideDuration={current?.durationMs ?? (current?.actionLabel ? 5000 : 3200)}
      onClose={(_e, reason) => {
        if (reason === "clickaway") return;
        closeCurrent();
      }}
      anchorOrigin={
        isDesktop
          ? { vertical: "bottom", horizontal: "right" }
          : { vertical: "bottom", horizontal: "center" }
      }
      sx={{
        bottom: isDesktop ? 24 : `calc(${bottomOffset}px + env(safe-area-inset-bottom) + var(--kb, 0px))`,
        left: isDesktop ? undefined : 16,
        right: isDesktop ? 24 : 16,
        zIndex: (t) => t.zIndex.snackbar + 20,
      }}
    >
      {current ? (
        current.actionLabel ? (
          <Paper
            elevation={6}
            role="status"
            aria-live="polite"
            sx={{
              width: "100%",
              minWidth: isDesktop ? 320 : undefined,
              maxWidth: isDesktop ? 420 : "100%",
              px: 2,
              py: 1,
              borderRadius: "12px",
              bgcolor: calm ? theme.md3.primaryContainer : inverseBg,
              color: calm ? theme.md3.onPrimaryContainer : inverseFg,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 1.5,
            }}
          >
            <Typography variant="body2" sx={{ color: "inherit", flex: 1 }}>
              {current.text}
            </Typography>
            <Button
              size="small"
              variant="text"
              onClick={handleAction}
              sx={{
                color: calm ? "inherit" : actionColor,
                fontWeight: 600,
                minWidth: "auto",
                px: 1,
                flexShrink: 0,
                "&:hover": { bgcolor: alpha(calm ? theme.md3.onPrimaryContainer : inverseFg, 0.1) },
              }}
            >
              {current.actionLabel}
            </Button>
            {calm && (
              <IconButton size="small" color="inherit" aria-label={t("common.close")} onClick={closeCurrent} sx={{ ml: -1, mr: -1 }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            )}
          </Paper>
        ) : (
          <Alert
            onClose={closeCurrent}
            severity={current.kind === "error" ? "error" : current.kind === "info" ? "info" : "success"}
            variant="filled"
            role={current.kind === "error" ? "alert" : "status"}
            sx={{
              width: "100%",
              borderRadius: "12px",
              ...(calm && { bgcolor: theme.md3.primaryContainer, color: theme.md3.onPrimaryContainer }),
            }}
          >
            {current.text}
          </Alert>
        )
      ) : undefined}
    </Snackbar>
  );
}
