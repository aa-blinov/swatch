import { useTheme } from "@mui/material/styles";

export function Logo({ size = 36 }: { size?: number }) {
  const theme = useTheme();
  const src = size > 64 ? "/logo-f04.png" : "/logo-f04-128.png";
  return (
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
        flexShrink: 0,
        borderRadius: "50%",
        objectFit: "contain",
        boxShadow: theme.palette.mode === "dark" ? "0 0 0 1px rgba(255,255,255,0.14)" : undefined,
      }}
    />
  );
}
