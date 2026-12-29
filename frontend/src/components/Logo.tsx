import { useTheme } from "@mui/material/styles";

export function Logo({ size = 36 }: { size?: number }) {
  const theme = useTheme();
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ display: "block", flexShrink: 0 }}>
      <g transform="rotate(-8 50 50) translate(6 6) scale(.88)">
        <path
          d="M8.0 0.0 L16.4 4.5 L24.8 0.0 L33.2 4.5 L41.6 0.0 L50.0 4.5 L58.4 0.0 L66.8 4.5 L75.2 0.0 L83.6 4.5 L92.0 0.0 L100.0 8.0 L95.5 16.4 L100.0 24.8 L95.5 33.2 L100.0 41.6 L95.5 50.0 L100.0 58.4 L95.5 66.8 L100.0 75.2 L95.5 83.6 L100.0 92.0 L92.0 100.0 L83.6 95.5 L75.2 100.0 L66.8 95.5 L58.4 100.0 L50.0 95.5 L41.6 100.0 L33.2 95.5 L24.8 100.0 L16.4 95.5 L8.0 100.0 L0.0 92.0 L4.5 83.6 L0.0 75.2 L4.5 66.8 L0.0 58.4 L4.5 50.0 L0.0 41.6 L4.5 33.2 L0.0 24.8 L4.5 16.4 L0.0 8.0Z"
          fill={theme.palette.primary.main}
          stroke={theme.palette.primary.main}
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M22 50 H78"
          stroke={theme.palette.primary.contrastText}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="9 6.5"
          fill="none"
        />
      </g>
    </svg>
  );
}
