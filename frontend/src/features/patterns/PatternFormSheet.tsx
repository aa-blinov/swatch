import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import Accordion from "@mui/material/Accordion";
import AccordionDetails from "@mui/material/AccordionDetails";
import AccordionSummary from "@mui/material/AccordionSummary";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { patch, post, type AnyRec } from "../../lib/api";
import { attachFiles } from "../../lib/attach";
import { currencySymbol } from "../../lib/currency";
import { parseDecimal } from "../../lib/decimal";
import { badNumber, toast } from "../../lib/hooks";
import { useDraft } from "../../lib/useDraft";
import { useTranslation } from "../../lib/i18n";
import { apiUrl, openExternal } from "../../platform";

export function PatternFormSheet({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: AnyRec | null;
  onClose: () => void;
  onSaved?: (pattern: AnyRec) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const curSym = currencySymbol();

  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState("");
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [removePdf, setRemovePdf] = useState(false);
  const [extraOpen, setExtraOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    project_type: "",
    author: "",
    sizes: "",
    purchase_cost: "",
    recommended_usage: "",
    recommended_width_cm: "",
    recommended_materials: "",
    url: "",
    notes: "",
  });

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setForm({
        name: editing.name || "",
        project_type: editing.project_type || "",
        author: editing.author || "",
        sizes: editing.sizes || "",
        purchase_cost: editing.purchase_cost != null ? String(editing.purchase_cost) : "",
        recommended_usage: editing.recommended_usage || "",
        recommended_width_cm: editing.recommended_width_mm ? String(Math.round(editing.recommended_width_mm / 10)) : "",
        recommended_materials: editing.recommended_materials || "",
        url: editing.url || "",
        notes: editing.notes || "",
      });
      const hasExtra = Boolean(
        editing.project_type ||
          editing.author ||
          editing.purchase_cost != null ||
          editing.recommended_width_mm ||
          editing.recommended_materials ||
          editing.notes,
      );
      setExtraOpen(hasExtra);
    } else {
      setForm({
        name: "",
        project_type: "",
        author: "",
        sizes: "",
        purchase_cost: "",
        recommended_usage: "",
        recommended_width_cm: "",
        recommended_materials: "",
        url: "",
        notes: "",
      });
      setExtraOpen(false);
    }
    setNameError("");
    setCoverFile(null);
    setCoverPreview(null);
    setRemoveCover(false);
    setPdfFile(null);
    setRemovePdf(false);
  }, [open, editing]);

  useEffect(() => {
    if (!coverFile) {
      setCoverPreview(null);
      return;
    }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* noop */
      }
    };
  }, [coverFile]);

  const draft = useDraft(
    open && !editing ? "pattern" : null,
    { form, coverFile, pdfFile },
    !Object.values(form).some((v) => v.trim()) && !coverFile && !pdfFile,
    (d) => {
      if (d.form) {
        setForm(d.form);
        const { name: _name, sizes: _sizes, recommended_usage: _usage, url: _url, ...extra } = d.form;
        setExtraOpen(Object.values(extra).some(Boolean));
      }
      setCoverFile(d.coverFile ?? null);
      setPdfFile(d.pdfFile ?? null);
    },
  );

  const existingCoverUrl = !removeCover && editing?.primary_media_url && editing?.primary_media_kind !== "pdf"
    ? apiUrl(editing.primary_media_url)
    : null;
  const shownCoverUrl = coverPreview || existingCoverUrl;

  const existingPdfUrl = !removePdf && editing?.pdf_media_url ? editing.pdf_media_url : null;
  const existingPdfName = !removePdf ? (editing?.pdf_original_name || (existingPdfUrl ? t("PDF-файл выкройки") : null)) : null;

  const savePattern = async () => {
    if (!form.name.trim()) {
      setNameError(t("Укажите название выкройки"));
      return;
    }
    if (badNumber(form.purchase_cost, form.recommended_width_cm)) return;
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        project_type: form.project_type,
        author: form.author,
        sizes: form.sizes,
        purchase_cost: parseDecimal(form.purchase_cost) != null ? String(parseDecimal(form.purchase_cost)) : null,
        recommended_usage: form.recommended_usage,
        recommended_width_mm: parseDecimal(form.recommended_width_cm)
          ? Math.round((parseDecimal(form.recommended_width_cm) || 0) * 10)
          : null,
        recommended_materials: form.recommended_materials,
        url: form.url,
        notes: form.notes,
        primary_media_id: removeCover ? null : (editing?.primary_media_kind === "pdf" ? null : (editing?.primary_media_id || null)),
        pdf_media_id: removePdf ? null : (editing?.pdf_media_id || null),
      };
      let saved = editing
        ? await patch<AnyRec>(`/api/v1/patterns/${editing.id}`, payload)
        : await post<AnyRec>("/api/v1/patterns", payload);
      const refresh = () => {
        qc.invalidateQueries({ queryKey: ["pattern", saved.id] });
        qc.invalidateQueries({ queryKey: ["patterns"] });
      };
      const files = [coverFile, pdfFile].filter((f) => f !== null);
      const complete = await attachFiles(
        files.map((file) => ({ file, ownerType: "pattern", ownerId: saved.id })),
        refresh,
      );
      refresh();
      if (complete) toast(editing ? t("Выкройка обновлена") : t("Выкройка сохранена"));
      draft.discard();
      onSaved?.(saved);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onClose={() => {
        draft.discard();
        onClose();
      }}
      restored={draft.restored}
      title={editing ? t("Изменить выкройку") : t("Новая выкройка")}
      footer={
        <Button variant="contained" fullWidth disabled={saving || !form.name.trim()} onClick={() => void savePattern()}>
          {saving ? t("Сохранение…") : t("Сохранить выкройку")}
        </Button>
      }
    >
      <Stack spacing={2}>
        <TextField
          label={t("Название")}
          placeholder={t("Например, платье А-силуэта")}
          value={form.name}
          onChange={(e) => {
            setForm({ ...form, name: e.target.value });
            setNameError("");
          }}
          error={!!nameError}
          helperText={nameError}
          fullWidth
        />

        {/* Два раздельных слота: фото обложки + PDF-файл выкройки */}
        <Stack direction="row" spacing={1.25} alignItems="stretch">
          <Box
            sx={{
              flex: 1,
              minWidth: 0,
              p: 1.25,
              borderRadius: "12px",
              bgcolor: theme.md3.surfaceContainerLow,
              border: `1px dashed ${shownCoverUrl ? theme.palette.primary.main : theme.md3.outlineVariant}`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 1,
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center">
              {shownCoverUrl ? (
                <Box
                  component="img"
                  src={shownCoverUrl}
                  alt={t("Обложка")}
                  sx={{ width: 42, height: 42, borderRadius: "8px", objectFit: "cover", flexShrink: 0 }}
                />
              ) : (
                <PhotoCameraOutlinedIcon fontSize="small" color="action" sx={{ flexShrink: 0 }} />
              )}
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="caption" sx={{ fontWeight: 600, display: "block" }} noWrap>
                  {t("Фото обложки")}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                  {coverFile ? coverFile.name : shownCoverUrl ? t("Загружено") : t("Для карточки")}
                </Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
              {(coverFile || existingCoverUrl) && (
                <IconButton
                  size="small"
                  aria-label={t("Убрать фото")}
                  onClick={() => {
                    if (coverFile) setCoverFile(null);
                    else setRemoveCover(true);
                  }}
                >
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              )}
              <Button component="label" className="tap" size="small" variant="text" sx={{ minHeight: 30, px: 1 }}>
                {shownCoverUrl ? t("Заменить") : t("Загрузить")}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.target.value = "";
                    if (f) {
                      setCoverFile(f);
                      setRemoveCover(false);
                    }
                  }}
                />
              </Button>
            </Stack>
          </Box>

          <Box
            sx={{
              flex: 1,
              minWidth: 0,
              p: 1.25,
              borderRadius: "12px",
              bgcolor: theme.md3.surfaceContainerLow,
              border: `1px dashed ${(pdfFile || existingPdfUrl) ? theme.palette.primary.main : theme.md3.outlineVariant}`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 1,
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center">
              <PictureAsPdfOutlinedIcon
                fontSize="small"
                color={pdfFile || existingPdfUrl ? "primary" : "action"}
                sx={{ flexShrink: 0 }}
              />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="caption" sx={{ fontWeight: 600, display: "block" }} noWrap>
                  {t("PDF выкройки")}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                  {pdfFile ? pdfFile.name : existingPdfName || t("Файл для печати")}
                </Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
              {existingPdfUrl && !pdfFile && (
                <IconButton
                  size="small"
                  aria-label={t("Открыть PDF")}
                  onClick={() => openExternal(apiUrl(existingPdfUrl))}
                >
                  <OpenInNewIcon fontSize="small" />
                </IconButton>
              )}
              {(pdfFile || existingPdfUrl) && (
                <IconButton
                  size="small"
                  aria-label={t("Убрать PDF")}
                  onClick={() => {
                    if (pdfFile) setPdfFile(null);
                    else setRemovePdf(true);
                  }}
                >
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              )}
              <Button component="label" className="tap" size="small" variant="text" sx={{ minHeight: 30, px: 1 }}>
                {pdfFile || existingPdfUrl ? t("Заменить") : t("Загрузить")}
                <input
                  type="file"
                  accept="application/pdf"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.target.value = "";
                    if (f) {
                      setPdfFile(f);
                      setRemovePdf(false);
                    }
                  }}
                />
              </Button>
            </Stack>
          </Box>
        </Stack>

        <Stack direction="row" spacing={1.5}>
          <TextField
            label={t("Размеры")}
            placeholder="42–48"
            value={form.sizes}
            onChange={(e) => setForm({ ...form, sizes: e.target.value })}
            fullWidth
          />
          <TextField
            label={t("Расход ткани, м")}
            placeholder="2,2"
            value={form.recommended_usage}
            onChange={(e) => setForm({ ...form, recommended_usage: e.target.value })}
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
            fullWidth
          />
        </Stack>

        <TextField
          label={t("Ссылка на выкройку")}
          placeholder="https://…"
          value={form.url}
          onChange={(e) => setForm({ ...form, url: e.target.value })}
          slotProps={{ htmlInput: { inputMode: "url", autoCapitalize: "none" } }}
          fullWidth
        />

        <Accordion
          expanded={extraOpen}
          onChange={(_e, exp) => setExtraOpen(exp)}
          disableGutters
          elevation={0}
          sx={{
            bgcolor: theme.md3.surfaceContainerLow,
            "&::before": { display: "none" },
          }}
        >
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {t("Дополнительно")}
            </Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ pt: 0 }}>
            <Stack spacing={2}>
              <Stack direction="row" spacing={1.5}>
                <TextField
                  label={t("Тип изделия")}
                  placeholder={t("Платье, брюки…")}
                  value={form.project_type}
                  onChange={(e) => setForm({ ...form, project_type: e.target.value })}
                  fullWidth
                />
                <TextField
                  label={t("Автор / бренд")}
                  value={form.author}
                  onChange={(e) => setForm({ ...form, author: e.target.value })}
                  fullWidth
                />
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <TextField
                  label={t("Стоимость покупки, {{currency}}", { currency: curSym })}
                  value={form.purchase_cost}
                  onChange={(e) => setForm({ ...form, purchase_cost: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
                <TextField
                  label={t("Ширина ткани, см")}
                  value={form.recommended_width_cm}
                  onChange={(e) => setForm({ ...form, recommended_width_cm: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              </Stack>
              <TextField
                label={t("Рекомендуемые ткани")}
                placeholder={t("Лён, вискоза, хлопок…")}
                value={form.recommended_materials}
                onChange={(e) => setForm({ ...form, recommended_materials: e.target.value })}
                fullWidth
              />
              <TextField
                label={t("Инструкция и заметки")}
                multiline
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                fullWidth
              />
            </Stack>
          </AccordionDetails>
        </Accordion>
      </Stack>
    </ResponsiveSheet>
  );
}
