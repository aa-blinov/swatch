import CloseIcon from "@mui/icons-material/Close";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Dialog from "@mui/material/Dialog";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useEffect, useId, useState, type MouseEvent, type ReactNode } from "react";
import { useDraftGuard } from "../lib/draftGuard";
import { useTranslation } from "../lib/i18n";
import { ConfirmDialog } from "./ConfirmDialog";

// Кнопка внизу окна не забирает фокус у поля: иначе клавиатура уезжает прямо под пальцем и нажатие теряется
const keepFieldFocus = (e: MouseEvent) => {
  if ((e.target as HTMLElement).closest("button")) e.preventDefault();
};

/**
 * Адаптивный MD3-контейнер: bottom sheet (Drawer) на телефоне и Dialog на планшете/десктопе.
 * Использует нативную обработку focus trap, Escape для вложенных Select и backdrop из MUI.
 * Если в поля что-то ввели, крестик, фон, Escape и «назад» сначала спрашивают; onClose из кода страницы закрывает сразу.
 */
export function ResponsiveSheet({
  open,
  onClose,
  title,
  children,
  footer,
  maxWidth = "sm",
  restored = false,
  saved,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: "xs" | "sm" | "md";
  /** Поля заполнены из черновика: говорим об этом и не закрываем молча */
  restored?: boolean;
  /** Меняется, когда введённое сохранили, не закрывая окно */
  saved?: unknown;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("sm"));
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  const draft = useDraftGuard(open, () => setAsking(true), restored, saved);
  useEffect(() => {
    if (!open) setAsking(false);
  }, [open]);
  const requestClose = () => (restored || draft.isDirty() ? setAsking(true) : onClose());

  const confirm = (
    <ConfirmDialog
      open={open && asking}
      title={t("Закрыть без сохранения?")}
      text={t("Введённые данные не сохранены")}
      cancelLabel={t("Вернуться")}
      confirmLabel={t("common.close")}
      onCancel={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        onClose();
      }}
    />
  );

  const note = restored && (
    <Alert severity="info" sx={{ mb: 2 }}>
      {t("Восстановили несохранённое")}
    </Alert>
  );

  const header = (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 1,
        px: 2.5,
        pt: isDesktop ? 2.5 : 1,
        pb: 1.5,
      }}
    >
      <Typography variant="h3" component="h2" id={titleId} sx={{ pr: 1 }}>
        {title}
      </Typography>
      <IconButton onClick={requestClose} aria-label={t("common.close")} size="small">
        <CloseIcon />
      </IconButton>
    </Box>
  );

  if (isDesktop) {
    return (
      <>
      <Dialog
        open={open}
        onClose={requestClose}
        fullWidth
        maxWidth={false}
        PaperProps={{
          sx: {
            width: "100%",
            maxWidth: maxWidth === "md" ? 760 : maxWidth === "xs" ? 440 : 620,
          },
        }}
        aria-labelledby={titleId}
        scroll="paper"
        sx={{ bottom: "var(--kb, 0px) !important" }}
      >
        {header}
        <Box {...draft.handlers} sx={{ px: 2.5, pt: 0.75, pb: footer ? 2 : 3, overflowY: "auto" }}>{note}{children}</Box>
        {footer && (
          <Box
            onMouseDown={keepFieldFocus}
            sx={{
              px: 2.5,
              py: 2,
              borderTop: `1px solid ${theme.md3.outlineVariant}`,
              bgcolor: theme.palette.background.paper,
            }}
          >
            {footer}
          </Box>
        )}
      </Dialog>
      {confirm}
      </>
    );
  }

  return (
    <>
    <Drawer
      anchor="bottom"
      open={open}
      onClose={requestClose}
      aria-label={title}
      PaperProps={{
        role: "dialog",
        "aria-modal": true,
        "aria-labelledby": titleId,
        sx: {
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          // Фон доходит до низа экрана и под клавиатурой: пока она выезжает, под окном не видно страницы
          pb: "var(--kb, 0px)",
          maxHeight: "calc(var(--vvh, 100dvh) * 0.9 + var(--kb, 0px))",
          display: "flex",
          flexDirection: "column",
        },
      }}
    >
      <Box sx={{ display: "flex", justifyContent: "center", pt: 1.25, pb: 0.5 }}>
        <Box
          sx={{
            width: 36,
            height: 4,
            borderRadius: 999,
            bgcolor: theme.md3.outlineVariant,
          }}
        />
      </Box>
      {header}
      <Box
        {...draft.handlers}
        sx={{
          px: 2.5,
          pt: 0.75,
          pb: footer ? 2 : "max(24px, env(safe-area-inset-bottom))",
          overflowY: "auto",
          flex: 1,
        }}
      >
        {note}
        {children}
      </Box>
      {footer && (
        <Box
          onMouseDown={keepFieldFocus}
          sx={{
            px: 2.5,
            pt: 1.5,
            pb: "max(16px, env(safe-area-inset-bottom) - var(--kb, 0px))",
            borderTop: `1px solid ${theme.md3.outlineVariant}`,
            bgcolor: theme.palette.background.paper,
          }}
        >
          {footer}
        </Box>
      )}
    </Drawer>
    {confirm}
    </>
  );
}
