import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { useTranslation } from "../lib/i18n";

import { Logo } from "./Logo";

export function BrandLoader() {
  const { t } = useTranslation();
  const theme = useTheme();

  return (
    <Box
      role="status"
      aria-live="polite"
      aria-label={t("brand.name")}
      sx={{
        minHeight: "70dvh",
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        bgcolor: theme.palette.background.default,
        p: 3,
      }}
    >
      <Logo size={136} animated="loading" />
    </Box>
  );
}
