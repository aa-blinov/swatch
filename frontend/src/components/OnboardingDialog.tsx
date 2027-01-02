import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import CheckroomOutlinedIcon from "@mui/icons-material/CheckroomOutlined";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import StorefrontOutlinedIcon from "@mui/icons-material/StorefrontOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { patch, post, type AnyRec } from "../lib/api";
import { setCurrency } from "../lib/currency";
import { parseDecimal } from "../lib/decimal";
import { toast, toastError, useMe } from "../lib/hooks";
import i18n, { useTranslation } from "../lib/i18n";
import { Logo } from "./Logo";
import { ResponsiveSheet } from "./ResponsiveSheet";

const QUICK_CURRENCIES: readonly [string, string][] = [
  ["KZT", "₸"],
  ["RUB", "₽"],
  ["USD", "$"],
  ["EUR", "€"],
];

type WorkMode = "self" | "orders" | "both";

export function OnboardingDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
  onOpenTimer?: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useMe();

  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [currency, setCurrencyVal] = useState("KZT");
  const [rate, setRate] = useState("");
  const [workMode, setWorkMode] = useState<WorkMode>("both");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const s = (me.data?.settings || {}) as AnyRec;
    setStep(0);
    setName(String(me.data?.display_name || ""));
    setCurrencyVal(String(s.currency || "KZT"));
    setRate(s.hourly_rate != null ? String(s.hourly_rate) : "");
    const wm = String(s.work_mode || "both");
    setWorkMode(wm === "self" || wm === "orders" || wm === "both" ? wm : "both");
  }, [open, me.data]);

  const persistSettings = async (markDone: boolean) => {
    const parsedRate = rate.trim() === "" ? null : parseDecimal(rate);
    await patch("/api/v1/settings", {
      display_name: name.trim(),
      currency: currency.slice(0, 8),
      hourly_rate: parsedRate != null ? String(parsedRate) : null,
      work_mode: workMode,
      ...(markDone ? { onboarding_done: true } : {}),
    });
    setCurrency(currency);
    try {
      localStorage.setItem("swatch-onboarding-done", "1");
    } catch {
      /* noop */
    }
  };

  const finishAndRefresh = async () => {
    await qc.invalidateQueries();
    onClose();
  };

  const handleSkip = async () => {
    setBusy(true);
    try {
      await patch("/api/v1/settings", { onboarding_done: true });
      try {
        localStorage.setItem("swatch-onboarding-done", "1");
      } catch {
        /* noop */
      }
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      // Закрываем и без сети, иначе из окна не выйти
      onClose();
      setBusy(false);
    }
  };

  const handleAddMaterial = async () => {
    setBusy(true);
    try {
      await persistSettings(true);
      await finishAndRefresh();
      void navigate({ to: "/", search: { add: "material" } as never });
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    setBusy(true);
    try {
      await persistSettings(true);
      await post("/api/v1/onboarding/demo", { lang: i18n.language.startsWith("en") ? "en" : "ru" });
      await finishAndRefresh();
      toast(t("onboarding.demoLoaded"), "success");
      void navigate({ to: "/" });
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const handleFinishOnly = async () => {
    setBusy(true);
    try {
      await persistSettings(true);
      await finishAndRefresh();
    } catch (e) {
      toastError(e, t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const modeCards: { value: WorkMode; icon: React.ReactNode; title: string; desc: string }[] = [
    {
      value: "self",
      icon: <CheckroomOutlinedIcon fontSize="small" />,
      title: t("onboarding.modeSelf"),
      desc: t("onboarding.modeSelfDesc"),
    },
    {
      value: "orders",
      icon: <ReceiptLongOutlinedIcon fontSize="small" />,
      title: t("onboarding.modeOrders"),
      desc: t("onboarding.modeOrdersDesc"),
    },
    {
      value: "both",
      icon: <StorefrontOutlinedIcon fontSize="small" />,
      title: t("onboarding.modeBoth"),
      desc: t("onboarding.modeBothDesc"),
    },
  ];

  const isQuickCurrency = QUICK_CURRENCIES.some(([code]) => code === currency);

  return (
    <ResponsiveSheet
      open={open}
      onClose={() => {
        if (!busy) void handleSkip();
      }}
      title={t("onboarding.title")}
      maxWidth="sm"
      footer={
        step < 2 ? (
          <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center">
            <Button
              variant="text"
              size="small"
              color="inherit"
              disabled={busy}
              onClick={() => (step === 0 ? void handleSkip() : setStep((s) => s - 1))}
              sx={{ minHeight: 40, whiteSpace: "nowrap" }}
            >
              {step === 0 ? t("onboarding.skip") : t("onboarding.back")}
            </Button>
            <Button
              variant="contained"
              disabled={busy}
              onClick={() => setStep((s) => s + 1)}
              sx={{ minHeight: 44, px: 3, whiteSpace: "nowrap" }}
            >
              {t("onboarding.next")}
            </Button>
          </Stack>
        ) : (
          <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center">
            <Button
              variant="text"
              size="small"
              color="inherit"
              disabled={busy}
              onClick={() => setStep(1)}
              sx={{ minHeight: 40, whiteSpace: "nowrap" }}
            >
              {t("onboarding.back")}
            </Button>
            <Button
              variant="text"
              size="small"
              disabled={busy}
              onClick={() => void handleFinishOnly()}
              sx={{ minHeight: 40, whiteSpace: "nowrap" }}
            >
              {t("onboarding.skipAndLook")}
            </Button>
          </Stack>
        )
      }
    >
      <Stack spacing={2}>
        <Box>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
            <Typography variant="body2" color="text.secondary">
              {t("onboarding.subtitle")}
            </Typography>
            <Typography variant="caption" color="text.secondary" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
              {t("onboarding.stepOf", { current: step + 1, total: 3 })}
            </Typography>
          </Stack>
          <LinearProgress
            variant="determinate"
            value={((step + 1) / 3) * 100}
            sx={{ height: 5, borderRadius: 99 }}
          />
        </Box>

        {step === 0 && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Logo size={72} />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h3" sx={{ mb: 0.25 }}>
                  {t("onboarding.step1Title")}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.4 }}>
                  {t("onboarding.step1Hint")}
                </Typography>
              </Box>
            </Stack>

            <TextField
              label={t("onboarding.nameLabel")}
              placeholder={t("onboarding.namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              fullWidth
            />

            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
                {t("onboarding.currencyLabel")}
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  value={isQuickCurrency ? currency : null}
                  onChange={(_e, next) => {
                    if (next) setCurrencyVal(String(next));
                  }}
                  sx={{
                    bgcolor: theme.md3.surfaceContainer,
                    borderRadius: 999,
                    p: 0.35,
                    "& .MuiToggleButtonGroup-grouped": {
                      border: 0,
                      borderRadius: "999px !important",
                      minWidth: 48,
                      minHeight: 36,
                      fontWeight: 600,
                      "&.Mui-selected": {
                        bgcolor: theme.palette.mode === "light" ? "#FFFFFF" : theme.md3.surfaceContainerHigh,
                        color: theme.md3.onSurface,
                      },
                    },
                  }}
                >
                  {QUICK_CURRENCIES.map(([code, sym]) => (
                    <ToggleButton key={code} value={code}>
                      {sym}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                <FormControl size="small" sx={{ minWidth: 118, flex: 1 }}>
                  <InputLabel id="ob-currency-more">{t("Основная валюта")}</InputLabel>
                  <Select
                    labelId="ob-currency-more"
                    label={t("Основная валюта")}
                    value={currency}
                    onChange={(e) => setCurrencyVal(String(e.target.value))}
                  >
                    <MenuItem value="KZT">KZT (₸)</MenuItem>
                    <MenuItem value="RUB">RUB (₽)</MenuItem>
                    <MenuItem value="USD">USD ($)</MenuItem>
                    <MenuItem value="EUR">EUR (€)</MenuItem>
                    <MenuItem value="UZS">UZS</MenuItem>
                    <MenuItem value="KGS">KGS</MenuItem>
                  </Select>
                </FormControl>
              </Stack>
            </Box>

            <TextField
              label={t("onboarding.rateLabel")}
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              helperText={t("onboarding.rateHint")}
              slotProps={{ htmlInput: { inputMode: "decimal" } }}
              fullWidth
            />
          </Stack>
        )}

        {step === 1 && (
          <Stack spacing={1.5}>
            <Box>
              <Typography variant="h3" sx={{ mb: 0.25 }}>
                {t("onboarding.step2Title")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.4 }}>
                {t("onboarding.step2Hint")}
              </Typography>
            </Box>
            {modeCards.map((opt) => {
              const selected = workMode === opt.value;
              return (
                <Box
                  key={opt.value}
                  component="button"
                  type="button"
                  onClick={() => setWorkMode(opt.value)}
                  sx={{
                    width: "100%",
                    border: `1.5px solid ${selected ? theme.palette.primary.main : theme.md3.outlineVariant}`,
                    borderRadius: "14px",
                    bgcolor: selected ? alpha(theme.palette.primary.main, 0.08) : theme.md3.surfaceContainerLow,
                    p: 1.75,
                    cursor: "pointer",
                    textAlign: "left",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 1.5,
                    fontFamily: "inherit",
                    color: "inherit",
                    transition: "border-color var(--sw-fast) ease, background-color var(--sw-fast) ease",
                  }}
                >
                  <Box
                    sx={{
                      width: 38,
                      height: 38,
                      borderRadius: "50%",
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      bgcolor: selected ? theme.md3.primaryContainer : theme.md3.surfaceContainer,
                      color: selected ? theme.md3.onPrimaryContainer : theme.md3.onSurfaceVariant,
                    }}
                  >
                    {opt.icon}
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                      {opt.title}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.4, mt: 0.25 }}>
                      {opt.desc}
                    </Typography>
                  </Box>
                </Box>
              );
            })}
          </Stack>
        )}

        {step === 2 && (
          <Stack spacing={1.75}>
            <Box>
              <Typography variant="h3" sx={{ mb: 0.25 }}>
                {t("onboarding.step3Title")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.45 }}>
                {t("onboarding.step3Hint")}
              </Typography>
            </Box>

            <Button
              variant="contained"
              size="large"
              disabled={busy}
              startIcon={<PhotoCameraOutlinedIcon />}
              onClick={() => void handleAddMaterial()}
              sx={{ minHeight: 50, width: "100%" }}
            >
              {t("onboarding.ctaMaterial")}
            </Button>

            <Box
              sx={{
                p: 2,
                borderRadius: "14px",
                bgcolor: theme.md3.surfaceContainerLow,
                border: `1px solid ${theme.md3.outlineVariant}`,
              }}
            >
              <Stack spacing={1.25}>
                <Stack direction="row" spacing={1.25} alignItems="flex-start">
                  <Box
                    sx={{
                      width: 36,
                      height: 36,
                      borderRadius: "50%",
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      bgcolor: theme.md3.primaryContainer,
                      color: theme.md3.onPrimaryContainer,
                    }}
                  >
                    <AutoAwesomeOutlinedIcon fontSize="small" />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                      {t("onboarding.sampleTitle")}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.4, mt: 0.25 }}>
                      {t("onboarding.sampleText")}
                    </Typography>
                  </Box>
                </Stack>
                <Button
                  variant="outlined"
                  disabled={busy}
                  onClick={() => void handleLoadDemo()}
                  sx={{ minHeight: 42, width: "100%" }}
                >
                  {t("onboarding.ctaDemo")}
                </Button>
              </Stack>
            </Box>
          </Stack>
        )}
      </Stack>
    </ResponsiveSheet>
  );
}
