import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { api, type AnyRec } from "../../lib/api";
import { money, num, unitFor, visitWhen } from "../../lib/format";
import { useIsStaff } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";
import { PayMethodChips, lastPayMethod, usePayMethods } from "./PayMethodChips";

/** Заказ закрывают с деньгами или тканью на руках: спрашиваем, что с ними стало. */
export function needsCloseQuestion(o: AnyRec, status: string): boolean {
  if (status === "issued") return Number(o.balance_due) > 0 || openProjects(o).length > 0 || visitsAhead(o).length > 0;
  return status === "cancelled" && (Number(o.prepayment) > 0 || openProjects(o).length > 0);
}

/** Встречи, которые ещё не прошли. */
export const visitsAhead = (o: AnyRec): AnyRec[] =>
  ((o.visits || []) as AnyRec[]).filter((v) => !v.done && new Date(v.starts_at).getTime() > Date.now());

export const openProjects = (o: AnyRec): AnyRec[] =>
  (o.projects || []).filter((p: AnyRec) => !["completed", "cancelled", "archived"].includes(p.status));

/** Складские материалы, которых по плану нужно больше, чем отложено и списано. */
export function shortMaterials(p?: AnyRec): { name: string; qty: number; unit: string }[] {
  if (!p) return [];
  return ((p.materials || []) as AnyRec[]).flatMap((pm) => {
    const used = ((p.consumptions || []) as AnyRec[])
      .filter((c) => c.project_material_id === pm.id)
      .reduce((sum, c) => sum + Number(c.actual_qty), 0);
    const have = Number(pm.reserved_qty || 0) + used;
    const qty = Math.round((Number(pm.planned_qty || 0) - have) * 100) / 100;
    return pm.material_id && qty > 0 ? [{ name: pm.material_name || pm.temp_name, qty, unit: pm.unit }] : [];
  });
}

export function CloseOrderSheet({
  order: o,
  status,
  onClose,
  onSubmit,
}: {
  order: AnyRec;
  status: "issued" | "cancelled";
  onClose: () => void;
  onSubmit: (body: AnyRec) => Promise<void>;
}) {
  const { t } = useTranslation();
  const staff = useIsStaff();
  const [refund, setRefund] = useState<"" | "yes" | "no">(staff ? "no" : "");
  const [closeProjects, setCloseProjects] = useState(true);
  const [method, setMethod] = useState(lastPayMethod);
  // Примерка после выдачи не нужна, а монтаж и выезд бывают и потом
  const [dropVisits, setDropVisits] = useState<string[]>(() => visitsAhead(o).filter((v) => /примерк|fitting/i.test(v.title)).map((v) => v.id));
  const [busy, setBusy] = useState(false);
  const methodName = usePayMethods().find(([k]) => k === method)?.[1].toLocaleLowerCase();
  const cur = o.currency || "KZT";
  const paid = Number(o.prepayment || 0);
  const open = openProjects(o);
  const ahead = visitsAhead(o);

  const submit = async (body: AnyRec) => {
    setBusy(true);
    await onSubmit(body);
    setBusy(false);
  };

  // Спишется только отложенное: о недостающем говорим до выдачи, пока расход можно дописать
  const full = useQueries({
    queries: (status === "issued" && !staff ? open : []).map((p) => ({
      queryKey: ["project", String(p.project_id)],
      queryFn: () => api<AnyRec>(`/api/v1/projects/${p.project_id}`),
    })),
  });
  const short = full.flatMap((q) => shortMaterials(q.data));

  const names = open.map((p) => p.name).join(", ");

  if (status === "issued") {
    const debt = Number(o.balance_due) > 0;
    const closing = { status, drop_visits: dropVisits, complete_projects: open.length > 0 && closeProjects };
    return (
      <ResponsiveSheet
        open
        onClose={onClose}
        title={debt ? t("Выдать заказ с долгом?") : t("Выдать заказ?")}
        maxWidth="xs"
        footer={
          <Stack spacing={1}>
            {debt && (
              <Button
                variant="contained"
                fullWidth
                disabled={busy || !method}
                onClick={() => void submit({ ...closing, prepayment: o.total_price, payment_method: method })}
              >
                {t("Получить {{sum}} и выдать", { sum: [money(o.balance_due, cur), methodName && `(${methodName})`].filter(Boolean).join(" ") })}
              </Button>
            )}
            <Button variant={debt ? "outlined" : "contained"} fullWidth disabled={busy} onClick={() => void submit(closing)}>
              {debt ? t("Выдать, заплатят позже") : t("Выдать")}
            </Button>
          </Stack>
        }
      >
        <Stack spacing={2}>
        {debt && (<>
        <Typography variant="body2">
          {t("{{name}}: не оплачено {{sum}}. Если выдать сейчас, долг останется в заказе, оплату можно записать потом.", {
            name: o.client_name,
            sum: money(o.balance_due, cur),
          })}
        </Typography>
        <PayMethodChips value={method} onChange={setMethod} />
        </>)}
        {open.length > 0 && (
          <FormControlLabel
            control={<Checkbox checked={closeProjects} onChange={(e) => setCloseProjects(e.target.checked)} />}
            label={t("Завершить изделия ({{names}}) и списать отложенное под них", { names })}
          />
        )}
        {ahead.map((v) => (
          <FormControlLabel
            key={v.id}
            control={
              <Checkbox
                checked={dropVisits.includes(v.id)}
                onChange={(e) => setDropVisits((ids) => (e.target.checked ? [...ids, v.id] : ids.filter((x) => x !== v.id)))}
              />
            }
            label={t("Убрать встречу: {{visit}}", { visit: `${v.title}, ${visitWhen(v.starts_at)}` })}
          />
        ))}
        {closeProjects && short.length > 0 && (
          <Alert severity="warning">
            {t("Со склада не спишется: {{list}}. По плану нужно, но не отложено. Если ткань ушла в работу, допишите расход в изделии.", {
              list: short.map((m) => `${m.name} ${num(m.qty)} ${unitFor(m.qty, m.unit)}`).join(", "),
            })}
          </Alert>
        )}
        </Stack>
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
          disabled={busy || (paid > 0 && !refund)}
          onClick={() => void submit({ status, refund: refund === "yes", cancel_projects: open.length > 0 && closeProjects })}
        >
          {t("Отменить заказ")}
        </Button>
      }
    >
      <Stack spacing={2}>
        {paid > 0 && staff && (
          <Typography variant="body2">
            {t("Оплата {{sum}} останется в мастерской. Возврат оформляет владелец.", { sum: money(paid, cur) })}
          </Typography>
        )}
        {paid > 0 && !staff && (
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
            control={<Checkbox checked={closeProjects} onChange={(e) => setCloseProjects(e.target.checked)} />}
            label={t("Отменить и изделия ({{names}}), отложенное вернётся на склад", { names })}
          />
        )}
        <Typography variant="body2" color="text.secondary">
          {t("Долг по отменённому заказу не считается.")}
        </Typography>
      </Stack>
    </ResponsiveSheet>
  );
}
