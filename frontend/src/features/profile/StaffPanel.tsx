import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import KeyOutlinedIcon from "@mui/icons-material/KeyOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { del, get, patch, post, type AnyRec } from "../../lib/api";
import { toast, toastError } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";

/** Отдельный вход для того, кто принимает заказы: без себестоимости, прибыли, склада и настроек. */
export function StaffPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["staff"], queryFn: () => get<AnyRec[]>("/api/v1/staff") });
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetFor, setResetFor] = useState<AnyRec | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [removing, setRemoving] = useState<AnyRec | null>(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      await qc.invalidateQueries({ queryKey: ["staff"] });
      toast(done);
      return true;
    } catch (e) {
      toastError(e, t("common.error"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t("Помощник входит под своим логином, ведёт заказы, клиентов и примерки, принимает оплату. Не видит себестоимость, прибыль, склад, сдельную и настройки, не может вернуть или удалить оплату.")}
      </Typography>
      {(list.data || []).length > 0 && (
        <List disablePadding>
          {(list.data || []).map((x, i) => (
            <ListItem
              key={x.id}
              divider={i < list.data!.length - 1}
              disableGutters
              secondaryAction={
                <>
                  <IconButton
                    size="small"
                    aria-label={t("Новый пароль: {{name}}", { name: x.display_name })}
                    onClick={() => {
                      setNewPassword("");
                      setResetFor(x);
                    }}
                  >
                    <KeyOutlinedIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" aria-label={t("Закрыть вход: {{name}}", { name: x.display_name })} onClick={() => setRemoving(x)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </>
              }
            >
              <ListItemText primary={x.display_name} secondary={`${t("Логин")}: ${x.username}${x.needs_password ? `. ${t("Задайте новый пароль, пока вход закрыт")}` : ""}`} sx={{ pr: 6, overflowWrap: "anywhere" }} />
            </ListItem>
          ))}
        </List>
      )}
      <Box
        component="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (password.length < 8) return toast(t("login.passwordMin"), "error");
          const ok = await run(
            () => post("/api/v1/staff", { username: username.trim(), password, display_name: name.trim() }, { silent: true }),
            t("Вход открыт. Передайте помощнику логин и пароль"),
          );
          if (ok) {
            setName("");
            setUsername("");
            setPassword("");
          }
        }}
      >
        <Stack spacing={1.5}>
          <TextField size="small" label={t("Имя помощника")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" fullWidth />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              size="small"
              label={t("Логин")}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
              slotProps={{ htmlInput: { autoCapitalize: "none", maxLength: 64 } }}
              fullWidth
            />
            <TextField
              size="small"
              label={t("Пароль")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              helperText={t("login.passwordMin")}
              autoComplete="new-password"
              slotProps={{ htmlInput: { autoCapitalize: "none" } }}
              fullWidth
            />
          </Stack>
          <Button type="submit" variant="contained" disabled={busy || username.trim().length < 2 || !password} sx={{ alignSelf: "flex-end" }}>
            {t("Открыть вход")}
          </Button>
        </Stack>
      </Box>

      <ResponsiveSheet
        open={!!resetFor}
        onClose={() => setResetFor(null)}
        title={t("Новый пароль: {{name}}", { name: resetFor?.display_name })}
        maxWidth="xs"
        footer={
          <Button
            variant="contained"
            fullWidth
            disabled={busy || newPassword.length < 8}
            onClick={async () => {
              if (await run(() => patch(`/api/v1/staff/${resetFor!.id}`, { password: newPassword }, { silent: true }), t("Пароль изменён"))) setResetFor(null);
            }}
          >
            {t("Сохранить")}
          </Button>
        }
      >
        <TextField
          label={t("Пароль")}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          helperText={t("Не короче 8 символов. На всех устройствах помощника понадобится войти заново")}
          autoComplete="new-password"
          fullWidth
        />
      </ResponsiveSheet>
      <ConfirmDialog
        open={!!removing}
        title={t("Закрыть вход: {{name}}?", { name: removing?.display_name })}
        text={t("Помощник сразу выйдет на всех устройствах. Заказы и отметки об оплатах останутся.")}
        confirmLabel={t("Закрыть вход")}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target) void run(() => del(`/api/v1/staff/${target.id}`, { silent: true }), t("Вход закрыт"));
        }}
      />
    </Stack>
  );
}
