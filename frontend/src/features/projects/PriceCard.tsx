import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import InputAdornment from "@mui/material/InputAdornment";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

import type { AnyRec } from "../../lib/api";
import { parseDecimal } from "../../lib/decimal";
import { money } from "../../lib/format";
import { usePersistentState } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";
import { clientPrice } from "../../lib/projectTypes";

/** Из себестоимости в цену для клиента: наценка запоминается, цена уходит в заказ. */
export function PriceCard({
  cost,
  order,
  canEdit,
  finished,
  onApply,
}: {
  cost: AnyRec;
  order: AnyRec | null;
  canEdit: boolean;
  finished: boolean;
  onApply: (price: number) => void;
}) {
  const { t } = useTranslation();
  const [markup, setMarkup] = usePersistentState("swatch.price.markup", "30");
  const planned = Number(cost.planned_total || 0);
  const actual = Number(cost.actual_total || 0);
  const base = planned || actual;
  const price = clientPrice(base, parseDecimal(markup) || 0);
  const agreed = order?.total_price != null ? Number(order.total_price) : null;
  // В заказе несколько изделий: цена одного это не цена заказа, прибыль тоже
  const single = !order || Number(order.projects_count || 1) === 1;
  if (base <= 0) return null;

  const row = (label: string, value: string) => (
    <Stack key={label} direction="row" justifyContent="space-between" spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
        {value}
      </Typography>
    </Stack>
  );

  return (
    <Card>
      <CardContent>
        <Typography variant="h3" sx={{ mb: 1.5 }}>
          {t("Цена для клиента")}
        </Typography>
        <Stack direction="row" spacing={2} alignItems="center">
          <TextField
            size="small"
            label={t("Наценка")}
            value={markup}
            onChange={(e) => setMarkup(e.target.value)}
            slotProps={{
              htmlInput: { inputMode: "decimal" },
              input: { endAdornment: <InputAdornment position="end">%</InputAdornment> },
            }}
            sx={{ width: 120, flexShrink: 0 }}
          />
          <Stack sx={{ minWidth: 0 }}>
            <Typography variant="h3" className="tabular-nums" sx={{ fontWeight: 600 }}>
              {money(price, cost.currency)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {planned ? t("от себестоимости по плану") : t("от себестоимости по факту")}
            </Typography>
          </Stack>
        </Stack>
        {agreed !== null && single && (
          <Stack spacing={0.5} sx={{ mt: 2 }}>
            {row(t("Цена в заказе"), money(agreed, cost.currency))}
            {planned > 0 && row(t("Прибыль по плану"), money(agreed - planned, cost.currency))}
            {finished && row(t("Прибыль по факту"), money(agreed - actual, cost.currency))}
          </Stack>
        )}
        {canEdit && single && price !== agreed && !(order && ["issued", "cancelled"].includes(order.status)) && (
          <Button variant="outlined" fullWidth onClick={() => onApply(price)} sx={{ mt: 2 }}>
            {order ? t("Поставить эту цену в заказ") : t("Создать заказ с этой ценой")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
