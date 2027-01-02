import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

import type { AnyRec } from "../../lib/api";
import { dateRu, dayInput, dayName } from "../../lib/format";
import { useTranslation } from "../../lib/i18n";
import { OVERDUE, planByDay } from "../../lib/plan";

/** Кто и когда придёт: примерки и выезды по часам, потом сдачи этого дня. */
export function PlanByDay({ orders, days, onOpen }: { orders: AnyRec[]; days: number; onOpen: (order: AnyRec, visitId?: string) => void }) {
  const { t } = useTranslation();
  const plan = planByDay(orders, dayInput(), dayInput(days));
  if (!plan.length) return null;
  return (
    <Card>
      <CardContent>
        <Stack spacing={2}>
          {plan.map(([day, rows]) => (
            <Box key={day}>
              <Typography variant="subtitle2" color={day === OVERDUE ? "error" : undefined} sx={{ fontWeight: 600, mb: 0.5 }}>
                {day === OVERDUE ? t("Просроченные") : dayName(day)}
              </Typography>
              {rows.map((r) => (
                <ButtonBase
                  key={r.key}
                  onClick={() => onOpen(r.order, r.visitId)}
                  sx={{ width: "100%", justifyContent: "flex-start", alignItems: "baseline", textAlign: "left", gap: 1.5, py: 0.75, borderRadius: "8px" }}
                >
                  <Typography variant="body2" className="tabular-nums" sx={{ width: 56, flexShrink: 0, fontWeight: 600 }}>
                    {r.time || t("Сдача")}
                  </Typography>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2">
                      {[r.title, r.order.client_name].filter(Boolean).join(", ")}
                      {r.order.number != null && ` №${r.order.number}`}
                      {r.order.status === "issued" && `, ${t("заказ выдан")}`}
                    </Typography>
                    {day === OVERDUE && (
                      <Typography variant="body2" color="text.secondary">
                        {t("orders.deadline")}: {dateRu(r.order.deadline)}
                      </Typography>
                    )}
                    {!r.visitId && r.order.assignee && (
                      <Typography variant="body2" color="text.secondary">
                        {t("шьёт {{name}}", { name: r.order.assignee })}
                      </Typography>
                    )}
                    {r.note && (
                      <Typography variant="body2" color="text.secondary">
                        {r.note}
                      </Typography>
                    )}
                  </Box>
                </ButtonBase>
              ))}
            </Box>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}
