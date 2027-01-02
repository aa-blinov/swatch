import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import Accordion from "@mui/material/Accordion";
import AccordionDetails from "@mui/material/AccordionDetails";
import AccordionSummary from "@mui/material/AccordionSummary";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import IconButton from "@mui/material/IconButton";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../lib/i18n";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import type { AnyRec } from "../../lib/api";
import { attachFiles, type Attachment } from "../../lib/attach";
import { currencySymbol } from "../../lib/currency";
import { cmToMm, parseDecimal } from "../../lib/decimal";
import { MATERIAL_TYPES, UNITS } from "../../lib/format";
import { useDraft } from "../../lib/useDraft";
import { badNumber, toast, toastError, useCategories } from "../../lib/hooks";
import { mutateOfflineSafe } from "../../lib/offline";

const QUICK_TYPES: readonly ["fabric" | "accessory" | "thread" | "other", string, string, string][] = [
  ["fabric", "m", "Ткани", "Ткань"],
  ["accessory", "pcs", "Фурнитура", "Фурнитура"],
  ["thread", "spool", "Нитки", "Нитки"],
  ["other", "pcs", "", "Прочее"],
];

interface BulkRow {
  name: string;
  qty: string;
  widthCm: string;
  price: string;
  file: File | null;
  preview: string;
}

const emptyBulkRow = (): BulkRow => ({
  name: "",
  qty: "",
  widthCm: "150",
  price: "",
  file: null,
  preview: "",
});

import { CategorySelectPair } from "./CategorySelectPair";
import { onPhoto } from "../../theme/overlay";
export { CategorySelectPair };

