import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import type { ReactNode } from "react";

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon?: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Box
      sx={{
        py: { xs: 5, sm: 7 },
        px: 3,
        textAlign: "center",
        borderRadius: "16px",
        bgcolor: theme.md3.surfaceContainerLow,
        border: `1px dashed ${theme.md3.outlineVariant}`,
      }}
    >
      <Stack spacing={1.5} alignItems="center">
        {icon && (
          <Box
            sx={{
              width: 56,
              height: 56,
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              bgcolor: theme.md3.primaryContainer,
              color: theme.md3.onPrimaryContainer,
            }}
          >
            {icon}
          </Box>
        )}
        <Typography variant="h3">{title}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 360 }}>
          {text}
        </Typography>
        {action && <Box sx={{ pt: 1 }}>{action}</Box>}
      </Stack>
    </Box>
  );
}
