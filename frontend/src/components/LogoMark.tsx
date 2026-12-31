import { useTheme } from "@mui/material/styles";

import { CAT_BODY_DATA_URI, CAT_TAIL_DATA_URI } from "./catAssets";

export function LogoMark({
  size,
  animated = false,
}: {
  size: number;
  animated?: "idle" | "loading" | false;
}) {
  const isDark = useTheme().palette.mode === "dark";
  const isLoading = animated === "loading";
  const isIdle = animated === "idle";
  const showSparkles = isLoading || (isIdle && size >= 96);
  const height = isLoading ? Math.round(size * 0.98) : Math.round(size * 0.84);

  const rootClasses = ["sw-cat-mark"];
  if (isDark) rootClasses.push("sw-cat-dark");
  if (isLoading) rootClasses.push("sw-cat-load");
  else if (isIdle) rootClasses.push("sw-cat-idle");

  return (
    <span
      className={rootClasses.join(" ")}
      aria-hidden="true"
      style={{
        width: size,
        height,
        flexShrink: 0,
      }}
    >
      {showSparkles ? (
        <span className="sw-cat-sparkles" aria-hidden="true">
          <svg className="sw-cat-sp sw-cat-sp-1" viewBox="0 0 24 24">
            <path d="M12 2 Q13.5 10.5 22 12 Q13.5 13.5 12 22 Q10.5 13.5 2 12 Q10.5 10.5 12 2 Z" fill="#DFAF45" />
          </svg>
          <svg className="sw-cat-sp sw-cat-sp-2" viewBox="0 0 24 24">
            <path
              d="M12 20.3c-.3 0-.6-.1-.8-.3C6.2 15.8 3 12.9 3 9.2 3 6.5 5.1 4.5 7.7 4.5c1.6 0 3.1.8 4.3 2.1 1.2-1.3 2.7-2.1 4.3-2.1 2.6 0 4.7 2 4.7 4.7 0 3.7-3.2 6.6-8.2 10.8-.2.2-.5.3-.8.3z"
              fill="#C9644A"
            />
          </svg>
          <svg className="sw-cat-sp sw-cat-sp-3" viewBox="0 0 24 24">
            <path d="M12 2 Q13.5 10.5 22 12 Q13.5 13.5 12 22 Q10.5 13.5 2 12 Q10.5 10.5 12 2 Z" fill="#B87D36" />
          </svg>
        </span>
      ) : null}

      <span className={isLoading ? "sw-cat-slot sw-cat-slot-load" : "sw-cat-slot"}>
        <span className="sw-cat-rig">
          <img
            className="sw-cat-tail"
            src={CAT_TAIL_DATA_URI}
            alt=""
            draggable={false}
          />
          <img
            className="sw-cat-body"
            src={CAT_BODY_DATA_URI}
            alt=""
            draggable={false}
          />
          {animated !== false ? (
            <svg className="sw-cat-blink" viewBox="34 76 444 372" aria-hidden="true" focusable="false">
              <g className="sw-cat-lids">
                <ellipse cx="309" cy="168" rx="21" ry="16" fill="#b87239" />
                <ellipse cx="355" cy="169" rx="17" ry="16" fill="#b56e37" />
                <path d="M 290 169 Q 308 179 327 169" fill="none" stroke="#232E28" strokeWidth="5" strokeLinecap="round" />
                <path d="M 341 169 Q 355 178 369 169" fill="none" stroke="#232E28" strokeWidth="5" strokeLinecap="round" />
              </g>
            </svg>
          ) : null}
        </span>
      </span>

      {isLoading ? (
        <span className="sw-cat-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      ) : null}
    </span>
  );
}
