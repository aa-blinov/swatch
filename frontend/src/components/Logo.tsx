import Box from "@mui/material/Box";

import { LogoMark } from "./LogoMark";

export function Logo({
  size = 116,
  animated = "idle",
}: {
  size?: number;
  animated?: "idle" | "loading" | false;
}) {
  const height = animated === "loading" ? Math.round(size * 0.98) : Math.round(size * 0.84);

  return (
    <Box
      className={animated === "idle" ? "sw-logo-anim" : undefined}
      sx={{
        position: "relative",
        width: size,
        height,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        animation:
          animated === "idle"
            ? "swLogoEnter 520ms cubic-bezier(0.22, 1, 0.36, 1) both"
            : undefined,
        transition: animated === "idle" ? "transform 240ms ease" : undefined,
        "&:hover": animated === "idle" ? { transform: "scale(1.025)" } : undefined,
      }}
    >
      <LogoMark size={size} animated={animated} />
    </Box>
  );
}
