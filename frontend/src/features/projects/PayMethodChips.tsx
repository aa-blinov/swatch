import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

import { useTranslation } from "../../lib/i18n";

const LAST = "swatch.pay.method";

export function usePayMethods(): [string, string][] {
  const { t } = useTranslation();
  return [["cash", t("Наличные")], ["card", t("Карта")], ["transfer", t("Перевод")]];
}

/** Прошлый способ подставляем сам: чаще всего он тот же, а без способа касса не сойдётся. */
export const lastPayMethod = () => localStorage.getItem(LAST) || "";

/** Как заплатили. */
export function PayMethodChips({ value, onChange }: { value: string; onChange: (method: string) => void }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={0.75}>
      <Typography variant="caption" color={value ? "text.secondary" : "error"}>
        {value ? t("Как заплатили") : t("Выберите, как заплатили")}
      </Typography>
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
        {usePayMethods().map(([k, label]) => (
          <Chip
            key={k}
            label={label}
            clickable
            aria-pressed={value === k}
            color={value === k ? "primary" : "default"}
            onClick={() => {
              localStorage.setItem(LAST, k);
              onChange(k);
            }}
          />
        ))}
      </Stack>
    </Stack>
  );
}
