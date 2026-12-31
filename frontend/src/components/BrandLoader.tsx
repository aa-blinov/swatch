import Box from "@mui/material/Box";
import { useTranslation } from "../lib/i18n";

import { Logo } from "./Logo";

export function BrandLoader() {
  const { t } = useTranslation();

  return (
    <Box
      role="status"
      aria-live="polite"
      aria-label={t("brand.name")}
      // Там же, где логотип заставки из index.html: по центру экрана, а не страницы
      sx={{
        position: "fixed",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <Logo size={136} animated="loading" />
    </Box>
  );
}
