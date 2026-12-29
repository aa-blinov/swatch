import Alert from "@mui/material/Alert";
import Snackbar from "@mui/material/Snackbar";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useEffect, useRef, useState } from "react";

import type { ToastKind } from "../lib/hooks";

interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

export function ToastHost({ bottomOffset = 92 }: { bottomOffset?: number }) {
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const [queue, setQueue] = useState<ToastItem[]>([]);
  const lastRef = useRef<{ message: string; kind: ToastKind; at: number } | null>(null);

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<string | { message: string; kind: ToastKind }>).detail;
      const value = typeof detail === "string" ? { message: detail, kind: "success" as ToastKind } : detail;
      const now = Date.now();
      if (
        lastRef.current &&
        lastRef.current.message === value.message &&
        lastRef.current.kind === value.kind &&
        now - lastRef.current.at < 800
      ) {
        return;
      }
      lastRef.current = { message: value.message, kind: value.kind, at: now };
      setQueue((prev) => [...prev, { id: now + Math.random(), text: value.message, kind: value.kind }]);
    };
    window.addEventListener("swatch-toast", onToast);
    return () => window.removeEventListener("swatch-toast", onToast);
  }, []);

  const current = queue[0] || null;
  const closeCurrent = () => setQueue((prev) => prev.slice(1));

  return (
    <Snackbar
      open={!!current}
      autoHideDuration={3200}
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
        bottom: isDesktop ? 24 : `calc(${bottomOffset}px + env(safe-area-inset-bottom))`,
        zIndex: (t) => t.zIndex.snackbar + 20,
      }}
    >
      {current ? (
        <Alert
          onClose={closeCurrent}
          severity={current.kind === "error" ? "error" : current.kind === "info" ? "info" : "success"}
          variant="filled"
          role={current.kind === "error" ? "alert" : "status"}
          sx={{ width: "100%", borderRadius: 3 }}
        >
          {current.text}
        </Alert>
      ) : undefined}
    </Snackbar>
  );
}
