import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import DeleteSweepOutlinedIcon from "@mui/icons-material/DeleteSweepOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ResponsiveSheet } from "./ResponsiveSheet";
import { del, get, post, type AnyRec } from "../lib/api";
import { dateRu } from "../lib/format";
import { toast, toastError } from "../lib/hooks";
import { useTranslation } from "../lib/i18n";
import { apiUrl } from "../platform";

const KIND_LABELS: Record<string, string> = {
  material: "Материалы",
  project: "Изделия",
  order: "Заказы",
  client: "Клиенты",
  pattern: "Выкройки",
  collection: "Идеи",
  collection_item: "Элементы идей",
  media: "Фото и файлы",
  expense: "Расходы",
  journal: "Дневник",
  shopping: "Покупки",
  category: "Категории",
  storage_location: "Места хранения",
  work_stage: "Этапы",
};

const TRASH_INVALIDATE_KEYS = [
  "trash",
  "materials",
  "material",
  "projects",
  "project",
  "orders",
  "orders-all-links",
  "clients",
  "patterns",
  "collections",
  "collections-feed",
  "collection",
  "shopping",
  "analytics",
  "categories",
  "storage-locations",
  "work-stages",
];

export function TrashSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const [kindFilter, setKindFilter] = useState<string>("");
  const [confirmPurge, setConfirmPurge] = useState<AnyRec | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  const query = useQuery({
    queryKey: ["trash"],
    queryFn: () => get<{ items: AnyRec[]; total: number; counts: Record<string, number> }>("/api/v1/trash"),
    enabled: open,
  });

  const invalidateAll = () => {
    for (const k of TRASH_INVALIDATE_KEYS) {
      void qc.invalidateQueries({ queryKey: [k] });
    }
  };

  const restoreMut = useMutation({
    mutationFn: (it: AnyRec) => post(`/api/v1/trash/${it.kind}/${it.id}/restore`, {}),
    onSuccess: (_data, it) => {
      invalidateAll();
      toast(t("«{{name}}» восстановлено", { name: it.title }));
    },
    onError: (e) => toastError(e, t("Не удалось восстановить")),
  });

  const purgeMut = useMutation({
    mutationFn: (it: AnyRec) => del(`/api/v1/trash/${it.kind}/${it.id}`),
    onSuccess: () => {
      setConfirmPurge(null);
      invalidateAll();
      toast(t("Удалено навсегда"));
    },
    onError: (e) => toastError(e, t("Не удалось удалить навсегда")),
  });

  const emptyMut = useMutation({
    mutationFn: () => del<{ deleted: number; kept: number }>("/api/v1/trash"),
    onSuccess: (res) => {
      setConfirmEmpty(false);
      invalidateAll();
      if (res.kept > 0) {
        toast(t("Удалено: {{deleted}}, оставлено (есть в истории учёта): {{kept}}", { deleted: res.deleted, kept: res.kept }));
      } else {
        toast(t("Корзина очищена"));
      }
    },
    onError: (e) => toastError(e, t("Не удалось очистить корзину")),
  });

  const items = query.data?.items || [];
  const counts = query.data?.counts || {};
  const total = query.data?.total || 0;
  const visibleItems = kindFilter ? items.filter((it) => it.kind === kindFilter) : items;
  const activeKinds = Object.entries(counts).filter(([, n]) => n > 0);

  return (
    <>
      <ResponsiveSheet
        open={open}
        onClose={onClose}
        title={total > 0 ? `${t("Корзина")} (${total})` : t("Корзина")}
        maxWidth="md"
        footer={
          total > 0 ? (
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
              <Button
                variant="outlined"
                color="error"
                startIcon={<DeleteSweepOutlinedIcon />}
                disabled={emptyMut.isPending}
                onClick={() => setConfirmEmpty(true)}
              >
                {t("Очистить корзину")}
              </Button>
            </Stack>
          ) : undefined
        }
      >
        <Stack spacing={1.5}>
          {activeKinds.length > 1 && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
              <Chip
                size="small"
                clickable
                label={`${t("Все")} (${total})`}
                color={!kindFilter ? "primary" : "default"}
                variant={!kindFilter ? "filled" : "outlined"}
                onClick={() => setKindFilter("")}
              />
              {activeKinds.map(([k, n]) => (
                <Chip
                  key={k}
                  size="small"
                  clickable
                  label={`${t(KIND_LABELS[k] || k)} (${n})`}
                  color={kindFilter === k ? "primary" : "default"}
                  variant={kindFilter === k ? "filled" : "outlined"}
                  onClick={() => setKindFilter(kindFilter === k ? "" : k)}
                />
              ))}
            </Stack>
          )}

          {query.isPending ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: "center" }}>
              {t("Загрузка…")}
            </Typography>
          ) : visibleItems.length === 0 ? (
            <Box sx={{ py: 5, textAlign: "center" }}>
              <RestoreFromTrashOutlinedIcon sx={{ fontSize: 40, color: "text.secondary", mb: 1, opacity: 0.6 }} />
              <Typography variant="body2" color="text.secondary">
                {t("Корзина пуста. Удалённые ткани, изделия, заказы, фото и расходы можно восстановить здесь.")}
              </Typography>
            </Box>
          ) : (
            <Stack spacing={1}>
              {visibleItems.map((it) => (
                <Stack
                  key={`${it.kind}:${it.id}`}
                  direction="row"
                  spacing={1.25}
                  alignItems="center"
                  sx={{
                    p: 1,
                    borderRadius: "12px",
                    bgcolor: theme.md3.surfaceContainerLow,
                    border: `1px solid ${theme.md3.outlineVariant}`,
                  }}
                >
                  {it.thumb_url ? (
                    <Box
                      component="img"
                      src={apiUrl(it.thumb_url)}
                      alt={it.title}
                      loading="lazy"
                      sx={{ width: 48, height: 48, borderRadius: "8px", objectFit: "cover", flexShrink: 0 }}
                    />
                  ) : (
                    <Box
                      sx={{
                        width: 48,
                        height: 48,
                        borderRadius: "8px",
                        bgcolor: theme.md3.surfaceContainer,
                        color: "text.secondary",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <RestoreFromTrashOutlinedIcon fontSize="small" />
                    </Box>
                  )}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
                      {it.title}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                      {it.subtitle}
                      {it.archived_at ? ` — ${dateRu(it.archived_at)}` : ""}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={restoreMut.isPending}
                      onClick={() => restoreMut.mutate(it)}
                      sx={{
                        minHeight: 36,
                        whiteSpace: "nowrap",
                        border: "none",
                        bgcolor: theme.md3.primaryContainer,
                        color: theme.md3.onPrimaryContainer,
                        "&:hover": { bgcolor: theme.md3.primaryContainer },
                      }}
                    >
                      {t("Восстановить")}
                    </Button>
                    <IconButton
                      size="small"
                      color="error"
                      aria-label={t("Удалить навсегда")}
                      onClick={() => setConfirmPurge(it)}
                    >
                      <DeleteForeverOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      </ResponsiveSheet>

      {confirmPurge && (
        <ResponsiveSheet
          open
          onClose={() => setConfirmPurge(null)}
          title={t("Удалить навсегда?")}
          maxWidth="xs"
          footer={
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
              <Button variant="outlined" onClick={() => setConfirmPurge(null)}>
                {t("Отмена")}
              </Button>
              <Button
                variant="contained"
                color="error"
                disabled={purgeMut.isPending}
                onClick={() => purgeMut.mutate(confirmPurge)}
              >
                {t("Удалить")}
              </Button>
            </Stack>
          }
        >
          <Typography variant="body2">
            {t("«{{name}}» будет удалено без возможности восстановления.", { name: confirmPurge.title })}
          </Typography>
        </ResponsiveSheet>
      )}

      {confirmEmpty && (
        <ResponsiveSheet
          open
          onClose={() => setConfirmEmpty(false)}
          title={t("Очистить корзину?")}
          maxWidth="xs"
          footer={
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
              <Button variant="outlined" onClick={() => setConfirmEmpty(false)}>
                {t("Отмена")}
              </Button>
              <Button
                variant="contained"
                color="error"
                disabled={emptyMut.isPending}
                onClick={() => emptyMut.mutate()}
              >
                {t("Очистить")}
              </Button>
            </Stack>
          }
        >
          <Typography variant="body2">
            {t("Все записи и файлы в корзине ({{count}}) будут удалены навсегда. Записи, связанные с историей учёта, останутся.", { count: total })}
          </Typography>
        </ResponsiveSheet>
      )}
    </>
  );
}
