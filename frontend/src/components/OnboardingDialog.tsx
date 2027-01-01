import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ContentCutOutlinedIcon from "@mui/icons-material/ContentCutOutlined";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import TimerOutlinedIcon from "@mui/icons-material/TimerOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "../lib/i18n";

import { get, type AnyRec } from "../lib/api";
import { ResponsiveSheet } from "./ResponsiveSheet";

export function OnboardingDialog({
  open,
  onClose,
  onOpenTimer,
}: {
  open: boolean;
  onClose: () => void;
  onOpenTimer: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);

  const materials = useQuery({
    queryKey: ["onboarding-materials"],
    queryFn: () => get<AnyRec>("/api/v1/materials?page_size=1"),
    enabled: open,
  });
  const projects = useQuery({
    queryKey: ["onboarding-projects"],
    queryFn: () => get<AnyRec>("/api/v1/projects?page_size=1"),
    enabled: open,
  });
  const sessions = useQuery({
    queryKey: ["onboarding-sessions"],
    queryFn: () => get<AnyRec[]>("/api/v1/work-sessions?page_size=1"),
    enabled: open,
  });

  const dismiss = () => {
    try {
      localStorage.setItem("swatch-onboarding-done", "1");
    } catch {
      /* noop */
    }
    setStep(0);
    onClose();
  };

  const steps = [
    {
      icon: <PhotoCameraOutlinedIcon />,
      title: t("onboarding.step1Title"),
      text: t("onboarding.step1Text"),
      cta: t("onboarding.ctaMaterial"),
      done: Number(materials.data?.total || 0) > 0,
      action: () => {
        dismiss();
        void navigate({ to: "/", search: { add: "material" } as never });
      },
    },
    {
      icon: <ContentCutOutlinedIcon />,
      title: t("onboarding.step2Title"),
      text: t("onboarding.step2Text"),
      cta: t("onboarding.ctaProject"),
      done: Number(projects.data?.total || 0) > 0,
      action: () => {
        dismiss();
        void navigate({ to: "/projects", search: { add: "project" } as never });
      },
    },
    {
      icon: <TimerOutlinedIcon />,
      title: t("onboarding.step3Title"),
      text: t("onboarding.step3Text"),
      cta: t("onboarding.ctaTimer"),
      done: (sessions.data || []).length > 0,
      action: () => {
        dismiss();
        onOpenTimer();
      },
    },
  ];

  const current = steps[step] || steps[0];
  const isLast = step === steps.length - 1;

  return (
    <ResponsiveSheet
      open={open}
      onClose={dismiss}
      title={t("onboarding.title")}
      maxWidth="sm"
      footer={
        <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap>
          <Button variant="text" size="small" color="inherit" onClick={dismiss} sx={{ minHeight: 36, whiteSpace: "nowrap" }}>
            {t("onboarding.skip")}
          </Button>
          <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ ml: "auto" }}>
            <Button
              variant="outlined"
              onClick={() => {
                if (isLast) dismiss();
                else setStep((s) => s + 1);
              }}
              sx={{ whiteSpace: "nowrap" }}
            >
              {isLast ? t("onboarding.done") : t("onboarding.next")}
            </Button>
            <Button variant="contained" onClick={current.action} sx={{ whiteSpace: "nowrap" }}>
              {current.cta}
            </Button>
          </Stack>
        </Stack>
      }
    >
      <Stack spacing={2}>
        <Box>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
            <Typography variant="body2" color="text.secondary">
              {t("onboarding.subtitle")}
            </Typography>
            <Typography variant="caption" color="text.secondary" className="tabular-nums" sx={{ whiteSpace: "nowrap" }}>
              {t("onboarding.stepOf", { current: step + 1, total: steps.length })}
            </Typography>
          </Stack>
          <LinearProgress
            variant="determinate"
            value={((step + 1) / steps.length) * 100}
            sx={{ height: 5, borderRadius: 99 }}
          />
        </Box>
        <Box
          sx={{
            p: 2.5,
            borderRadius: "16px",
            bgcolor: theme.md3.surfaceContainerLow,
          }}
        >
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              bgcolor: theme.md3.primaryContainer,
              color: theme.md3.onPrimaryContainer,
              mb: 1.5,
            }}
          >
            {current.icon}
          </Box>
          <Typography variant="h3" sx={{ mb: 0.75 }}>
            {current.title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.5 }}>
            {current.text}
          </Typography>
          {current.done && (
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1.5, color: theme.md3.success }}>
              <CheckCircleOutlineIcon fontSize="small" />
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {t("onboarding.stepDone")}
              </Typography>
            </Stack>
          )}
        </Box>
      </Stack>
    </ResponsiveSheet>
  );
}
