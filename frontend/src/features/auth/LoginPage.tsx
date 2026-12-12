import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Scissors } from "lucide-react";
import { useState } from "react";

import { Field, PrimaryButton, inputCls } from "../../components/ui";
import { get, post, type AnyRec } from "../../lib/api";

export function LoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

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
    onError: (e) => setError(e instanceof Error ? e.message : "Ошибка входа"),
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] px-4 text-[var(--color-ink)]">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <span className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-3xl bg-[var(--color-sage)]">
            <Scissors size={30} />
          </span>
          <h1 className="font-display text-5xl">Swatch</h1>
          <p className="mt-1 text-[var(--color-muted)]">Ваша швейная мастерская</p>
        </div>
        <form className="space-y-4 rounded-3xl bg-[var(--color-surface)] p-6"
          onSubmit={(e) => { e.preventDefault(); setError(""); submit.mutate(); }}>
          <h2 className="font-display text-2xl">{needsSetup ? "Создайте владельца" : "С возвращением"}</h2>
          {needsSetup && (
            <p className="text-sm text-[var(--color-muted)]">
              В приложении пока нет пользователя. Создайте единственный аккаунт владельца —
              публичной регистрации нет.
            </p>
          )}
          <Field label="Логин">
            <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" />
          </Field>
          <Field label="Пароль">
            <input className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete={needsSetup ? "new-password" : "current-password"} minLength={needsSetup ? 8 : undefined} />
          </Field>
          {error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200" role="alert">{error}</p>}
          <PrimaryButton type="submit" disabled={submit.isPending} className="w-full">
            {submit.isPending ? "Проверяем…" : needsSetup ? "Создать и войти" : "Войти"}
          </PrimaryButton>
        </form>
      </div>
    </main>
  );
}
