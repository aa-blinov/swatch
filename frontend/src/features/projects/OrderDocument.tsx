import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import PrintOutlinedIcon from "@mui/icons-material/PrintOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import { ThemeProvider } from "@mui/material/styles";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { LoadFailed } from "../../components/LoadFailed";
import { BrandLoader } from "../../components/BrandLoader";
import { get, patch, type AnyRec } from "../../lib/api";
import { dateRu, money, num } from "../../lib/format";
import { toast, toastError, useMe, usePersistentState } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";
import { documentRows, windowText } from "../../lib/orderDocument";
import { buildMd3Theme } from "../../theme/md3";
import { useAppTheme } from "../../theme/ThemeProvider";

const cell = { py: 1, px: 1, borderBottom: "1px solid", borderColor: "divider", verticalAlign: "top" } as const;

/** Квитанция, счёт и акт на одном листе: печать и PDF делает сам браузер. */
export function OrderDocument() {
  const { t } = useTranslation();
  const { id } = useParams({ strict: false }) as { id: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const { seed } = useAppTheme();
  const [kind, setKind] = usePersistentState<"receipt" | "invoice" | "act">("swatch.document.kind", "receipt");
  const q = useQuery({ queryKey: ["orders", "one", id], queryFn: () => get<AnyRec>(`/api/v1/orders/${id}`) });
  const [mine, setMine] = useState<string | null>(null);
  const [buyer, setBuyer] = useState<string | null>(null);
  const o = q.data;
  const name = { receipt: t("Квитанция"), invoice: t("Счёт на оплату"), act: t("Акт выполненных работ") }[kind];
  const title = o ? `${name}${o.number != null ? ` №${o.number}` : ""}` : name;

  useEffect(() => {
    // Имя файла при сохранении в PDF
    const was = document.title;
    document.title = o ? `${title}, ${o.client_name}` : was;
    return () => {
      document.title = was;
    };
  }, [title, o]);

  const clientQ = useQuery({ queryKey: ["clients", "one", o?.client_id], queryFn: () => get<AnyRec>(`/api/v1/clients/${o!.client_id}`), enabled: !!o?.client_id });

  const back = () => void navigate({ to: "/projects", search: { tab: "orders", orderId: id } as never });
  if (q.isPending || clientQ.isLoading) return <BrandLoader />;
  if (!o) return <LoadFailed title={t("Заказ не найден")} to="/projects" toLabel={t("orders.title")} />;

  const cur = o.currency || "KZT";
  const saved = String(me.data?.settings?.requisites || "");
  const seller = (mine ?? saved).trim() || me.data?.studio_name || me.data?.display_name || "";
  const buyerSaved = String(clientQ.data?.requisites || "") || [o.client_name, o.contact, o.address].filter(Boolean).join("\n");
  const client = (buyer ?? buyerSaved).trim();
  const rows = documentRows(o, { item: t("Пошив"), discount: t("Скидка"), extra: t("Доплата") });
  const windows: AnyRec[] = o.windows || [];
  const paid = Number(o.prepayment || 0);
  const left = o.total_price != null ? Math.max(0, Number(o.total_price) - paid) : null;
  const cancelled = o.status === "cancelled";
  const owner = me.data?.role !== "staff";

  const saveMine = async () => {
    if (mine === null || mine.trim() === saved) return;
    try {
      await patch("/api/v1/settings", { requisites: mine.trim() }, { silent: true });
      await qc.invalidateQueries({ queryKey: ["me"] });
      toast(t("Реквизиты сохранены"));
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };

  const saveBuyer = async () => {
    if (buyer === null || !o.client_id || buyer.trim() === buyerSaved.trim()) return;
    try {
      await patch(`/api/v1/clients/${o.client_id}`, { requisites: buyer.trim() }, { silent: true });
      await qc.invalidateQueries({ queryKey: ["clients", "one", o.client_id] });
      toast(t("Реквизиты сохранены"));
    } catch (e) {
      toastError(e, t("common.error"));
    }
  };

  return (
    // Лист всегда светлый, тёмная тема на бумаге не нужна
    <ThemeProvider theme={buildMd3Theme(seed, false)}>
      <Box sx={{ minHeight: "100dvh", bgcolor: "background.default", color: "text.primary", pt: "env(safe-area-inset-top)", "@media print": { bgcolor: "transparent", minHeight: 0 } }}>
        <Stack spacing={2} sx={{ maxWidth: 760, mx: "auto", p: 2, "@media print": { display: "none" } }}>
          <Stack direction="row" justifyContent="space-between" spacing={1}>
            <Button startIcon={<ArrowBackIcon />} onClick={back}>
              {t("К заказу")}
            </Button>
            <Button variant="contained" startIcon={<PrintOutlinedIcon />} onClick={() => window.print()}>
              {t("Печать или PDF")}
            </Button>
          </Stack>
          <ToggleButtonGroup exclusive fullWidth size="small" value={kind} onChange={(_e, v) => v && setKind(v)}>
            <ToggleButton value="receipt">{t("Квитанция")}</ToggleButton>
            <ToggleButton value="invoice">{t("Счёт")}</ToggleButton>
            <ToggleButton value="act">{t("Акт")}</ToggleButton>
          </ToggleButtonGroup>
          {kind === "act" && !["ready", "issued"].includes(o.status) && (
            <Alert severity="warning">{t("Заказ ещё не готов, а акт подтверждает, что работы выполнены")}</Alert>
          )}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            {owner && (
              <TextField
                label={t("Ваши реквизиты")}
                placeholder={t("Название, БИН или ИИН, адрес, телефон, счёт в банке")}
                value={mine ?? saved}
                onChange={(e) => setMine(e.target.value)}
                onBlur={() => void saveMine()}
                helperText={t("Сохраняются для всех документов")}
                slotProps={{ htmlInput: { maxLength: 1000 }, inputLabel: { shrink: true } }}
                multiline
                minRows={3}
                fullWidth
              />
            )}
            <TextField
              label={t("Реквизиты клиента")}
              value={buyer ?? client}
              onChange={(e) => setBuyer(e.target.value)}
              onBlur={() => void saveBuyer()}
              helperText={o.client_id ? t("Сохраняются у этого клиента") : t("Только в этом документе")}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
              multiline
              minRows={3}
              fullWidth
            />
          </Stack>
        </Stack>

        <Box
          className="document-sheet"
          sx={{ maxWidth: 760, mx: "auto", p: { xs: 2, sm: 4 }, bgcolor: "background.paper", "@media print": { maxWidth: "none", p: 0 } }}
        >
          <Typography variant="h2" component="h1">
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t("от {{date}}", { date: dateRu(kind === "receipt" ? o.created_at : new Date().toISOString()) })}
          </Typography>
          <Stack direction="row" spacing={3} sx={{ mb: 3 }}>
            {[
              [t("Исполнитель"), seller],
              [t("Заказчик"), client],
            ].map(([label, text]) => (
              <Box key={label} sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="caption" color="text.secondary">
                  {label}
                </Typography>
                <Typography variant="body2" sx={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>
                  {text}
                </Typography>
              </Box>
            ))}
          </Stack>

          <Box component="table" sx={{ width: "100%", borderCollapse: "collapse", typography: "body2" }}>
            <thead>
              <tr>
                {[t("Наименование"), t("Кол-во"), t("Цена"), t("Сумма")].map((h, i) => (
                  <Box key={h} component="th" sx={{ ...cell, textAlign: i ? "right" : "left", fontWeight: 600, whiteSpace: "nowrap" }}>
                    {h}
                  </Box>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r, i) => (
                <tr key={i}>
                  <Box component="td" sx={{ ...cell, overflowWrap: "anywhere" }}>{r.name}</Box>
                  <Box component="td" sx={{ ...cell, textAlign: "right" }}>{r.qty != null ? num(r.qty) : ""}</Box>
                  <Box component="td" sx={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{r.price != null ? money(r.price, cur) : ""}</Box>
                  <Box component="td" sx={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{r.sum != null ? money(r.sum, cur) : ""}</Box>
                </tr>
              ))}
            </tbody>
          </Box>
          {windows.length > 0 && (
            <Typography variant="body2" sx={{ mt: 1.5 }}>
              {t("Окна")}: {windows.map((w) => windowText(w, t("см"))).join(", ")}
            </Typography>
          )}

          <Stack spacing={0.5} sx={{ mt: 2, ml: "auto", width: 280, maxWidth: "100%" }}>
            {(
              [
                [t("Итого"), o.total_price != null ? money(o.total_price, cur) : t("не указана")],
                ...(kind === "act" || paid <= 0 ? [] : [[t("Оплачено"), money(paid, cur)]]),
                ...(kind === "act" || left === null || cancelled ? [] : [[t("К оплате"), money(left, cur)]]),
              ] as [string, string][]
            ).map(([label, value]) => (
              <Stack key={label} direction="row" justifyContent="space-between" spacing={2}>
                <Typography variant="body2">{label}</Typography>
                <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600 }}>
                  {value}
                </Typography>
              </Stack>
            ))}
          </Stack>

          <Stack spacing={0.5} sx={{ mt: 3 }}>
            {cancelled && <Typography variant="body2">{t("Заказ отменён")}</Typography>}
            {kind !== "act" && !cancelled && o.deadline && (
              <Typography variant="body2">{t("Срок готовности: {{date}}", { date: dateRu(o.deadline) })}</Typography>
            )}
            {kind === "act" && !cancelled && (
              <Typography variant="body2">{t("Работы выполнены полностью. Претензий к объёму и качеству у заказчика нет.")}</Typography>
            )}
            {kind === "receipt" && (
              <Typography variant="caption" color="text.secondary">
                {t("Не является фискальным чеком")}
              </Typography>
            )}
          </Stack>
          <Stack direction="row" spacing={4} sx={{ mt: 6, breakInside: "avoid" }}>
            {[t("Исполнитель"), ...(kind === "invoice" ? [] : [t("Заказчик")])].map((who) => (
              <Box key={who} sx={{ flex: 1, borderTop: "1px solid", borderColor: "text.primary", pt: 0.5 }}>
                <Typography variant="caption">{t("{{who}}, подпись", { who })}</Typography>
              </Box>
            ))}
          </Stack>
        </Box>
      </Box>
    </ThemeProvider>
  );
}
