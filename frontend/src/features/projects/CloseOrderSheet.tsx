import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useState } from "react";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import type { AnyRec } from "../../lib/api";
import { money } from "../../lib/format";
import { useTranslation } from "../../lib/i18n";

/** Заказ закрывают с деньгами или тканью на руках: спрашиваем, что с ними стало. */
export function needsCloseQuestion(o: AnyRec, status: string): boolean {
  if (status === "issued") return Number(o.balance_due) > 0;
  return status === "cancelled" && (Number(o.prepayment) > 0 || openProjects(o).length > 0);
}

const openProjects = (o: AnyRec): AnyRec[] =>
  (o.projects || []).filter((p: AnyRec) => !["completed", "cancelled", "archived"].includes(p.status));

export function CloseOrderSheet({
  order: o,
  status,
  onClose,
  onSubmit,
}: {
  order: AnyRec;
  status: "issued" | "cancelled";
  onClose: () => void;
  onSubmit: (body: AnyRec) => void;
}) {
  const { t } = useTranslation();
  const [refund, setRefund] = useState<"" | "yes" | "no">("");
  const [cancelProjects, setCancelProjects] = useState(true);
  const cur = o.currency || "KZT";
  const paid = Number(o.prepayment || 0);
  const open = openProjects(o);

  if (status === "issued") {
    return (
      <ResponsiveSheet
        open
        onClose={onClose}
        title={t("Выдать заказ с долгом?")}
        maxWidth="xs"
        footer={
          <Stack spacing={1}>
            <Button variant="contained" fullWidth onClick={() => onSubmit({ status, prepayment: o.total_price })}>
              {t("Получить {{sum}} и выдать", { sum: money(o.balance_due, cur) })}
            </Button>
            <Button variant="outlined" fullWidth onClick={() => onSubmit({ status })}>
              {t("Выдать, заплатят позже")}
            </Button>
          </Stack>
        }
      >
        <Typography variant="body2">
          {t("{{name}}: не оплачено {{sum}}. Если выдать сейчас, долг останется в заказе, оплату можно записать потом.", {
            name: o.client_name,
            sum: money(o.balance_due, cur),
          })}
        </Typography>
      </ResponsiveSheet>
    );
  }
  return (
    <ResponsiveSheet
      open
      onClose={onClose}
      title={t("Отменить заказ?")}
      maxWidth="xs"
      footer={
        <Button
          variant="contained"
          color="error"
          fullWidth
          disabled={paid > 0 && !refund}
          onClick={() => onSubmit({ status, refund: refund === "yes", cancel_projects: open.length > 0 && cancelProjects })}
        >
          {t("Отменить заказ")}
        </Button>
      }
    >
      <Stack spacing={2}>
        {paid > 0 && (
          <Stack>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {t("Что с оплатой {{sum}}?", { sum: money(paid, cur) })}
            </Typography>
            <RadioGroup value={refund} onChange={(_e, v) => setRefund(v as "yes" | "no")}>
              <FormControlLabel value="yes" control={<Radio />} label={t("Деньги клиенту вернули")} />
              <FormControlLabel value="no" control={<Radio />} label={t("Деньги остались в мастерской")} />
            </RadioGroup>
          </Stack>
        )}
        {open.length > 0 && (
          <FormControlLabel
            control={<Checkbox checked={cancelProjects} onChange={(e) => setCancelProjects(e.target.checked)} />}
            label={t("Отменить и изделия ({{names}}), отложенное вернётся на склад", { names: open.map((p) => p.name).join(", ") })}
          />
        )}
        <Typography variant="body2" color="text.secondary">
          {t("Долг по отменённому заказу не считается.")}
        </Typography>
      </Stack>
    </ResponsiveSheet>
  );
}
