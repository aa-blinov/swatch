import Typography from "@mui/material/Typography";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { get, type AnyRec } from "../../lib/api";
import { parseDecimal } from "../../lib/decimal";
import { money, num, unitFor } from "../../lib/format";
import { useTranslation } from "../../lib/i18n";

/** Партию не выбирали: говорим заранее, откуда возьмётся ткань и почём. */
export function TakePreview({ materialId, projectId, qty, unit }: { materialId: string; projectId?: string; qty: string; unit: string }) {
  const { t } = useTranslation();
  const need = parseDecimal(qty) ?? 0;
  const q = useQuery({
    queryKey: ["material", materialId, "take", projectId, need],
    queryFn: () => get<AnyRec>(`/api/v1/materials/${materialId}/take?qty=${need}${projectId ? `&project_id=${projectId}` : ""}`),
    enabled: need > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const parts: AnyRec[] = q.data?.parts || [];
  if (need <= 0 || !parts.length) return null;
  return (
    <Typography variant="body2" color="text.secondary" className="tabular-nums">
      {t("Возьмём из запаса")}:{" "}
      {parts
        .map((x) => `${num(x.qty)} ${unitFor(x.qty, unit)}${x.unit_cost != null ? ` ${t("по {{price}}", { price: money(x.unit_cost, x.currency) })}` : ""}`)
        .join(", ")}
      {Number(q.data?.missing) > 0 && `. ${t("Не хватает {{qty}}", { qty: `${num(q.data?.missing)} ${unitFor(q.data?.missing, unit)}` })}`}
    </Typography>
  );
}
