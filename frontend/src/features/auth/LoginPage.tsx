import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

import { Field, Logo, PrimaryButton, inputCls } from "../../components/ui";
import { get, post, type AnyRec } from "../../lib/api";

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");

  const state = useQuery({
    queryKey: ["auth-state"],
    queryFn: () => get<AnyRec>("/api/v1/auth/state"),
    retry: false,
  });
  const needsSetup = state.data?.needs_setup;

  const submit = useMutation({
    mutationFn: () => post(needsSetup ? "/api/v1/auth/bootstrap" : "/api/v1/auth/login", { username, password }),
    onSuccess: async () => {
      await qc.invalidateQueries();
      navigate({ to: "/" });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t("login.error")),
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] px-4 text-[var(--color-ink)]">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo size={72} className="mx-auto mb-3" />
          <h1 className="font-display text-4xl sm:text-5xl">{t("brand.name")}</h1>
          <p className="mt-1 text-[var(--color-muted)]">{t("login.tagline")}</p>
        </div>
        <form className="space-y-4 rounded-md bg-[var(--color-surface)] p-6" noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (!username.trim() || !password) {
              setFieldError(t("Введите логин и пароль"));
              return;
            }
            setFieldError("");
            submit.mutate();
          }}>
          <h2 className="font-display text-2xl">{needsSetup ? t("login.createOwner") : t("login.welcomeBack")}</h2>
          {needsSetup && (
            <p className="text-sm text-[var(--color-muted)]">
              {t("login.setupHint")}
            </p>
          )}
          <Field label={t("login.username")}>
            <input className={inputCls} value={username}
              onChange={(e) => { setUsername(e.target.value); setFieldError(""); }} autoComplete="username" />
          </Field>
          <div className="relative pt-2">
            <span className="pointer-events-none absolute left-3 top-0 z-[1] px-1 text-xs font-medium leading-4 text-[var(--color-muted)] [background:linear-gradient(to_bottom,transparent_50%,var(--color-surface-container)_50%)]">{t("login.password")}</span>
            <div className="relative">
              <input className={`${inputCls} pr-14`} type={showPassword ? "text" : "password"} value={password}
                aria-label={t("login.password")}
                onChange={(e) => { setPassword(e.target.value); setFieldError(""); }}
                autoComplete={needsSetup ? "new-password" : "current-password"} />
              <button type="button" onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                title={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                className="absolute right-1 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full text-[var(--color-muted)]">
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>
          {fieldError && <p className="text-sm text-[var(--color-error)]" role="alert">{fieldError}</p>}
          {error && <p className="rounded-sm bg-[var(--color-error-container)] px-4 py-3 text-sm text-[var(--color-on-error-container)]" role="alert">{error}</p>}
          <PrimaryButton type="submit" disabled={submit.isPending} className="w-full">
            {submit.isPending ? t("login.checking") : needsSetup ? t("login.createAndSignIn") : t("login.signIn")}
          </PrimaryButton>
        </form>
      </div>
    </main>
  );
}
