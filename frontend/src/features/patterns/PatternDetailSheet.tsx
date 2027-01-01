import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { SwatchImage } from "../../components/SwatchImage";
import { get, post, type AnyRec } from "../../lib/api";
import { PROJECT_STATUSES, dateRu, money, num } from "../../lib/format";
import { toast } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";
import { apiUrl, openExternal } from "../../platform";

export function PatternDetailSheet({
  patternId,
  onClose,
  onEdit,
}: {
  patternId: string | null;
  onClose: () => void;
  onEdit: (pattern: AnyRec) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setSelectedMaterialId(null);
  }, [patternId]);

  const q = useQuery({
    queryKey: ["pattern", patternId],
    queryFn: () => get<AnyRec>(`/api/v1/patterns/${patternId}`),
    enabled: Boolean(patternId),
  });

  const p = q.data;
  const pdfUrl = p?.pdf_media_url || null;
  const hasCover = Boolean(p?.primary_media_url && p?.primary_media_kind !== "pdf");

  const startProject = async () => {
    if (!p || creating) return;
    setCreating(true);
    try {
      const created = await post<AnyRec>(`/api/v1/patterns/${p.id}/to-project`, {
        material_id: selectedMaterialId || null,
        planned_qty: p.parsed_usage_m ?? null,
      });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["patterns"] });
      qc.invalidateQueries({ queryKey: ["pattern", p.id] });
      toast(t("Изделие создано по выкройке"));
      onClose();
      if (created?.id) {
        void navigate({ to: "/projects/$id", params: { id: created.id } });
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <ResponsiveSheet
      open={Boolean(patternId)}
      onClose={onClose}
      title={p?.name || t("Выкройка")}
      footer={
        p ? (
          <Button
            variant="contained"
            fullWidth
            startIcon={<ContentCutOutlinedIcon />}
            disabled={creating}
            onClick={() => void startProject()}
          >
            {creating
              ? t("Сохранение…")
              : selectedMaterialId
                ? t("Сшить из выбранной ткани")
                : t("Сшить по выкройке")}
          </Button>
        ) : undefined
      }
    >
      {q.isPending || !p ? (
        <Stack spacing={1.5}>
          <Skeleton variant="rectangular" height={160} sx={{ borderRadius: "16px" }} />
          <Skeleton width="60%" />
          <Skeleton width="40%" />
        </Stack>
      ) : (
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="flex-start">
            <Box sx={{ width: 92, flexShrink: 0 }}>
              <SwatchImage
                src={hasCover ? p.primary_media_url : null}
                alt={p.name}
                aspectRatio="4 / 5"
                isPdf={!hasCover && Boolean(pdfUrl)}
                borderRadius="12px"
              />
            </Box>
            <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {p.project_type && <Chip size="small" label={p.project_type} sx={{ bgcolor: theme.md3.surfaceContainer }} />}
                {p.sizes && <Chip size="small" label={`${t("Разм.")} ${p.sizes}`} sx={{ bgcolor: theme.md3.surfaceContainer }} />}
                {p.recommended_usage && (
                  <Chip size="small" label={`${t("Расход")} ${p.recommended_usage}`} sx={{ bgcolor: theme.md3.surfaceContainer }} />
                )}
                {p.recommended_width_mm && (
                  <Chip size="small" label={`${t("Шир.")} ${Math.round(p.recommended_width_mm / 10)} ${t("см")}`} sx={{ bgcolor: theme.md3.surfaceContainer }} />
                )}
                {p.purchase_cost != null && (
                  <Chip size="small" label={money(p.purchase_cost)} sx={{ bgcolor: theme.md3.primaryContainer, color: theme.md3.onPrimaryContainer, fontWeight: 600, fontVariantNumeric: "tabular-nums" }} />
                )}
              </Stack>
              {p.author && (
                <Typography variant="body2" color="text.secondary">
                  {p.author}
                </Typography>
              )}
              {p.recommended_materials && (
                <Typography variant="caption" color="text.secondary">
                  {t("Ткани:")} {p.recommended_materials}
                </Typography>
              )}
            </Stack>
          </Stack>

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {pdfUrl && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<PictureAsPdfOutlinedIcon />}
                onClick={() => openExternal(apiUrl(pdfUrl))}
              >
                {t("Открыть PDF")}
              </Button>
            )}
            {p.url && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<OpenInNewIcon />}
                onClick={() => openExternal(p.url)}
              >
                {t("Открыть ссылку")}
              </Button>
            )}
            <Button
              variant="text"
              size="small"
              startIcon={<EditOutlinedIcon />}
              onClick={() => {
                onClose();
                onEdit(p);
              }}
            >
              {t("Редактировать")}
            </Button>
          </Stack>

          {p.notes && (
            <Box sx={{ p: 1.25, borderRadius: "12px", bgcolor: theme.md3.surfaceContainerLow }}>
              <Typography variant="caption" sx={{ fontWeight: 600, display: "block", mb: 0.25 }}>
                {t("Инструкция и заметки")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-wrap" }}>
                {p.notes}
              </Typography>
            </Box>
          )}

          {(p.matching_materials || []).length > 0 && (
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.75 }}>
                {t("Подходящие ткани на складе")}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                {t("Нажмите на ткань, чтобы сразу добавить её в изделие")}
              </Typography>
              <Stack spacing={0.75}>
                {(p.matching_materials as AnyRec[]).map((m) => {
                  const selected = selectedMaterialId === m.id;
                  return (
                    <Card
                      key={m.id}
                      sx={{
                        border: selected ? `2px solid ${theme.palette.primary.main}` : `1px solid ${theme.md3.outlineVariant}`,
                        bgcolor: selected ? theme.md3.primaryContainer : theme.palette.background.paper,
                      }}
                    >
                      <CardActionArea
                        onClick={() => setSelectedMaterialId(selected ? null : m.id)}
                        sx={{ p: 1, display: "flex", flexDirection: "row", alignItems: "center", gap: 1.25, justifyContent: "flex-start" }}
                      >
                        <Box sx={{ width: 44, height: 44, flexShrink: 0 }}>
                          <SwatchImage src={m.primary_media_url} alt={m.name} aspectRatio="1 / 1" compact borderRadius="8px" />
                        </Box>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                            {m.name}
                          </Typography>
                          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Typography variant="caption" color="text.secondary" className="tabular-nums">
                              {t("Свободно")} {num(m.free_qty)} {t("м")}
                            </Typography>
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 600,
                                color: m.fits_single_piece ? theme.md3.success : theme.md3.onWarningContainer,
                              }}
                            >
                              {m.fits_single_piece
                                ? t("цельным отрезом")
                                : t("кусками (до {{len}} м)", { len: num(m.max_free_piece) })}
                            </Typography>
                          </Stack>
                        </Box>
                        {selected && <CheckCircleIcon color="primary" fontSize="small" sx={{ flexShrink: 0 }} />}
                      </CardActionArea>
                    </Card>
                  );
                })}
              </Stack>
            </Box>
          )}

          {(p.projects || []).length > 0 && (
            <>
              <Divider />
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.75 }}>
                  {t("Уже сшито по выкройке")}
                </Typography>
                <Stack spacing={0.75}>
                  {(p.projects as AnyRec[]).map((pr) => (
                    <Card key={pr.link_id || pr.id} sx={{ bgcolor: theme.md3.surfaceContainerLow }}>
                      <CardActionArea
                        onClick={() => {
                          onClose();
                          void navigate({ to: "/projects/$id", params: { id: pr.id } });
                        }}
                        sx={{ px: 1.25, py: 1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}
                      >
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                            {pr.name}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {PROJECT_STATUSES[pr.status] || pr.status}
                            {pr.created_at ? `, ${dateRu(pr.created_at)}` : ""}
                          </Typography>
                        </Box>
                        {pr.cost_share != null && (
                          <Typography variant="caption" className="tabular-nums" sx={{ fontWeight: 600, flexShrink: 0 }}>
                            {money(pr.cost_share)}
                          </Typography>
                        )}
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
