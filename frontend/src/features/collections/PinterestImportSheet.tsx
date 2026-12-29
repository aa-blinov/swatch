import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CloseIcon from "@mui/icons-material/Close";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Grid from "@mui/material/Grid";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { patch, post, type AnyRec } from "../../lib/api";
import { toast } from "../../lib/hooks";

export interface PinterestPinPreview {
  pin_url: string;
  title: string;
  image_url: string;
  thumb_url: string;
}

interface PreviewResponse {
  kind: "board" | "profile" | "pin";
  source_url: string;
  board_title: string;
  board_description: string;
  items: PinterestPinPreview[];
}

export function PinterestImportSheet({
  open,
  onClose,
  collectionId,
  initialUrl = "",
  autoFetch = false,
  existingPinUrls = [],
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  collectionId?: string;
  initialUrl?: string;
  autoFetch?: boolean;
  existingPinUrls?: string[];
  onImported?: (collectionId: string, count: number) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();

  const [step, setStep] = useState<"url" | "preview" | "importing">("url");
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [boardName, setBoardName] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [doneCount, setDoneCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [currentThumb, setCurrentThumb] = useState<string | null>(null);
  const autoFetchedRef = useRef(false);

  const existingSet = useMemo(
    () => new Set(existingPinUrls.filter(Boolean)),
    [existingPinUrls],
  );

  const itemKey = (it: PinterestPinPreview) => it.pin_url || it.image_url;

  const fetchPreview = useCallback(
    async (targetUrl: string) => {
      const cleaned = targetUrl.trim();
      if (!cleaned) {
        setError(t("Укажите ссылку на доску, профиль или пин Pinterest"));
        return;
      }
      setError("");
      setLoadingPreview(true);
      try {
        const res = await post<PreviewResponse>("/api/v1/pinterest/preview", { url: cleaned });
        setPreview(res);
        setBoardName(res.board_title || t("Доска Pinterest"));
        const nextSel = new Set<string>();
        for (const it of res.items) {
          if (it.pin_url && existingSet.has(it.pin_url)) continue;
          nextSel.add(itemKey(it));
        }
        setSelected(nextSel);
        setStep("preview");
      } catch (e) {
        setError(
          e instanceof Error && e.message
            ? e.message
            : t("Не удалось получить пины — проверьте, что доска публичная (не секретная) и ссылка верная."),
        );
        setStep("url");
      } finally {
        setLoadingPreview(false);
      }
    },
    [existingSet, t],
  );

  useEffect(() => {
    if (!open) {
      autoFetchedRef.current = false;
      return;
    }
    setUrlInput(initialUrl || "");
    setError("");
    setPreview(null);
    setStep("url");
    setDoneCount(0);
    setTotalCount(0);
    setCurrentThumb(null);
    if (autoFetch && initialUrl.trim() && !autoFetchedRef.current) {
      autoFetchedRef.current = true;
      void fetchPreview(initialUrl);
    }
  }, [open, initialUrl, autoFetch, fetchPreview]);

  const selectableItems = useMemo(
    () => (preview?.items || []).filter((it) => !(it.pin_url && existingSet.has(it.pin_url))),
    [preview, existingSet],
  );

  const toggleItem = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size >= selectableItems.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(selectableItems.map(itemKey)));
    }
  };

  const runImport = async () => {
    if (!preview) return;
    const chosen = preview.items.filter((it) => selected.has(itemKey(it)));
    if (!chosen.length) return;
    if (!collectionId && !boardName.trim()) {
      setError(t("Укажите название идеи"));
      return;
    }

    setError("");
    setStep("importing");
    setDoneCount(0);
    setTotalCount(chosen.length);
    setCurrentThumb(chosen[0]?.thumb_url || null);

    try {
      let targetId = collectionId || "";
      if (!targetId) {
        const created = await post<AnyRec>("/api/v1/collections", {
          name: boardName.trim(),
          description: preview.board_description || "",
          pinterest_url: preview.source_url,
        });
        targetId = String(created.id);
      } else {
        await patch(`/api/v1/collections/${targetId}`, {
          pinterest_url: preview.source_url,
        }).catch(() => {});
      }

      let added = 0;
      let finished = 0;
      for (let i = 0; i < chosen.length; i += 2) {
        const chunk = chosen.slice(i, i + 2);
        setCurrentThumb(chunk[0]?.thumb_url || null);
        const results = await Promise.allSettled(
          chunk.map((it) =>
            post<AnyRec>(`/api/v1/collections/${targetId}/pinterest-pin`, {
              pin_url: it.pin_url,
              image_url: it.image_url,
              thumb_url: it.thumb_url,
              title: it.title,
            }),
          ),
        );
        for (const r of results) {
          finished += 1;
          if (r.status === "fulfilled" && !r.value?.skipped) added += 1;
        }
        setDoneCount(finished);
      }

      await qc.invalidateQueries({ queryKey: ["collections"] });
      await qc.invalidateQueries({ queryKey: ["collection", targetId] });
      toast(t("Импортировано из Pinterest: {{count}}", { count: added }));
      onImported?.(targetId, added);
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t("Не удалось импортировать пины"));
      setStep("preview");
    }
  };

  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <ResponsiveSheet
      open={open}
      onClose={() => {
        if (step !== "importing") onClose();
      }}
      title={collectionId ? t("Обновить из Pinterest") : t("Импорт из Pinterest")}
      maxWidth="sm"
      footer={
        step === "url" ? (
          <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
            <Button variant="text" onClick={onClose} disabled={loadingPreview}>
              {t("Отмена")}
            </Button>
            <Button
              variant="contained"
              disabled={loadingPreview || !urlInput.trim()}
              startIcon={loadingPreview ? <CircularProgress size={16} color="inherit" /> : undefined}
              onClick={() => void fetchPreview(urlInput)}
            >
              {loadingPreview ? t("Загружаем…") : t("Загрузить пины")}
            </Button>
          </Stack>
        ) : step === "preview" ? (
          <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
            <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => setStep("url")}>
              {t("Назад")}
            </Button>
            <Button
              variant="contained"
              disabled={selected.size === 0 || (!collectionId && !boardName.trim())}
              onClick={() => void runImport()}
            >
              {t("Импортировать ({{count}})", { count: selected.size })}
            </Button>
          </Stack>
        ) : undefined
      }
    >
      <Stack spacing={2}>
        {step === "url" && (
          <>
            <TextField
              label={t("Ссылка на доску, профиль или пин")}
              placeholder="https://pinterest.com/username/board/"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                setError("");
              }}
              helperText={t("Поддерживаются публичные доски, профили, отдельные пины и ссылки pin.it. Фото сохраняются в вашу мастерскую и работают без интернета.")}
              fullWidth
              autoFocus
            />
            {error && <Alert severity="error">{error}</Alert>}
          </>
        )}

        {step === "preview" && preview && (
          <>
            {!collectionId && (
              <TextField
                label={t("Название идеи")}
                value={boardName}
                onChange={(e) => setBoardName(e.target.value)}
                fullWidth
                size="small"
              />
            )}
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
              <Typography variant="body2" color="text.secondary">
                {t("Найдено {{total}}, выбрано {{selected}}", {
                  total: preview.items.length,
                  selected: selected.size,
                })}
              </Typography>
              {selectableItems.length > 0 && (
                <Button size="small" variant="text" onClick={toggleAll}>
                  {selected.size >= selectableItems.length ? t("Снять выбор") : t("Выбрать все")}
                </Button>
              )}
            </Stack>
            {error && <Alert severity="error">{error}</Alert>}
            <Grid container spacing={1} sx={{ maxHeight: "52dvh", overflowY: "auto", pr: 0.25 }}>
              {preview.items.map((it) => {
                const key = itemKey(it);
                const alreadyIn = Boolean(it.pin_url && existingSet.has(it.pin_url));
                const checked = !alreadyIn && selected.has(key);
                return (
                  <Grid key={key} size={{ xs: 4, sm: 3 }}>
                    <Card
                      sx={{
                        position: "relative",
                        overflow: "hidden",
                        opacity: alreadyIn ? 0.58 : 1,
                        outline: checked ? `2px solid ${theme.palette.primary.main}` : "none",
                        outlineOffset: -2,
                      }}
                    >
                      <CardActionArea disabled={alreadyIn} onClick={() => toggleItem(key)}>
                        <Box
                          component="img"
                          src={it.thumb_url}
                          alt={it.title || ""}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          sx={{
                            display: "block",
                            width: "100%",
                            aspectRatio: "4 / 5",
                            objectFit: "cover",
                            bgcolor: theme.md3.surfaceContainer,
                          }}
                        />
                        {alreadyIn ? (
                          <Chip
                            size="small"
                            label={t("Уже в идее")}
                            sx={{
                              position: "absolute",
                              top: 6,
                              left: 6,
                              height: 20,
                              fontSize: "0.625rem",
                              fontWeight: 600,
                              bgcolor: theme.md3.surfaceContainerHigh,
                              color: theme.md3.onSurface,
                            }}
                          />
                        ) : checked ? (
                          <Box
                            sx={{
                              position: "absolute",
                              top: 6,
                              right: 6,
                              width: 24,
                              height: 24,
                              borderRadius: "50%",
                              bgcolor: "#fff",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <CheckCircleIcon color="primary" sx={{ fontSize: 22 }} />
                          </Box>
                        ) : (
                          <Box
                            sx={{
                              position: "absolute",
                              top: 6,
                              right: 6,
                              width: 22,
                              height: 22,
                              borderRadius: "50%",
                              border: "2px solid #fff",
                              bgcolor: "rgba(0,0,0,0.28)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <CloseIcon sx={{ fontSize: 0, opacity: 0 }} />
                          </Box>
                        )}
                      </CardActionArea>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          </>
        )}

        {step === "importing" && (
          <Stack spacing={2} alignItems="center" sx={{ py: 2 }}>
            {currentThumb && (
              <Box
                component="img"
                src={currentThumb}
                alt=""
                referrerPolicy="no-referrer"
                sx={{
                  width: 120,
                  height: 150,
                  borderRadius: "14px",
                  objectFit: "cover",
                  bgcolor: theme.md3.surfaceContainer,
                }}
              />
            )}
            <Stack spacing={0.75} sx={{ width: "100%" }}>
              <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "center" }}>
                {t("Импортируем {{done}} из {{total}}…", { done: doneCount, total: totalCount })}
              </Typography>
              <LinearProgress
                variant="determinate"
                value={progressPct}
                sx={{ height: 8, borderRadius: 99 }}
              />
            </Stack>
          </Stack>
        )}
      </Stack>
    </ResponsiveSheet>
  );
}
