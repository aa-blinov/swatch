import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import { useMemo } from "react";

import type { AnyRec } from "../../lib/api";
import { useTranslation } from "../../lib/i18n";

export function CategorySelectPair({
  value,
  onChange,
  categories,
  emptyLabel,
}: {
  value: string;
  onChange: (id: string) => void;
  categories: AnyRec[];
  emptyLabel: string;
}) {
  const { t } = useTranslation();
  const cur = categories.find((c) => c.id === value);
  const topId: string = cur ? cur.parent_id || cur.id : "";
  const subId: string = cur?.parent_id ? cur.id : "";
  const tops = useMemo(() => categories.filter((c) => !c.parent_id), [categories]);
  const subs = useMemo(() => categories.filter((c) => c.parent_id === topId), [categories, topId]);

  return (
    <Stack spacing={2}>
      <FormControl fullWidth>
        <InputLabel id="cat-top-label">{t("Категория")}</InputLabel>
        <Select
          labelId="cat-top-label"
          label={t("Категория")}
          value={topId}
          onChange={(e) => onChange(String(e.target.value))}
        >
          <MenuItem value="">{emptyLabel}</MenuItem>
          {tops.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {t(c.name)}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      <FormControl fullWidth disabled={!topId || subs.length === 0}>
        <InputLabel id="cat-sub-label">{t("Подкатегория")}</InputLabel>
        <Select
          labelId="cat-sub-label"
          label={t("Подкатегория")}
          value={subId}
          onChange={(e) => onChange(String(e.target.value) || topId)}
        >
          <MenuItem value="">
            {!topId
              ? t("Сначала выберите категорию")
              : subs.length === 0
                ? t("В этой категории нет подкатегорий")
                : t("Без подкатегории")}
          </MenuItem>
          {subs.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {t(c.name)}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Stack>
  );
}
