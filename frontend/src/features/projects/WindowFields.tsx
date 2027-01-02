import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

import type { AnyRec } from "../../lib/api";
import { parseDecimal } from "../../lib/decimal";
import { useTranslation } from "../../lib/i18n";

export type WindowRow = { name: string; width: string; height: string };

export const windowRows = (saved?: AnyRec[]): WindowRow[] =>
  (saved || []).map((w) => ({ name: w.name || "", width: w.width != null ? String(w.width) : "", height: w.height != null ? String(w.height) : "" }));

export const windowPayload = (rows: WindowRow[]) =>
  rows.map((w) => ({ name: w.name.trim(), width: parseDecimal(w.width), height: parseDecimal(w.height) }));

/** Пустой размер допустим, ноль и буквы нет. */
export const badSize = (v: string) => !!v.trim() && !(Number(parseDecimal(v) ?? 0) > 0);

/** Размеры окон для штор. Пока их нет, в форме одна кнопка. */
export function WindowFields({ rows, onChange }: { rows: WindowRow[]; onChange: (rows: WindowRow[]) => void }) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<WindowRow>) => onChange(rows.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  return (
    <Stack spacing={1.5} alignItems="flex-start">
      {rows.length > 0 && (
        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
          {t("Размеры окон, см")}
        </Typography>
      )}
      {rows.map((w, i) => (
        <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ width: "100%" }}>
          <TextField
            size="small"
            label={t("Окно")}
            value={w.name}
            onChange={(e) => set(i, { name: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            sx={{ flex: 1.4, minWidth: 0 }}
          />
          {(["width", "height"] as const).map((k) => (
            <TextField
              key={k}
              size="small"
              label={k === "width" ? t("Ширина") : t("Высота")}
              value={w[k]}
              onChange={(e) => set(i, { [k]: e.target.value })}
              error={badSize(w[k])}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              sx={{ flex: 1, minWidth: 0 }}
            />
          ))}
          <IconButton size="small" aria-label={t("Убрать окно")} onClick={() => onChange(rows.filter((_w, j) => j !== i))}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Button size="small" variant="text" startIcon={<AddIcon />} onClick={() => onChange([...rows, { name: "", width: "", height: "" }])} sx={{ ml: -1 }}>
        {rows.length ? t("Ещё окно") : t("Размеры окон")}
      </Button>
    </Stack>
  );
}
