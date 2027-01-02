import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import InputAdornment from "@mui/material/InputAdornment";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

import { useState } from "react";

import type { AnyRec } from "../../lib/api";
import { formatEditableDecimal, parseDecimal } from "../../lib/decimal";
import { durationRu, money } from "../../lib/format";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useTranslation } from "../../lib/i18n";
import { clientPrice } from "../../lib/projectTypes";

// Раньше наценка жила на устройстве: старое значение ещё подхватываем, новое хранит сервер
const MARKUP = "swatch.price.markup";

export function fromPlanText(labor: boolean, materials: boolean, t: (key: string) => string): string {
  if (labor && materials) return t("Часы и материалы без записи расхода взяты из плана");
  if (labor) return t("Часы не записаны, в факт взяли план");
  return materials ? t("Материалы без записи расхода взяты из плана") : "";
}

/** Изделие завершили, а часы или расход записали не полностью: говорим, что взято из плана и чему не верить. */
export function factFromPlanText(cost: AnyRec, finished: boolean, t: (key: string, values?: AnyRec) => string): string {
  if (!finished) return "";
  const notes = [fromPlanText(!!cost.labor_from_plan, !!cost.materials_from_plan, t)].filter(Boolean);
  const done = Number(cost.actual_duration_seconds || 0);
  const plan = Number(cost.planned_duration_seconds || 0);
  if (!cost.labor_from_plan && done < plan / 2)
    notes.push(t("Записано {{done}} работы из {{plan}} по плану, прибыль может быть завышена", { done: durationRu(done), plan: durationRu(plan) }));
  // Взятое из плана не списывали, сравниваем только то, у чего есть запись
  const used = Number(cost.actual_materials || 0);
  const need = Number(cost.planned_materials || 0) - (Number(cost.fact_materials ?? used) - used);
  if (used < need * 0.75)
    notes.push(t("Материалов списано на {{used}} из {{need}} по плану, проверьте расход", { used: money(used, cost.currency), need: money(need, cost.currency) }));
  else if (need > 0 && used > need * 1.1)
    notes.push(t("Материалов списано на {{used}}, это больше плана {{need}}", { used: money(used, cost.currency), need: money(need, cost.currency) }));
  return notes.join(". ");
}

/** Сколько стоит отложенное, если весь план материала дешевле: цену вписали руками и занизили. Иначе 0. */
export function reservedAbovePlan(pm: AnyRec, qty = Number(pm.planned_qty || 0), price = Number(pm.planned_unit_cost ?? NaN)): number {
  const held = Math.min(qty, Number(pm.reserved_qty || 0)) * Number(pm.reserved_unit_cost || 0);
  return held > qty * price * 1.01 ? held : 0;
}

/** Из себестоимости в цену для клиента. Наценка своя у изделия, у нового та, по которой последний раз поставили цену. */
export function PriceCard({
  projectId,
  cost,
  materials,
  order,
  canEdit,
  finished,
  saved,
  onMarkup,
  onApply,
}: {
  /** Наценка изделия, а если её не меняли, последняя по мастерской */
  saved?: number | null;
  onMarkup: (markup: number) => void;
  projectId: string;
  cost: AnyRec;
  materials: AnyRec[];
  order: AnyRec | null;
  canEdit: boolean;
  finished: boolean;
  onApply: (price: number, markup: number) => void;
}) {
  const { t } = useTranslation();
  const [markup, setMarkup] = useState(() => saved != null ? formatEditableDecimal(saved, 2) : localStorage.getItem(`${MARKUP}.${projectId}`) || localStorage.getItem(MARKUP) || "30");
  const [confirm, setConfirm] = useState(false);
  const planned = Number(cost.planned_total || 0);
  const actual = Number(cost.actual_total || 0);
  const base = planned || actual;
  const price = clientPrice(base, parseDecimal(markup) || 0);
  // В заказе несколько изделий: сравниваем с ценой этого изделия, а не всего заказа
  const single = !order || Number(order.projects_count || 1) === 1;
  const inOrder = single ? order?.total_price : order?.item_price;
  const agreed = inOrder != null ? Number(inOrder) : null;
  if (base <= 0) return null;

  const apply = () => {
    onApply(price, parseDecimal(markup) || 0);
  };
  const fromPlan = factFromPlanText(cost, finished, t);
  const cheap = finished ? [] : materials.filter((pm) => reservedAbovePlan(pm) > 0).map((pm) => pm.material_name || pm.temp_name);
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
            onBlur={() => {
              const next = parseDecimal(markup);
              if (next !== null && next >= 0 && next <= 10000 && next !== saved) onMarkup(next);
            }}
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
        {cheap.length > 0 && (
          <Typography variant="body2" color="error" sx={{ mt: 1.5 }}>
            {t("Отложенное стоит дороже, чем в плане: {{names}}. Цена для клиента занижена", { names: cheap.join(", ") })}
          </Typography>
        )}
        {agreed !== null && order?.status !== "cancelled" && (
          <Stack spacing={0.5} sx={{ mt: 2 }}>
            {row(single ? t("Цена в заказе") : t("Цена изделия в заказе"), money(agreed, cost.currency))}
            {planned > 0 && row(t("Прибыль по плану"), money(agreed - planned, cost.currency))}
            {single && Number(order?.quantity) > 1 && row(t("Себестоимость одной штуки"), money((finished ? actual : base) / Number(order?.quantity), cost.currency))}
            {finished && row(t("Прибыль по факту"), money(agreed - actual, cost.currency))}
            {fromPlan && (
              <Typography variant="caption" color="text.secondary">
                {fromPlan}
              </Typography>
            )}
          </Stack>
        )}
        {canEdit && price !== agreed && !(order && ["issued", "cancelled"].includes(order.status)) && (
          <Button variant="outlined" fullWidth onClick={() => (agreed !== null ? setConfirm(true) : apply())} sx={{ mt: 2 }}>
            {order ? (single ? t("Поставить эту цену в заказ") : t("Поставить эту цену изделию")) : t("Создать заказ с этой ценой")}
          </Button>
        )}
        <ConfirmDialog
          open={confirm}
          destructive={false}
          title={single ? t("Изменить цену заказа?") : t("Изменить цену изделия?")}
          text={t("Сейчас {{old}}, станет {{next}}.", { old: money(agreed, cost.currency), next: money(price, cost.currency) })}
          confirmLabel={t("Изменить")}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            apply();
          }}
        />
      </CardContent>
    </Card>
  );
}
