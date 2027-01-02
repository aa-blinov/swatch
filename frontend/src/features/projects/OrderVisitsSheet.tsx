import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import ButtonBase from "@mui/material/ButtonBase";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useEffect, useMemo, useState } from "react";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { api, del, type AnyRec } from "../../lib/api";
import { dayInput, visitWhen } from "../../lib/format";
import { toast, toastError } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";
import { visitClash } from "../../lib/plan";

/** Примерки, замеры и выезды одного заказа. */
export function OrderVisitsSheet({
  order,
  orders,
  visitId,
  onClose,
  onChange,
}: {
  order: AnyRec;
  /** Все заказы: предупредить, что время занято */
  orders: AnyRec[];
  /** Открыть сразу на переносе этой встречи */
  visitId?: string;
  onClose: () => void;
  onChange: (order: AnyRec) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("12:00");
  const [note, setNote] = useState("");
  const home = String(order.address || "");
  /** Едем к клиенту: адрес заказа подставляется сам, к примерке в мастерской он не нужен. */
  const pickTitle = (next: string) => {
    setTitle(next);
    const away = [t("Замер"), t("Выезд"), t("Монтаж")].some((x) => next.toLowerCase().includes(x.toLowerCase()));
    if (away && !note.trim()) setNote(home);
    else if (!away && home && note === home) setNote("");
  };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AnyRec | null>(null);
  const visits: AnyRec[] = order.visits || [];
  // Открыли встречу на правку: поля сменились сами, это ещё не правка человека
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const saved = useMemo(() => ({}), [order.visits, editId]);
  const url = `/api/v1/orders/${order.id}/visits`;

  const run = async (call: () => Promise<AnyRec>, done?: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      onChange(await call());
      done?.();
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setEditId(null);
    setTitle("");
    setDate("");
    setNote("");
  };

  const edit = (v: AnyRec) => {
    const at = new Date(v.starts_at);
    setEditId(v.id);
    setTitle(v.title);
    setDate(dayInput(0, v.starts_at));
    setTime(`${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`);
    setNote(v.note || "");
    setError("");
  };

  useEffect(() => {
    const v = visits.find((x) => x.id === visitId);
    if (v) edit(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitId]);

  const clash = date ? visitClash(orders, order.id, new Date(`${date}T${time || "12:00"}:00`)) : undefined;

  const add = () => {
    if (!date) {
      setError(t("Укажите дату"));
      return;
    }
    void run(
      () =>
        api<AnyRec>(editId ? `${url}/${editId}` : url, {
          method: editId ? "PUT" : "POST",
          body: JSON.stringify({
            title: title.trim() || t("Примерка"),
            starts_at: new Date(`${date}T${time || "12:00"}:00`).toISOString(),
            note: note.trim(),
            // Прошедшая остаётся прошедшей, если её не перенесли вперёд
            done: !!visits.find((v) => v.id === editId)?.done && new Date(`${date}T${time || "12:00"}:00`).getTime() < Date.now(),
          }),
        }),
      () => {
        toast(editId ? t("Встреча изменена") : t("Встреча записана"));
        reset();
      },
    );
  };

  return (
    <ResponsiveSheet
      open
      onClose={onClose}
      title={`${t("Примерки и встречи")}: ${order.client_name}`}
      maxWidth="xs"
      saved={saved}
      footer={
        <Stack spacing={1}>
          <Button variant="contained" fullWidth disabled={busy} onClick={add}>
            {editId ? t("Сохранить") : t("Записать")}
          </Button>
          {editId && (
            <Button fullWidth onClick={reset}>
              {t("Не менять")}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack spacing={2}>
        {visits.length > 0 && (
          <Stack spacing={0.75}>
            {visits.map((v) => (
              <Stack
                key={v.id}
                direction="row"
                alignItems="center"
                spacing={0.5}
                sx={{ pl: 0.5, pr: 0.5, py: 0.5, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow }}
              >
                <IconButton
                  size="small"
                  disabled={busy}
                  color={v.done ? "primary" : "default"}
                  aria-label={v.done ? t("Отметить как предстоящую") : t("Отметить как прошедшую")}
                  onClick={() =>
                    void run(() =>
                      api<AnyRec>(`${url}/${v.id}`, {
                        method: "PUT",
                        body: JSON.stringify({ title: v.title, starts_at: v.starts_at, note: v.note, done: !v.done }),
                      }),
                    )
                  }
                >
                  {v.done ? <CheckCircleOutlinedIcon fontSize="small" /> : <RadioButtonUncheckedIcon fontSize="small" />}
                </IconButton>
                <ButtonBase
                  aria-label={`${t("Изменить")}: ${v.title}, ${visitWhen(v.starts_at)}`}
                  onClick={() => edit(v)}
                  sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 1, textAlign: "left", borderRadius: "8px", color: v.done ? "text.secondary" : "text.primary" }}
                >
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {v.title}, {visitWhen(v.starts_at)}
                  </Typography>
                  {v.note && (
                    <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-wrap" }}>
                      {v.note}
                    </Typography>
                  )}
                  </Box>
                  <EditOutlinedIcon fontSize="small" sx={{ color: "text.secondary" }} />
                </ButtonBase>
                <IconButton
                  size="small"
                  disabled={busy}
                  aria-label={t("Удалить встречу")}
                  onClick={() => setRemoving(v)}
                >
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Stack>
            ))}
          </Stack>
        )}
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          {[t("Примерка"), t("Замер"), t("Выезд"), t("Монтаж")].map((x) => (
            <Chip key={x} size="small" clickable label={x} color={title === x ? "primary" : "default"} onClick={() => pickTitle(x)} />
          ))}
        </Stack>
        <TextField
          label={t("Что за встреча")}
          placeholder={t("Примерка")}
          value={title}
          onChange={(e) => pickTitle(e.target.value)}
          fullWidth
        />
        <Stack direction="row" spacing={1.5}>
          <TextField
            label={t("Дата")}
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setError("");
            }}
            error={!!error}
            helperText={error}
            slotProps={{ inputLabel: { shrink: true } }}
            fullWidth
          />
          <TextField
            label={t("Время")}
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ width: 130, flexShrink: 0 }}
          />
        </Stack>
        {clash && (
          <Alert severity="warning">{t("Примерно на это время уже записан другой заказ: {{name}}", { name: clash.client_name })}</Alert>
        )}
        <TextField
          label={t("Адрес или что проверить")}
          multiline
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          fullWidth
        />
      </Stack>
      <ConfirmDialog
        open={!!removing}
        title={t("Удалить встречу?")}
        text={removing ? `${removing.title}, ${visitWhen(removing.starts_at)}` : ""}
        confirmLabel={t("Удалить")}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const v = removing;
          setRemoving(null);
          if (v) void run(() => del<AnyRec>(`${url}/${v.id}`), v.id === editId ? reset : undefined);
        }}
      />
    </ResponsiveSheet>
  );
}
