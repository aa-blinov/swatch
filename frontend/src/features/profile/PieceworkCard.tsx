import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DetailsToggle } from "../../components/DetailsToggle";
import { get, post, type AnyRec } from "../../lib/api";
import { ORDER_STATUSES, dateRu, money, num } from "../../lib/format";
import { toast, toastError } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";

/** Кому сколько заплатить за сдельную работу. Карточки нет, пока ни в одном заказе нет расценки. */
export function PieceworkCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["piecework"], queryFn: () => get<AnyRec[]>("/api/v1/piecework") });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [ask, setAsk] = useState<{ person: AnyRec; orders: AnyRec[]; undo: boolean } | null>(null);
  const people = q.data || [];
  if (!people.length) return null;

  const send = async () => {
    const target = ask;
    setAsk(null);
    if (!target) return;
    try {
      qc.setQueryData(
        ["piecework"],
        await post<AnyRec[]>("/api/v1/piecework/pay", { order_ids: target.orders.map((o) => o.id), undo: target.undo }, { silent: true }),
      );
      toast(target.undo ? t("Выплата отменена") : t("Выплата отмечена"));
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };
  const toPay = (x: AnyRec) => (x.orders as AnyRec[]).filter((o) => o.can_pay);
  const sum = (orders: AnyRec[], undo = false) => orders.reduce((s, o) => s + Number(undo ? o.last_paid : o.due - o.paid), 0);

  return (
    <Card>
      <CardContent>
        <Typography variant="h3" sx={{ mb: 1.5 }}>
          {t("Сдельная оплата")}
        </Typography>
        <Stack spacing={2}>
          {people.map((x) => {
            const key = `${x.name} ${x.currency}`;
            const ready = toPay(x);
            return (
              <Box key={key}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                      {x.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" className="tabular-nums">
                      {[
                        !x.unpaid && !x.in_work ? t("всё выплачено") : x.unpaid < 0 ? t("переплата {{sum}}", { sum: money(-x.unpaid, x.currency) }) : t("к выплате {{sum}}", { sum: money(x.unpaid, x.currency) }),
                        x.in_work > 0 && t("ещё в работе {{sum}}", { sum: money(x.in_work, x.currency) }),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </Typography>
                  </Box>
                  {ready.length > 0 && (
                    <Button variant="contained" size="small" onClick={() => setAsk({ person: x, orders: ready, undo: false })} sx={{ flexShrink: 0 }}>
                      {t("Выплатить")}
                    </Button>
                  )}
                </Stack>
                <DetailsToggle label={t("Заказы: {{n}}", { n: x.orders.length })} open={!!open[key]} onToggle={() => setOpen((v) => ({ ...v, [key]: !v[key] }))}>
                  <Stack spacing={1}>
                    {(x.orders as AnyRec[]).map((o) => (
                      <Stack key={o.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1.5}>
                        <Box
                          component="button"
                          type="button"
                          onClick={() => void navigate({ to: "/projects", search: { tab: "orders", orderId: o.id } as never })}
                          sx={{ border: 0, p: 0, bgcolor: "transparent", fontFamily: "inherit", color: "inherit", textAlign: "left", cursor: "pointer", minWidth: 0, minHeight: 40 }}
                        >
                          <Typography variant="body2">
                            №{o.number} {o.client_name}, {ORDER_STATUSES[o.status]?.toLocaleLowerCase()}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" className="tabular-nums">
                            {t("{{n}} шт. по {{price}}", { n: num(o.quantity), price: money(o.rate, x.currency) })}
                            {o.paid > 0 && `, ${t("выплачено {{sum}} {{date}}", { sum: money(o.paid, x.currency), date: dateRu(o.paid_at) })}`}
                          </Typography>
                        </Box>
                        {o.paid > 0 ? (
                          <Button size="small" variant="text" color="inherit" onClick={() => setAsk({ person: x, orders: [o], undo: true })} sx={{ flexShrink: 0 }}>
                            {t("Отменить")}
                          </Button>
                        ) : o.can_pay ? (
                          <Button size="small" variant="outlined" onClick={() => setAsk({ person: x, orders: [o], undo: false })} sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                            {money(o.due - o.paid, x.currency)}
                          </Button>
                        ) : null}
                      </Stack>
                    ))}
                  </Stack>
                </DetailsToggle>
              </Box>
            );
          })}
        </Stack>
      </CardContent>
      <ConfirmDialog
        open={!!ask}
        destructive={!!ask?.undo}
        title={ask?.undo ? t("Отменить последнюю выплату?") : t("Отметить выплату?")}
        text={
          ask
            ? `${ask.person.name}: ${money(sum(ask.orders, ask.undo), ask.person.currency)}, ${t("заказы")} ${ask.orders.map((o) => `№${o.number}`).join(", ")}`
            : ""
        }
        confirmLabel={ask?.undo ? t("Отменить выплату") : t("Выплачено")}
        onCancel={() => setAsk(null)}
        onConfirm={() => void send()}
      />
    </Card>
  );
}
