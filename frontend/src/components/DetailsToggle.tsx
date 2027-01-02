import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Collapse from "@mui/material/Collapse";
import type { ReactNode } from "react";

export function DetailsToggle({ label, open, onToggle, children }: { label: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <Box sx={{ mt: 1 }}>
      <Button
        size="small"
        variant="text"
        color="inherit"
        aria-expanded={open}
        endIcon={<ExpandMoreIcon sx={{ transform: open ? "rotate(180deg)" : "none", transition: "transform var(--sw-fast) var(--sw-ease)" }} />}
        onClick={onToggle}
        sx={{ minHeight: 40, ml: -1, color: "text.secondary" }}
      >
        {label}
      </Button>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ pt: 0.5 }}>{children}</Box>
      </Collapse>
    </Box>
  );
}
