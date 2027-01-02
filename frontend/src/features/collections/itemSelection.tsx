import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import { useState, type KeyboardEvent, type MouseEvent } from "react";

import { useTranslation } from "../../lib/i18n";

/** Режим выбора элементов: null, пока выключен. Карточка получает cardProps(id) и <PickMark />. */
export function useItemSelection() {
  const [picked, setPicked] = useState<string[] | null>(null);
  const toggle = (id: string) =>
    setPicked((prev) => (prev?.includes(id) ? prev.filter((x) => x !== id) : [...(prev || []), id]));

  const cardProps = (id: string) =>
    picked
      ? {
          role: "checkbox",
          "aria-checked": picked.includes(id),
          tabIndex: 0,
          // capture: нажатие в любое место карточки выбирает её, а не открывает фото, ткань или меню
          onClickCapture: (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            toggle(id);
          },
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key !== " " && e.key !== "Enter") return;
            e.preventDefault();
            toggle(id);
          },
        }
      : {};

  return { picked, setPicked, cardProps };
}

export function PickMark({ picked, id }: { picked: string[] | null; id: string }) {
  const theme = useTheme();
  if (!picked) return null;
  const on = picked.includes(id);
  const Icon = on ? CheckCircleIcon : RadioButtonUncheckedIcon;
  return (
    <Box
      aria-hidden
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 3,
        borderRadius: "inherit",
        cursor: "pointer",
        border: `3px solid ${on ? theme.palette.primary.main : "transparent"}`,
        bgcolor: on ? alpha(theme.palette.primary.main, 0.18) : "transparent",
      }}
    >
      <Icon
        sx={{
          position: "absolute",
          top: 5,
          right: 5,
          fontSize: 32, // ровно закрывает кнопку «⋮» под собой
          borderRadius: "50%",
          color: on ? theme.palette.primary.main : theme.md3.outline,
          bgcolor: "background.paper",
        }}
      />
    </Box>
  );
}

export function SelectionBar({ count, onCancel, onMove }: { count: number; onCancel: () => void; onMove: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  return (
    <Box
      role="region"
      aria-label={t("Выбор элементов")}
      sx={{
        position: "fixed",
        bottom: { xs: 0, md: 24 },
        left: { xs: 0, md: "50%" },
        right: { xs: 0, md: "auto" },
        transform: { md: "translateX(-50%)" },
        width: { md: 460 },
        zIndex: 1165, // поверх нижнего меню
        px: 2,
        pt: 1.25,
        pb: { xs: "max(12px, env(safe-area-inset-bottom))", md: 1.25 },
        bgcolor: theme.palette.background.paper,
        borderTop: `1px solid ${theme.md3.outlineVariant}`,
        borderRadius: { md: 999 },
        boxShadow: { md: 6 },
        display: "flex",
        alignItems: "center",
        gap: 1,
      }}
    >
      <Button color="inherit" onClick={onCancel} sx={{ minHeight: 46, px: 1.5 }}>
        {t("common.cancel")}
      </Button>
      <Typography variant="body2" color="text.secondary" role="status" noWrap sx={{ flex: 1, textAlign: "center" }}>
        {count > 0 ? t("Выбрано: {{count}}", { count }) : t("Отметьте нужное")}
      </Typography>
      <Button
        variant="contained"
        disabled={count === 0}
        startIcon={<DriveFileMoveOutlinedIcon />}
        onClick={onMove}
        sx={{ minHeight: 46, px: 2, "@media (max-width: 359.95px)": { "& .MuiButton-startIcon": { display: "none" } } }}
      >
        {t("Перенести")}
      </Button>
    </Box>
  );
}
