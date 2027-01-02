import Box from "@mui/material/Box";
import { useEffect, useState } from "react";

import { canAnimate } from "../lib/motion";
import { haptic } from "../platform";

import { LogoMark } from "./LogoMark";

/** Довольный кот на секунду с небольшим, нажатиям не мешает. */
export function CelebrateHost() {
  const [run, setRun] = useState(0);

  useEffect(() => {
    const on = () => {
      haptic("medium");
      if (canAnimate()) setRun((n) => n + 1);
    };
    window.addEventListener("swatch-celebrate", on);
    return () => window.removeEventListener("swatch-celebrate", on);
  }, []);

  if (!run) return null;
  return (
    <Box
      key={run}
      className="sw-celebrate"
      aria-hidden="true"
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setRun(0);
      }}
      sx={{ bgcolor: "background.paper", zIndex: (th) => th.zIndex.snackbar + 10 }}
    >
      <span className="sw-celebrate-cat">
        <LogoMark size={148} animated="loading" />
      </span>
    </Box>
  );
}
