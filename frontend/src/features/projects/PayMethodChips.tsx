import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";

import { useTranslation } from "../../lib/i18n";

export function usePayMethods(): [string, string][] {
  const { t } = useTranslation();
  return [["cash", t("Наличные")], ["card", t("Карта")], ["transfer", t("Перевод")]];
}

/** Как заплатили. Повторное нажатие снимает выбор. */
export function PayMethodChips({ value, onChange }: { value: string; onChange: (method: string) => void }) {
  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
      {usePayMethods().map(([k, label]) => (
        <Chip
          key={k}
          label={label}
          clickable
          aria-pressed={value === k}
          color={value === k ? "primary" : "default"}
          onClick={() => onChange(value === k ? "" : k)}
        />
      ))}
    </Stack>
  );
}
