import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";

export function Logo({
  size = 116,
  animated = "idle",
}: {
  size?: number;
  animated?: "idle" | "loading" | false;
}) {
  const theme = useTheme();
  const src = size > 64 ? "/logo-f04.png" : "/logo-f04-128.png";
  const ringSize = size + 20;

  return (
    <Box
      className={animated === "idle" ? "sw-logo-anim" : undefined}
      sx={{
        position: "relative",
        width: animated === "loading" ? ringSize : size,
        height: animated === "loading" ? ringSize : size,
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
      {animated === "loading" && (
        <svg
          className="sw-logo-ring"
          width={ringSize}
          height={ringSize}
          viewBox={`0 0 ${ringSize} ${ringSize}`}
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            animation: "swStitchSpin 14s linear infinite",
          }}
        >
          <circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={ringSize / 2 - 2}
            fill="none"
            stroke="#B5924C"
            strokeWidth="1.75"
            strokeDasharray="4 6"
            strokeLinecap="round"
            opacity="0.9"
          />
        </svg>
      )}
      <Box
        className={animated === "loading" ? "sw-logo-anim" : undefined}
        sx={{
          position: "relative",
          width: size,
          height: size,
          borderRadius: "50%",
          overflow: "hidden",
          flexShrink: 0,
          boxShadow:
            theme.palette.mode === "dark"
              ? "0 0 0 1px rgba(255,255,255,0.14)"
              : undefined,
          animation:
            animated === "loading"
              ? "swLogoBreathe 2.2s ease-in-out infinite"
              : undefined,
        }}
      >
        <img
          src={src}
          width={size}
          height={size}
          alt=""
          aria-hidden="true"
          decoding="async"
          style={{
            display: "block",
            width: size,
            height: size,
            borderRadius: "50%",
            objectFit: "contain",
          }}
        />
        {animated === "idle" && (
          <Box
            className="sw-logo-sheen"
            aria-hidden="true"
            sx={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              background:
                "linear-gradient(105deg, rgba(255,255,255,0) 0%, rgba(246,232,190,0.68) 48%, rgba(255,255,255,0) 100%)",
              animation: "swGoldSheen 6.5s ease-in-out infinite",
            }}
          />
        )}
      </Box>
    </Box>
  );
}
