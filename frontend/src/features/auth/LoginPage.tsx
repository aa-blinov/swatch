import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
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
import { useTranslation } from "react-i18next";

import { Logo } from "../../components/Logo";
import { get, post, type AnyRec } from "../../lib/api";
import i18n, { changeLanguage } from "../../lib/i18n";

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

  return (
    <Box
      component="main"
      sx={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-start",
        px: 2,
        pt: { xs: "3dvh", sm: "8dvh" },
        pb: 3,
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
        >
          <ToggleButton value="ru" sx={{ minHeight: 32, px: 1.5, fontSize: "0.75rem" }}>
            RU
          </ToggleButton>
          <ToggleButton value="en" sx={{ minHeight: 32, px: 1.5, fontSize: "0.75rem" }}>
            EN
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>

      <Box sx={{ width: "100%", maxWidth: 420 }}>
        <Stack spacing={1} alignItems="center" sx={{ mb: { xs: 2, sm: 3 }, textAlign: "center" }}>
          <Logo size={isSmUp ? 132 : 104} animated="idle" />
          <Typography variant="h1" sx={{ fontSize: { xs: "1.375rem", sm: "1.75rem" }, lineHeight: 1.18 }}>
            {t("brand.name")}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t("login.tagline")}
          </Typography>
        </Stack>

        <Card>
          <CardContent sx={{ p: { xs: 2.25, sm: 3.5 } }}>
            {state.isPending ? (
              <Stack spacing={1.75} sx={{ minHeight: 284 }}>
                <Skeleton width="55%" height={30} />
                <Skeleton variant="rounded" height={36} />
                <Skeleton variant="rounded" height={52} />
                <Skeleton variant="rounded" height={52} />
                <Skeleton variant="rounded" height={44} />
              </Stack>
            ) : (
            <Box component="form" onSubmit={handleSubmit} noValidate>
              <Stack spacing={effectiveMode === "register" ? 1.5 : 2}>
                <Box>
                  <Typography variant="h2" sx={{ mb: 0.5 }}>
                    {needsSetup
                      ? t("login.createOwner")
                      : effectiveMode === "register"
                        ? t("login.registerTitle")
                        : effectiveMode === "reset-request"
                          ? t("login.resetTitle")
                          : effectiveMode === "reset-confirm"
                            ? t("login.resetConfirmTitle")
                            : t("login.welcomeBack")}
                  </Typography>
                  {needsSetup && (
                    <Typography variant="body2" color="text.secondary">
                      {t("login.setupHint")}
                    </Typography>
                  )}
                </Box>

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
                  >
                    <ToggleButton value="login">{t("login.tabLogin")}</ToggleButton>
                    <ToggleButton value="register">{t("login.tabRegister")}</ToggleButton>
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

                    {!needsSetup && effectiveMode === "login" && (
                      <Stack direction="row" justifyContent="flex-end" sx={{ mt: -1 }}>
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
                  </>
                )}

                {error && <Alert severity="error">{error}</Alert>}

                {!(effectiveMode === "reset-request" && resetSent) && (
                  <Button
                    type="submit"
                    variant="contained"
                    size="large"
                    fullWidth
                    disabled={submit.isPending || (effectiveMode === "reset-request" && !resetEnabled)}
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
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
