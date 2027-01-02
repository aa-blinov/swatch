import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import Box from "@mui/material/Box";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useTranslation } from "../lib/i18n";

import { useActiveUploads } from "../lib/uploadProgress";

/**
 * Компактная плавающая карточка прогресса загрузки иллюстраций и фотографий.
 */
export function UploadProgressHost({ bottomOffset = 88 }: { bottomOffset?: number }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const uploads = useActiveUploads();

  if (uploads.length === 0) return null;

  return (
    <Box
      role="status"
      aria-live="polite"
      sx={{
        position: "fixed",
        right: { xs: 16, md: 24 },
        left: { xs: 16, md: "auto" },
        bottom: { xs: bottomOffset, md: 24 },
        width: { md: 340 },
        zIndex: 1150,
        pointerEvents: "none",
      }}
    >
      <Stack spacing={1}>
        {uploads.map((item) => {
          const statusText =
            item.phase === "done"
              ? t("Загружено")
              : item.phase === "error"
                ? t("Ошибка загрузки")
                : item.phase === "processing"
                  ? t("Обработка…")
                  : `${t(item.previewUrl ? "Загрузка иллюстрации…" : "Загрузка файла…")} ${item.percent}%`;

          return (
            <Paper
              key={item.id}
              elevation={3}
              sx={{
                p: 1.25,
                borderRadius: "16px",
                bgcolor: theme.md3.surfaceContainerHigh,
                color: theme.md3.onSurface,
                pointerEvents: "auto",
                border: `1px solid ${theme.md3.outlineVariant}`,
              }}
            >
              <Stack direction="row" spacing={1.25} alignItems="center">
                <Box
                  sx={{
                    width: 44,
                    height: 44,
                    borderRadius: "8px",
                    overflow: "hidden",
                    flexShrink: 0,
                    bgcolor: theme.md3.surfaceContainer,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {item.previewUrl ? (
                    <Box
                      component="img"
                      src={item.previewUrl}
                      alt=""
                      sx={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    <ImageOutlinedIcon fontSize="small" color="action" />
                  )}
                </Box>
                <Stack spacing={0.5} sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between">
                    <Typography variant="caption" className="tabular-nums" noWrap sx={{ fontWeight: 600, minWidth: 0 }}>
                      {statusText}
                    </Typography>
                    {item.phase === "done" && (
                      <CheckCircleOutlineIcon sx={{ fontSize: 16, color: theme.md3.success, flexShrink: 0 }} />
                    )}
                    {item.phase === "error" && (
                      <ErrorOutlineIcon sx={{ fontSize: 16, color: theme.palette.error.main, flexShrink: 0 }} />
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: "0.6875rem" }}>
                    {item.fileName}
                  </Typography>
                  <LinearProgress
                    variant={item.phase === "processing" ? "indeterminate" : "determinate"}
                    value={item.phase === "done" ? 100 : item.percent}
                    color={item.phase === "error" ? "error" : item.phase === "done" ? "success" : "primary"}
                    sx={{ height: 6 }}
                  />
                </Stack>
              </Stack>
            </Paper>
          );
        })}
      </Stack>
    </Box>
  );
}
