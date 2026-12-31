import SearchOffOutlinedIcon from "@mui/icons-material/SearchOffOutlined";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import { useNavigate } from "@tanstack/react-router";

import { ApiError } from "../lib/api";
import { useTranslation } from "../lib/i18n";
import { EmptyState } from "./EmptyState";

/** Запись удалена или ссылка битая: ведём к списку. Не ответил сервер: предлагаем повторить. */
export function LoadFailed({
  title,
  to,
  toLabel,
  error,
  onRetry,
}: {
  title: string;
  to: string;
  toLabel: string;
  error?: unknown;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const broken = error instanceof ApiError && error.status !== 404;
  return (
    <EmptyState
      icon={<SearchOffOutlinedIcon />}
      title={broken ? t("Не получилось загрузить") : title}
      text={broken ? (error as ApiError).message : t("Возможно, ссылка устарела или запись удалена.")}
      action={
        <Stack direction="row" spacing={1}>
          {broken && onRetry && (
            <Button variant="outlined" onClick={onRetry}>
              {t("common.retry")}
            </Button>
          )}
          <Button variant="contained" onClick={() => void navigate({ to, replace: true })}>
            {toLabel}
          </Button>
        </Stack>
      }
    />
  );
}
