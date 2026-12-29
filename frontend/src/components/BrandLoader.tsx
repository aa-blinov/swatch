import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useTranslation } from "react-i18next";

import { Logo } from "./Logo";

export function BrandLoader() {
  const { t } = useTranslation();
  const theme = useTheme();

  return (
    <Box
      role="status"
      aria-live="polite"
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
      <Stack spacing={2.5} alignItems="center" sx={{ textAlign: "center" }}>
        <Logo size={136} animated="loading" />
        <Typography variant="h4" sx={{ fontWeight: 600, color: theme.md3.onSurface }}>
          {t("brand.name")}
        </Typography>
      </Stack>
    </Box>
  );
}
