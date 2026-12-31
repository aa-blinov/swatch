import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import type { ReactNode } from "react";
import { useTranslation } from "../lib/i18n";

export function MobileBottomBar({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  if (isDesktop) return null;

  return (
    <Box
      className="hide-on-keyboard"
      role="region"
      aria-label={t("Действия")}
      sx={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 1160,
        px: 2,
        pt: 1.25,
        pb: "max(12px, env(safe-area-inset-bottom))",
        bgcolor: theme.palette.background.paper,
        borderTop: `1px solid ${theme.md3.outlineVariant}`,
        display: "flex",
        alignItems: "center",
        gap: 1,
      }}
    >
      {children}
    </Box>
  );
}
