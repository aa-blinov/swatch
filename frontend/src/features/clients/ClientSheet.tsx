import ChatOutlinedIcon from "@mui/icons-material/ChatOutlined";
import PhoneOutlinedIcon from "@mui/icons-material/PhoneOutlined";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Grid from "@mui/material/Grid";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { get, patch, post, type AnyRec } from "../../lib/api";
import { ORDER_STATUSES, dateRu, money } from "../../lib/format";
import { toast } from "../../lib/hooks";
import { useDraft } from "../../lib/useDraft";
import { useTranslation } from "../../lib/i18n";
import { buildTelegramUrl, buildWhatsAppUrl, normalizePhoneDigits } from "../../lib/share";
import { openExternal } from "../../platform";

const MEASUREMENT_FIELDS = [
  ["og", "ОГ (грудь), см"],
  ["ot", "ОТ (талия), см"],
  ["ob", "ОБ (бёдра), см"],
  ["height", "Рост, см"],
  ["sleeve", "Рукав, см"],
  ["length", "Длина изделия, см"],
] as const;

export function ClientSheet({
  open,
  clientId,
  fallbackName,
  fallbackContact,
  onClose,
  onSelectOrder,
}: {
  open: boolean;
  clientId?: string | null;
  fallbackName?: string;
  fallbackContact?: string;
  onClose: () => void;
  onSelectOrder?: (orderId: string) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [client, setClient] = useState<AnyRec | null>(null);
  const [contact, setContact] = useState("");
  const [meas, setMeas] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setClient(null);
    const load = clientId
      ? get<AnyRec>(`/api/v1/clients/${clientId}`)
      : post<AnyRec>("/api/v1/clients/resolve", {
          name: (fallbackName || "").trim(),
          contact: (fallbackContact || "").trim(),
        });
    load
      .then((data) => {
        if (!alive) return;
        setClient(data);
        setContact(data.contact || "");
        const rawMeas = data.measurements || {};
        const nextMeas: Record<string, string> = {};
        for (const [key] of MEASUREMENT_FIELDS) {
          nextMeas[key] = rawMeas[key] != null ? String(rawMeas[key]) : "";
        }
        setMeas(nextMeas);
        setNotes(data.notes || "");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, clientId, fallbackName, fallbackContact]);

  const draft = useDraft(
    open && client ? `client:${client.id}` : null,
    { contact, meas, notes },
    !client ||
      (contact === (client.contact || "") &&
        notes === (client.notes || "") &&
        MEASUREMENT_FIELDS.every(([k]) => (meas[k] || "") === String(client.measurements?.[k] ?? ""))),
    (d) => {
      setContact(d.contact ?? "");
      setMeas(d.meas ?? {});
      setNotes(d.notes ?? "");
    },
  );

  const save = async () => {
    if (!client || saving) return;
    setSaving(true);
    try {
      const cleaned: Record<string, string> = {};
      for (const [k] of MEASUREMENT_FIELDS) {
        const v = (meas[k] || "").trim();
        if (v) cleaned[k] = v;
      }
      const updated = await patch<AnyRec>(`/api/v1/clients/${client.id}`, {
        contact: contact.trim(),
        measurements: cleaned,
        notes,
      });
      draft.discard();
      setClient(updated);
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      toast(t("Карточка клиента сохранена"));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const phoneDigits = normalizePhoneDigits(contact);
  const waUrl = buildWhatsAppUrl(contact);
  const tgUrl = buildTelegramUrl(contact);

  return (
    <ResponsiveSheet
      open={open}
      onClose={() => {
        draft.discard();
        onClose();
      }}
      restored={draft.restored}
      title={client?.name || fallbackName || t("Клиент")}
      footer={
        client ? (
          <Button variant="contained" fullWidth disabled={saving} onClick={() => void save()}>
            {saving ? t("Сохранение…") : t("common.save")}
          </Button>
        ) : undefined
      }
    >
      {loading || !client ? (
        <Stack spacing={1.5}>
          <Skeleton variant="rectangular" height={42} sx={{ borderRadius: "12px" }} />
          <Skeleton variant="rectangular" height={140} sx={{ borderRadius: "12px" }} />
        </Stack>
      ) : (
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            size="small"
            label={t("orders.contact")}
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            fullWidth
          />

          {(phoneDigits || waUrl || tgUrl) && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {phoneDigits && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<PhoneOutlinedIcon fontSize="small" />}
                  href={`tel:${contact.replace(/[\s()-]/g, "")}`}
                >
                  {t("Позвонить")}
                </Button>
              )}
              {waUrl && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ChatOutlinedIcon fontSize="small" />}
                  onClick={() => openExternal(waUrl)}
                >
                  WhatsApp
                </Button>
              )}
              {tgUrl && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<SendOutlinedIcon fontSize="small" />}
                  onClick={() => openExternal(tgUrl)}
                >
                  Telegram
                </Button>
              )}
            </Stack>
          )}

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
              {t("Мерки")}
            </Typography>
            <Grid container spacing={1.25}>
              {MEASUREMENT_FIELDS.map(([key, label]) => (
                <Grid key={key} size={{ xs: 6 }}>
                  <TextField
                    size="small"
                    label={t(label)}
                    value={meas[key] || ""}
                    onChange={(e) => setMeas((prev) => ({ ...prev, [key]: e.target.value }))}
                    slotProps={{ htmlInput: { inputMode: "decimal" } }}
                    fullWidth
                  />
                </Grid>
              ))}
            </Grid>
          </Box>

          <TextField
            size="small"
            label={t("Особенности посадки и заметки")}
            multiline
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            fullWidth
          />

          {(client.orders || []).length > 0 && (
            <>
              <Divider />
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
                  {t("История заказов")} ({client.orders.length})
                </Typography>
                <Stack spacing={0.75}>
                  {(client.orders as AnyRec[]).map((ord) => (
                    <Card key={ord.id} sx={{ bgcolor: theme.md3.surfaceContainerLow }}>
                      <CardActionArea
                        onClick={() => {
                          onClose();
                          onSelectOrder?.(ord.id);
                        }}
                        sx={{ px: 1.25, py: 1 }}
                      >
                        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                              {ord.description || t("Заказ")}
                            </Typography>
                            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                              <Chip size="small" label={ORDER_STATUSES[ord.status] || ord.status} sx={{ height: 20, fontSize: "0.6875rem" }} />
                              {ord.deadline && (
                                <Typography variant="caption" color="text.secondary">
                                  {dateRu(ord.deadline)}
                                </Typography>
                              )}
                            </Stack>
                          </Box>
                          {ord.total_price != null && (
                            <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                              <Typography variant="body2" className="tabular-nums" sx={{ fontWeight: 600 }}>
                                {money(ord.total_price, ord.currency || "KZT")}
                              </Typography>
                              {Number(ord.balance_due) > 0 && (
                                <Typography variant="caption" color="error.main" className="tabular-nums">
                                  {t("Долг")} {money(ord.balance_due, ord.currency || "KZT")}
                                </Typography>
                              )}
                            </Box>
                          )}
                        </Stack>
                      </CardActionArea>
                    </Card>
                  ))}
                </Stack>
              </Box>
            </>
          )}
        </Stack>
      )}
    </ResponsiveSheet>
  );
}
