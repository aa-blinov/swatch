import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Logo } from "../../components/Logo";
import { get, post, type AnyRec } from "../../lib/api";
import { clearMediaCaches } from "../../lib/imagePreload";
import i18n, { useTranslation, changeLanguage } from "../../lib/i18n";

type AuthMode = "login" | "register" | "reset-request" | "reset-confirm";

export function LoginPage() {
  const { t } = useTranslation();
  const theme = useTheme();
  const isSmUp = useMediaQuery(theme.breakpoints.up("sm"));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetIdentifier, setResetIdentifier] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    username?: string;
    password?: string;
    confirm?: string;
    token?: string;
  }>({});
  const [lng, setLng] = useState(i18n.language.startsWith("ru") ? "ru" : "en");

  useEffect(() => {
    try {
      const tok = new URLSearchParams(window.location.search).get("reset_token");
      if (tok) {
        setResetToken(tok);
        setMode("reset-confirm");
      }
    } catch {
      /* noop */
    }
  }, []);

  const state = useQuery({
    queryKey: ["auth-state"],
    queryFn: () => get<AnyRec>("/api/v1/auth/state"),
    staleTime: 60_000,
    retry: false,
  });
  const needsSetup = !!state.data?.needs_setup;
  const allowRegistration = !!state.data?.allow_registration;
  const resetEnabled = !!state.data?.password_reset_enabled;
  const effectiveMode: AuthMode = needsSetup ? "login" : mode;
  const isRegisterLike = needsSetup || effectiveMode === "register";

  const submit = useMutation({
    mutationFn: async () => {
      if (effectiveMode === "reset-request") {
        await post("/api/v1/auth/password-reset/request", { identifier: resetIdentifier.trim() });
        return { kind: "reset-request" as const };
      }
      if (effectiveMode === "reset-confirm") {
        await post("/api/v1/auth/password-reset/confirm", {
          token: resetToken.trim(),
          new_password: password,
        });
        return { kind: "auth" as const };
      }
      if (needsSetup) {
        await post("/api/v1/auth/bootstrap", {
          username: username.trim(),
          password,
          email: email.trim() || null,
        });
        return { kind: "auth" as const };
      }
      if (effectiveMode === "register") {
        await post("/api/v1/auth/register", {
          username: username.trim(),
          password,
          email: email.trim() || null,
          display_name: displayName.trim(),
        });
        return { kind: "auth" as const };
      }
      await post("/api/v1/auth/login", {
        username: username.trim(),
        password,
      });
      return { kind: "auth" as const };
    },
    onSuccess: async (res) => {
      if (res.kind === "reset-request") {
        setResetSent(true);
        return;
      }
      await clearMediaCaches();
      qc.removeQueries({ type: "inactive" }); // списки прошлого входа могли быть чужими
      await qc.invalidateQueries();
      void navigate({ to: "/" });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t("login.error")),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const next: typeof fieldErrors = {};
    if (effectiveMode === "reset-request") {
      if (!resetIdentifier.trim()) next.username = t("login.resetIdentifierRequired");
    } else if (effectiveMode === "reset-confirm") {
      if (!resetToken.trim()) next.token = t("login.resetTokenRequired");
      if (password.length < 8) next.password = t("login.passwordMin");
      if (password !== confirmPassword) next.confirm = t("login.passwordMismatch");
    } else {
      if (!username.trim()) next.username = t("Введите логин и пароль");
      if (!password) next.password = t("Введите логин и пароль");
      else if (isRegisterLike && password.length < 8) next.password = t("login.passwordMin");
      if (isRegisterLike && password !== confirmPassword) next.confirm = t("login.passwordMismatch");
    }
    setFieldErrors(next);
    if (Object.keys(next).length) return;
    submit.mutate();
  };

  const isLight = theme.palette.mode === "light";
  const flatToggleSx = {
    bgcolor: theme.md3.surfaceContainer,
    borderRadius: 999,
    p: 0.35,
    border: 0,
    boxShadow: "none",
    "& .MuiToggleButtonGroup-grouped": {
      border: 0,
      borderRadius: "999px !important",
      m: 0,
      color: theme.md3.onSurfaceVariant,
      fontWeight: 500,
      "&.Mui-selected": {
        bgcolor: isLight ? "#FFFFFF" : theme.md3.surfaceContainerHigh,
        color: theme.md3.onSurface,
        boxShadow: "none",
        "&:hover": {
          bgcolor: isLight ? "#FFFFFF" : theme.md3.surfaceContainerHigh,
        },
      },
      "&:hover": {
        bgcolor: "transparent",
      },
    },
  };

  return (
    <Box
      component="main"
      sx={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: { xs: "flex-start", sm: "center" },
        px: 2.5,
        pt: { xs: "6dvh", sm: 4 },
        pb: { xs: "max(24px, env(safe-area-inset-bottom))", sm: 6 },
        position: "relative",
      }}
    >
      <Box sx={{ position: "absolute", top: 16, right: 16 }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={lng}
          onChange={(_e, next) => {
            if (!next) return;
            setLng(next);
            changeLanguage(next);
          }}
          aria-label={t("settings.language")}
          sx={flatToggleSx}
        >
          <ToggleButton value="ru" sx={{ minHeight: 32, px: 1.5, fontSize: "0.75rem" }}>
            RU
          </ToggleButton>
          <ToggleButton value="en" sx={{ minHeight: 32, px: 1.5, fontSize: "0.75rem" }}>
            EN
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>

      <Box
        sx={{
          width: "100%",
          maxWidth: 380,
          flex: { xs: 1, sm: "0 0 auto" },
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Stack spacing={1} alignItems="center" sx={{ mb: { xs: 3, sm: 3.5 }, textAlign: "center" }}>
          <Logo size={isSmUp ? 196 : 180} animated="idle" />
          <Typography
            variant="h1"
            sx={{
              fontSize: "clamp(1.18rem, 4.6vw, 1.45rem)",
              lineHeight: 1.2,
              whiteSpace: { sm: "nowrap" },
            }}
          >
            {t("brand.name")}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t("login.tagline")}
          </Typography>
        </Stack>

        {state.isPending ? (
          <Stack
            spacing={1.75}
            sx={{ flex: { xs: 1, sm: "0 0 auto" }, minHeight: 248 }}
          >
            <Skeleton variant="rounded" height={40} sx={{ borderRadius: 999 }} />
            <Skeleton variant="rounded" height={54} sx={{ borderRadius: "14px" }} />
            <Skeleton variant="rounded" height={54} sx={{ borderRadius: "14px" }} />
            <Skeleton
              variant="rounded"
              height={50}
              sx={{ borderRadius: 999, mt: { xs: "auto !important", sm: 0 } }}
            />
          </Stack>
        ) : (
        <Box
          component="form"
          onSubmit={handleSubmit}
          noValidate
          sx={{
            flex: { xs: 1, sm: "0 0 auto" },
            display: "flex",
            flexDirection: "column",
            "& .MuiOutlinedInput-root": {
              borderRadius: "14px",
              backgroundColor: isLight ? "#FFFFFF" : theme.md3.surfaceContainerLow,
              "& .MuiOutlinedInput-notchedOutline": {
                borderColor: isLight ? "rgba(62, 95, 70, 0.14)" : theme.md3.outlineVariant,
              },
              "&:hover .MuiOutlinedInput-notchedOutline": {
                borderColor: isLight ? "rgba(62, 95, 70, 0.3)" : theme.md3.outline,
              },
            },
          }}
        >
          <Stack spacing={effectiveMode === "register" ? 1.5 : 2}>
            {(needsSetup || effectiveMode === "reset-request" || effectiveMode === "reset-confirm") && (
              <Box sx={{ textAlign: "center" }}>
                <Typography variant="h3" sx={{ mb: needsSetup ? 0.5 : 0 }}>
                  {needsSetup
                    ? t("login.createOwner")
                    : effectiveMode === "reset-request"
                      ? t("login.resetTitle")
                      : t("login.resetConfirmTitle")}
                </Typography>
                {needsSetup && (
                  <Typography variant="body2" color="text.secondary">
                    {t("login.setupHint")}
                  </Typography>
                )}
              </Box>
            )}

            {!needsSetup && allowRegistration && (effectiveMode === "login" || effectiveMode === "register") && (
              <ToggleButtonGroup
                exclusive
                fullWidth
                size="small"
                value={effectiveMode}
                onChange={(_e, next) => {
                  if (!next) return;
                  setError("");
                  setFieldErrors({});
                  setResetSent(false);
                  setMode(next);
                }}
                sx={flatToggleSx}
              >
                <ToggleButton value="login" sx={{ minHeight: 38 }}>{t("login.tabLogin")}</ToggleButton>
                <ToggleButton value="register" sx={{ minHeight: 38 }}>{t("login.tabRegister")}</ToggleButton>
              </ToggleButtonGroup>
            )}

                {effectiveMode === "reset-request" ? (
                  <>
                    {!resetEnabled && <Alert severity="info">{t("login.resetSmtpUnavailable")}</Alert>}
                    {resetSent ? (
                      <Alert severity="success">{t("login.resetSent")}</Alert>
                    ) : (
                    <TextField
                      label={t("login.resetIdentifier")}
                      value={resetIdentifier}
                      onChange={(e) => {
                        setResetIdentifier(e.target.value);
                        setFieldErrors((p) => ({ ...p, username: undefined }));
                      }}
                      error={!!fieldErrors.username}
                      helperText={fieldErrors.username}
                      fullWidth
                    />
                    )}
                  </>
                ) : effectiveMode === "reset-confirm" ? (
                  <>
                    <TextField
                      label={t("login.resetToken")}
                      value={resetToken}
                      onChange={(e) => {
                        setResetToken(e.target.value);
                        setFieldErrors((p) => ({ ...p, token: undefined }));
                      }}
                      error={!!fieldErrors.token}
                      helperText={fieldErrors.token}
                      fullWidth
                    />
                    <TextField
                      label={t("settings.newPassword")}
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setFieldErrors((p) => ({ ...p, password: undefined }));
                      }}
                      error={!!fieldErrors.password}
                      helperText={fieldErrors.password || t("login.passwordMin")}
                      autoComplete="new-password"
                      fullWidth
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <IconButton
                                type="button"
                                edge="end"
                                onClick={() => setShowPassword((v) => !v)}
                                aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                              >
                                {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                              </IconButton>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />
                    <TextField
                      label={t("login.confirmPassword")}
                      type={showPassword ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        setFieldErrors((p) => ({ ...p, confirm: undefined }));
                      }}
                      error={!!fieldErrors.confirm}
                      helperText={fieldErrors.confirm}
                      autoComplete="new-password"
                      fullWidth
                    />
                  </>
                ) : (
                  <>
                    <TextField
                      label={t("login.username")}
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setFieldErrors((p) => ({ ...p, username: undefined }));
                      }}
                      error={!!fieldErrors.username}
                      helperText={fieldErrors.username}
                      autoComplete="username"
                      fullWidth
                    />

                    {effectiveMode === "register" && (
                      <TextField
                        label={t("login.displayNameOptional")}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        fullWidth
                      />
                    )}

                    {isRegisterLike && (
                      <TextField
                        label={t("login.emailOptional")}
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        autoComplete="email"
                        fullWidth
                      />
                    )}

                    <TextField
                      label={t("login.password")}
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setFieldErrors((p) => ({ ...p, password: undefined }));
                      }}
                      error={!!fieldErrors.password}
                      helperText={fieldErrors.password || (isRegisterLike ? t("login.passwordMin") : undefined)}
                      autoComplete={isRegisterLike ? "new-password" : "current-password"}
                      fullWidth
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <IconButton
                                type="button"
                                edge="end"
                                onClick={() => setShowPassword((v) => !v)}
                                aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                              >
                                {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                              </IconButton>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />

                    {isRegisterLike && (
                      <TextField
                        label={t("login.confirmPassword")}
                        type={showPassword ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          setFieldErrors((p) => ({ ...p, confirm: undefined }));
                        }}
                        error={!!fieldErrors.confirm}
                        helperText={fieldErrors.confirm}
                        autoComplete="new-password"
                        fullWidth
                      />
                    )}
                  </>
                )}

                {error && <Alert severity="error">{error}</Alert>}
              </Stack>

              <Stack spacing={1.25} sx={{ mt: { xs: "auto", sm: 2 }, pt: { xs: 3, sm: 0 } }}>
                {!needsSetup && effectiveMode === "login" && (
                  <Stack direction="row" justifyContent="flex-end">
                    <Button
                      type="button"
                      variant="text"
                      size="small"
                      onClick={() => {
                        setError("");
                        setResetSent(false);
                        setMode("reset-request");
                      }}
                    >
                      {t("login.forgotPassword")}
                    </Button>
                  </Stack>
                )}

                {effectiveMode === "reset-request" && (
                  <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                    <Button
                      type="button"
                      variant="outlined"
                      onClick={() => {
                        setError("");
                        setResetSent(false);
                        setMode("reset-confirm");
                      }}
                    >
                      {t("login.haveResetCode")}
                    </Button>
                    <Button
                      type="button"
                      variant="text"
                      onClick={() => {
                        setError("");
                        setResetSent(false);
                        setMode("login");
                      }}
                    >
                      {t("login.backToLogin")}
                    </Button>
                  </Stack>
                )}

                {effectiveMode === "reset-confirm" && (
                  <Stack direction="row" justifyContent="flex-end">
                    <Button
                      type="button"
                      variant="text"
                      onClick={() => {
                        setError("");
                        setMode("login");
                      }}
                    >
                      {t("login.backToLogin")}
                    </Button>
                  </Stack>
                )}

                {!(effectiveMode === "reset-request" && resetSent) && (
                  <Button
                    type="submit"
                    variant="contained"
                    size="large"
                    fullWidth
                    disableElevation
                    disabled={submit.isPending || (effectiveMode === "reset-request" && !resetEnabled)}
                    sx={{ minHeight: { xs: 50, sm: 48 }, fontSize: "0.95rem", fontWeight: 600 }}
                  >
                    {submit.isPending
                      ? t("login.checking")
                      : needsSetup
                        ? t("login.createAndSignIn")
                        : effectiveMode === "register"
                          ? t("login.registerSubmit")
                          : effectiveMode === "reset-request"
                            ? t("login.resetSend")
                            : effectiveMode === "reset-confirm"
                              ? t("login.resetConfirmSubmit")
                              : t("login.signIn")}
                  </Button>
                )}
              </Stack>
            </Box>
        )}
      </Box>
    </Box>
  );
}