export function QuickMaterialDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const categories = useCategories();
  const curSym = currencySymbol();

  const [mode, setMode] = useState<"single" | "bulk">("single");
  const [type, setType] = useState<"fabric" | "accessory" | "thread" | "other">("fabric");
  const [categoryId, setCategoryId] = useState("");
  const [unit, setUnit] = useState("m");
  const unitTouched = useRef(false);

  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [qty, setQty] = useState("");
  const [widthCm, setWidthCm] = useState("150");
  const [priceMode, setPriceMode] = useState<"unit" | "total">("unit");
  const [price, setPrice] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([emptyBulkRow()]);

  useEffect(() => {
    if (open && type === "fabric" && !categoryId) {
      const fab = (categories.data || []).find((c: AnyRec) => !c.parent_id && c.name === "Ткани");
      if (fab) setCategoryId(fab.id);
    }
  }, [open, type, categoryId, categories.data]);

  const selectType = (nextType: "fabric" | "accessory" | "thread" | "other", defaultUnit: string, catName: string) => {
    setType(nextType);
    if (!unitTouched.current) setUnit(defaultUnit);
    if (!catName) {
      setCategoryId("");
      return;
    }
    const match = (categories.data || []).find((c: AnyRec) => !c.parent_id && c.name === catName);
    setCategoryId(match ? match.id : "");
  };

  const resetAll = () => {
    setMode("single");
    setType("fabric");
    setCategoryId("");
    setUnit("m");
    unitTouched.current = false;
    setName("");
    setNameError("");
    setQty("");
    setWidthCm("150");
    setPriceMode("unit");
    setPrice("");
    setFile(null);
    setPreview("");
    setBulkRows([emptyBulkRow()]);
  };

  const draft = useDraft(
    open ? "material" : null,
    { mode, type, categoryId, unit, name, qty, widthCm, priceMode, price, file, bulkRows },
    ![name, qty, price].some((v) => v.trim()) &&
      !file &&
      !bulkRows.some((r) => r.name.trim() || r.qty.trim() || r.price.trim() || r.file),
    (d) => {
      unitTouched.current = true;
      setMode(d.mode ?? "single");
      setType(d.type ?? "fabric");
      setCategoryId(d.categoryId ?? "");
      setUnit(d.unit ?? "m");
      setName(d.name ?? "");
      setQty(d.qty ?? "");
      setWidthCm(d.widthCm ?? "150");
      setPriceMode(d.priceMode ?? "unit");
      setPrice(d.price ?? "");
      setFile(d.file ?? null);
      setPreview(d.file ? URL.createObjectURL(d.file) : "");
      // Ссылки на превью живут до перезагрузки, делаем новые
      setBulkRows(
        d.bulkRows?.map((r) => ({ ...r, preview: r.file ? URL.createObjectURL(r.file) : "" })) ?? [emptyBulkRow()],
      );
    },
  );

  const handleClose = () => {
    draft.discard();
    onClose();
  };

  const parsedQty = parseDecimal(qty);
  const hasPositiveQty = parsedQty !== null && parsedQty > 0;
  const isFabricMeters = type === "fabric" && unit === "m";

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["materials"] });
    qc.invalidateQueries({ queryKey: ["material"] });
    qc.invalidateQueries({ queryKey: ["shopping"] });
  };

  const submit = useMutation({
    mutationFn: async () => {
      if (mode === "bulk") {
        const filled = bulkRows.filter((r) => r.name.trim());
        let savedCount = 0;
        let queuedCount = 0;
        let skippedPhotos = 0;
        const photos: Attachment[] = [];
        const done = new Set<BulkRow>();
        for (const row of filled) {
          const rowQty = parseDecimal(row.qty);
          const rowPrice = parseDecimal(row.price);
          const rowWidth = isFabricMeters ? cmToMm(row.widthCm) : null;
          const res = await mutateOfflineSafe<AnyRec>(
            "POST",
            "/api/v1/materials/quick",
            {
              name: row.name.trim(),
              category_id: categoryId || null,
              material_type: type,
              qty: rowQty !== null && rowQty > 0 ? String(rowQty) : null,
              unit,
              unit_cost: rowQty !== null && rowQty > 0 && rowPrice !== null ? String(rowPrice) : null,
              width_mm: rowWidth,
            },
            t("queue.addMaterial", { name: row.name.trim() }),
          ).catch(async (e) => {
            // Сохранённые строки убираем из формы, чтобы повтор отправил только оставшиеся
            setBulkRows((rows) => rows.filter((r) => !done.has(r)));
            refresh();
            await attachFiles(photos, refresh);
            throw e;
          });
          done.add(row);
          if (res.queued) {
            queuedCount++;
            if (row.file) skippedPhotos++;
          } else {
            if (row.file && res.data?.id) {
              photos.push({ file: row.file, ownerType: "material", ownerId: res.data.id });
            }
            savedCount++;
          }
        }
        const complete = await attachFiles(photos, refresh);
        return { count: savedCount, queuedCount, skippedPhotos, complete };
      }
      const parsedPrice = parseDecimal(price);
      const body: AnyRec = {
        name: name.trim(),
        category_id: categoryId || null,
        material_type: type,
        qty: hasPositiveQty ? String(parsedQty) : null,
        unit,
        width_mm: isFabricMeters ? cmToMm(widthCm) : null,
      };
      if (hasPositiveQty && parsedPrice !== null && parsedPrice >= 0) {
        if (priceMode === "unit") body.unit_cost = String(parsedPrice);
        else body.total_cost = String(parsedPrice);
      }
      const res = await mutateOfflineSafe<AnyRec>(
        "POST",
        "/api/v1/materials/quick",
        body,
        t("queue.addMaterial", { name: name.trim() }),
      );
      if (res.queued) {
        return { queuedCount: 1, skippedPhotos: file ? 1 : 0, complete: true };
      }
      const complete =
        !file || !res.data?.id || (await attachFiles([{ file, ownerType: "material", ownerId: res.data.id }], refresh));
      return { count: 1, queuedCount: 0, skippedPhotos: 0, complete };
    },
    onSuccess: (res) => {
      refresh();
      if (!res.complete) {
        // Сообщение с повтором загрузки уже показано
      } else if (res.queuedCount > 0) {
        toast(
          res.skippedPhotos > 0 ? t("queue.savedPhotoSkipped") : t("queue.savedOffline"),
          "info",
        );
      } else if (mode === "bulk") {
        toast(t("Материалы добавлены: {{count}}", { count: res.count ?? 0 }));
      } else {
        toast(t("Материал добавлен"));
      }
      draft.discard();
      resetAll();
      onClose();
    },
    onError: (e) => toastError(e, t("common.error")),
  });

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (mode === "single" && !name.trim()) {
      setNameError(t("Укажите название"));
      return;
    }
    if (mode === "bulk" && !bulkRows.some((r) => r.name.trim())) return;
    const numbers = mode === "bulk" ? bulkRows.filter((r) => r.name.trim()).flatMap((r) => [r.qty, r.price, r.widthCm]) : [qty, price, widthCm];
    if (badNumber(...numbers)) return;
    setNameError("");
    submit.mutate();
  };

  const canSubmit =
    !submit.isPending && (mode === "bulk" ? bulkRows.some((r) => r.name.trim()) : !!name.trim());

  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setPreview(URL.createObjectURL(f));
    }
    e.target.value = "";
  };

  const updateRow = (idx: number, patchRow: Partial<BulkRow>) =>
    setBulkRows((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patchRow } : r)));

  return (
    <ResponsiveSheet
      open={open}
      onClose={handleClose}
      restored={draft.restored}
      title={t("Новый материал")}
      footer={
        <Button
          variant="contained"
          fullWidth
          disabled={!canSubmit}
          onClick={() => handleSubmit()}
        >
          {submit.isPending
            ? t("Сохранение…")
            : mode === "bulk"
              ? t("Добавить все")
              : t("Добавить в каталог")}
        </Button>
      }
    >
      <Box component="form" onSubmit={handleSubmit} noValidate>
        <Stack spacing={2}>
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={mode}
            onChange={(_e, next) => {
              if (next) setMode(next);
            }}
            aria-label={t("Режим добавления")}
          >
            <ToggleButton value="single">{t("Один")}</ToggleButton>
            <ToggleButton value="bulk">{t("Списком")}</ToggleButton>
          </ToggleButtonGroup>

          <Box sx={{ display: "flex", width: "100%", gap: 0.75, pb: 0.25 }}>
            {QUICK_TYPES.map(([k, defaultUnit, catName, label]) => (
              <Chip
                key={k}
                label={t(label)}
                clickable
                color={type === k ? "primary" : "default"}
                variant={type === k ? "filled" : "outlined"}
                onClick={() => selectType(k, defaultUnit, catName)}
                sx={{
                  flex: "1 0 auto",
                  "& .MuiChip-label": { px: { xs: 1, sm: 1.5 } },
                }}
              />
            ))}
          </Box>

          {mode === "single" ? (
            <>
              {/* Компактная полоса фото вместо огромного блока */}
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                  p: 1.25,
                  borderRadius: "16px",
                  bgcolor: theme.md3.surfaceContainerLow,
                }}
              >
                {preview ? (
                  <Box sx={{ position: "relative", width: 56, height: 56, flexShrink: 0 }}>
                    <Box
                      component="img"
                      src={preview}
                      alt={t("Фото ткани")}
                      sx={{ width: 56, height: 56, borderRadius: "8px", objectFit: "cover" }}
                    />
                    <IconButton
                      type="button"
                      size="small"
                      aria-label={t("Убрать фото")}
                      onClick={() => {
                        setFile(null);
                        setPreview("");
                      }}
                      sx={{
                        position: "absolute",
                        top: -8,
                        right: -8,
                        width: 24,
                        height: 24,
                        minWidth: 24,
                        minHeight: 24,
                        ...onPhoto,
                      }}
                    >
                      <CloseIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Box>
                ) : null}
                <Stack direction="row" spacing={1} sx={{ flex: 1 }}>
                  <Button
                    component="label"
                    variant="outlined"
                    size="small"
                    startIcon={<PhotoCameraOutlinedIcon />}
                    sx={{
                      flex: 1,
                      bgcolor: theme.palette.mode === "light" ? theme.palette.background.paper : undefined,
                      border: `1px solid ${theme.md3.outlineVariant}`,
                    }}
                  >
                    {t("Камера")}
                    <input type="file" accept="image/*" capture="environment" hidden onChange={handlePhoto} />
                  </Button>
                  <Button
                    component="label"
                    variant="outlined"
                    size="small"
                    startIcon={<PhotoLibraryOutlinedIcon />}
                    sx={{
                      flex: 1,
                      bgcolor: theme.palette.mode === "light" ? theme.palette.background.paper : undefined,
                      border: `1px solid ${theme.md3.outlineVariant}`,
                    }}
                  >
                    {t("Галерея")}
                    <input type="file" accept="image/*" hidden onChange={handlePhoto} />
                  </Button>
                </Stack>
              </Box>

              <TextField
                label={t("Название")}
                placeholder={t("Например, лён шалфейный")}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError("");
                }}
                error={!!nameError}
                helperText={nameError}
                fullWidth
              />

              <Stack direction="row" spacing={1.5}>
                <TextField
                  label={t("Количество")}
                  placeholder="2,5"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  sx={{ flex: 1 }}
                />
                <FormControl sx={{ width: 120 }}>
                  <InputLabel id="quick-unit-label">{t("Единица")}</InputLabel>
                  <Select
                    labelId="quick-unit-label"
                    label={t("Единица")}
                    value={unit}
                    onChange={(e) => {
                      unitTouched.current = true;
                      setUnit(String(e.target.value));
                    }}
                  >
                    {Object.entries(UNITS).map(([k, v]) => (
                      <MenuItem key={k} value={k}>
                        {v}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Stack>

              {isFabricMeters && (
                <TextField
                  label={t("Ширина ткани, см")}
                  value={widthCm}
                  onChange={(e) => setWidthCm(e.target.value)}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              )}

              <Stack spacing={1}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="body2" color="text.secondary">
                    {t("Стоимость")}
                  </Typography>
                  <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={priceMode}
                    onChange={(_e, next) => {
                      if (next) setPriceMode(next);
                    }}
                  >
                    <ToggleButton value="unit" sx={{ minHeight: 36, px: 1.5, fontSize: "0.75rem" }}>
                      {t("За единицу")}
                    </ToggleButton>
                    <ToggleButton value="total" sx={{ minHeight: 36, px: 1.5, fontSize: "0.75rem" }}>
                      {t("Общая")}
                    </ToggleButton>
                  </ToggleButtonGroup>
                </Stack>
                <TextField
                  label={
                    priceMode === "total"
                      ? `${t("Общая")}, ${curSym}`
                      : t("Цена за единицу, {{currency}}", { currency: curSym })
                  }
                  placeholder={t("Необязательно, можно указать позже")}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  disabled={!hasPositiveQty && qty.trim() !== "" && !price.trim()}
                  helperText={
                    !hasPositiveQty && (qty.trim() || price.trim())
                      ? t("Цена при нулевом остатке не сохраняется — добавьте покупку позже")
                      : t("Фото и цену можно не указывать — их легко добавить потом.")
                  }
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  fullWidth
                />
              </Stack>
            </>
          ) : (
            <Stack spacing={1.5}>
              {bulkRows.map((row, idx) => (
                <Box
                  key={idx}
                  sx={{
                    p: 1.5,
                    borderRadius: "16px",
                    bgcolor: theme.md3.surfaceContainerLow,
                    display: "flex",
                    flexDirection: "column",
                    gap: 1.25,
                  }}
                >
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                      {t("Материал")} {idx + 1}
                    </Typography>
                    {bulkRows.length > 1 && (
                      <IconButton
                        type="button"
                        size="small"
                        aria-label={t("Убрать строку")}
                        onClick={() => setBulkRows((rows) => rows.filter((_, i) => i !== idx))}
                      >
                        <CloseIcon fontSize="small" />
                      </IconButton>
                    )}
                  </Stack>
                  <TextField
                    size="small"
                    label={t("Название")}
                    value={row.name}
                    onChange={(e) => updateRow(idx, { name: e.target.value })}
                    fullWidth
                  />
                  <Stack direction="row" spacing={1}>
                    <TextField
                      size="small"
                      label={t("Кол-во")}
                      value={row.qty}
                      onChange={(e) => updateRow(idx, { qty: e.target.value })}
                      slotProps={{ htmlInput: { inputMode: "decimal" } }}
                      sx={{ flex: 1 }}
                    />
                    {isFabricMeters && (
                      <TextField
                        size="small"
                        label={t("Ширина, см")}
                        value={row.widthCm}
                        onChange={(e) => updateRow(idx, { widthCm: e.target.value })}
                        slotProps={{ htmlInput: { inputMode: "decimal" } }}
                        sx={{ flex: 1 }}
                      />
                    )}
                    <TextField
                      size="small"
                      label={`${t("Цена")}, ${curSym}`}
                      value={row.price}
                      onChange={(e) => updateRow(idx, { price: e.target.value })}
                      slotProps={{ htmlInput: { inputMode: "decimal" } }}
                      sx={{ flex: 1 }}
                    />
                  </Stack>
                  {row.price.trim() && !((parseDecimal(row.qty) ?? 0) > 0) && (
                    <Typography variant="caption" color="text.secondary">
                      {t("Цена при нулевом остатке не сохраняется — добавьте покупку позже")}
                    </Typography>
                  )}
                  <Stack direction="row" spacing={1} alignItems="center">
                    {row.preview && (
                      <Box
                        component="img"
                        src={row.preview}
                        alt=""
                        sx={{ width: 36, height: 36, borderRadius: "8px", objectFit: "cover" }}
                      />
                    )}
                    <Button
                      component="label"
                      variant="text"
                      size="small"
                      startIcon={<PhotoLibraryOutlinedIcon />}
                    >
                      {row.file ? row.file.name : t("Выбрать фото")}
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) updateRow(idx, { file: f, preview: URL.createObjectURL(f) });
                          e.target.value = "";
                        }}
                      />
                    </Button>
                  </Stack>
                </Box>
              ))}
              <Button
                type="button"
                variant="outlined"
                startIcon={<AddIcon />}
                onClick={() => setBulkRows((rows) => [...rows, emptyBulkRow()])}
              >
                {t("Ещё материал")}
              </Button>
            </Stack>
          )}

          <Accordion
            sx={{
              bgcolor: theme.md3.surfaceContainerLow,
              boxShadow: "none",
              "&::before": { display: "none" },
            }}
          >
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {t("Ещё: категория и тип")}
              </Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Stack spacing={2}>
                <CategorySelectPair
                  value={categoryId}
                  onChange={setCategoryId}
                  categories={categories.data || []}
                  emptyLabel={t("Не выбрана")}
                />
                <FormControl fullWidth>
                  <InputLabel id="quick-type-label">{t("Тип")}</InputLabel>
                  <Select
                    labelId="quick-type-label"
                    label={t("Тип")}
                    value={type}
                    onChange={(e) => setType(String(e.target.value) as typeof type)}
                  >
                    {Object.entries(MATERIAL_TYPES).map(([k, v]) => (
                      <MenuItem key={k} value={k}>
                        {v}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Stack>
            </AccordionDetails>
          </Accordion>
        </Stack>
      </Box>
    </ResponsiveSheet>
  );
}
