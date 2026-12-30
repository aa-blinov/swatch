import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { get, post, type AnyRec } from "../../lib/api";
import { toast } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";

/** Перенос элемента в другую идею, в том числе сразу в новую. */
export function MoveIdeaItemSheet({
  item,
  onClose,
}: {
  item: { id: string; collectionId: string };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [moving, setMoving] = useState(false);
  const collections = useQuery({ queryKey: ["collections"], queryFn: () => get<AnyRec[]>("/api/v1/collections") });
  const others = (collections.data || []).filter((c: AnyRec) => c.id !== item.collectionId);

  const move = async (body: { collection_id: string } | { new_name: string }) => {
    if (moving) return;
    setMoving(true);
    try {
      const target = await post<{ id: string; name: string }>(
        `/api/v1/collections/${item.collectionId}/items/${item.id}/move`,
        body,
      );
      for (const key of ["collection", "collections", "collections-feed"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      onClose();
      toast(t("Перенесено в «{{name}}»", { name: target.name }), {
        actionLabel: t("Открыть"),
        onAction: () => void navigate({ to: "/collections/$id", params: { id: target.id } }),
      });
    } catch {
      setMoving(false); // текст ошибки уже показал api()
    }
  };

  return (
    <ResponsiveSheet open onClose={onClose} title={t("Перенести в идею")} maxWidth="xs">
      <Stack spacing={2}>
        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void move({ new_name: name.trim() });
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField
              size="small"
              label={t("Новая идея")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 200, enterKeyHint: "done" } }}
              fullWidth
            />
            <Button
              type="submit"
              variant="contained"
              disabled={moving || !name.trim()}
              onMouseDown={(e) => e.preventDefault()}
              sx={{ flexShrink: 0 }}
            >
              {t("Создать")}
            </Button>
          </Stack>
        </Box>
        {collections.isPending ? (
          <CircularProgress size={24} sx={{ alignSelf: "center" }} />
        ) : (
          <List disablePadding>
            {others.map((c: AnyRec, i: number) => (
              <ListItemButton
                key={c.id}
                disabled={moving}
                divider={i < others.length - 1}
                onClick={() => void move({ collection_id: c.id })}
              >
                <ListItemText primary={c.name} primaryTypographyProps={{ noWrap: true }} />
                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                  {c.items_count ?? 0}
                </Typography>
              </ListItemButton>
            ))}
          </List>
        )}
      </Stack>
    </ResponsiveSheet>
  );
}
