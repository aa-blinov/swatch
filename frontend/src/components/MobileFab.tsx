import AddIcon from "@mui/icons-material/Add";
import Fab from "@mui/material/Fab";
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useQuery } from "@tanstack/react-query";

export function MobileFab({
  label,
  onClick,
  onPreload,
  ariaLabel,
}: {
  label: string;
  onClick: () => void;
  onPreload?: () => void;
  ariaLabel?: string;
}) {
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  const { data: activeSession } = useQuery<unknown>({
    queryKey: ["active-session"],
    enabled: false,
  });

  if (isDesktop) return null;

  const hasSession = Boolean(activeSession);

  return (
    <Fab
      className="hide-on-keyboard"
      color="primary"
      variant="extended"
      aria-label={ariaLabel || label}
      onClick={onClick}
      onMouseEnter={onPreload}
      onTouchStart={onPreload}
      sx={{
        position: "fixed",
        right: 16,
        bottom: hasSession
          ? "calc(148px + env(safe-area-inset-bottom))"
          : "calc(84px + env(safe-area-inset-bottom))",
        // Плавно уступает место плашке таймера
        transition: "bottom var(--sw-move) var(--sw-ease), background-color var(--sw-fast) ease",
        zIndex: 1140,
        borderRadius: 999,
        px: 2.25,
        height: 48,
        textTransform: "none",
        fontWeight: 600,
        gap: 0.75,
        boxShadow:
          theme.palette.mode === "dark"
            ? "0 4px 14px rgba(0,0,0,0.5)"
            : `0 4px 14px ${alpha(theme.md3.onSurface, 0.22)}`,
      }}
    >
      <AddIcon fontSize="small" />
      {label}
    </Fab>
  );
}
