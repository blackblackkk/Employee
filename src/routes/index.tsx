import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { GROK_PROVIDERS, authEnabled, signIn } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getHome, redeemInvite } from "@/lib/worktime/api";
import type { HomeReady, HomeState } from "@/lib/worktime/types";
import { AdminApp } from "@/components/worktime/admin";
import { EmployeeApp } from "@/components/worktime/employee";
import { SystemApp } from "@/components/worktime/system";
import { ActionButton, Banner, BootSkeleton, Field, errText } from "@/components/worktime/ui";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return <BootSkeleton />;
  if (authEnabled && !user) return <SignedOut />;
  return <Workspace />;
}

function SignedOut() {
  return (
    <main className="safe-top mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6">
      <p className="text-xs font-semibold tracking-widest text-muted">WORKTIME</p>
      <h1 className="mt-4 text-3xl font-semibold">Учёт смен</h1>
      <p className="mt-2 text-muted">Войдите, чтобы начать или закрыть свою смену.</p>
      <div className="mt-8 space-y-3">
        {GROK_PROVIDERS.map((provider) => (
          <button
            key={provider.providerId}
            type="button"
            className="press h-14 w-full rounded-2xl bg-fg text-base font-semibold text-surface"
            onClick={() => signIn(provider.providerId, { callbackURL: "/" })}
          >
            Войти через {provider.label}
          </button>
        ))}
      </div>
    </main>
  );
}

function Workspace() {
  const [state, setState] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"clock" | "admin" | "system">("clock");
  const [code, setCode] = useState("");

  const load = useCallback(async () => {
    try {
      setState(await getHome());
      setError(null);
    } catch (reason) {
      setError(errText(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error && !state) {
    return (
      <main className="safe-top mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-6">
        <Banner>{error}</Banner>
        <ActionButton tone="dark" onClick={() => void load()}>Повторить</ActionButton>
      </main>
    );
  }
  if (!state) return <BootSkeleton />;
  if (state.kind === "disabled") {
    return (
      <main className="safe-top mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
        <h1 className="text-3xl font-semibold">{state.name}</h1>
        <p className="mt-3 text-muted">Учётная запись отключена. Обратитесь к администратору.</p>
      </main>
    );
  }
  if (state.kind === "needs_invite") {
    return (
      <main className="safe-top mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
        <p className="text-xs font-semibold tracking-widest text-muted">WORKTIME</p>
        <h1 className="mt-4 text-3xl font-semibold">Нужно приглашение</h1>
        <p className="mt-2 text-muted">Посторонние не регистрируются сами. Введите код от администратора.</p>
        <Field className="mt-6" value={code} placeholder="Код" onChange={(e) => setCode(e.target.value.toUpperCase())} />
        {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
        <ActionButton
          tone="go"
          className="mt-4"
          onClick={() => {
            void redeemInvite({ data: { code } })
              .then((next) => {
                setState(next);
                setError(null);
              })
              .catch((reason: unknown) => setError(errText(reason)));
          }}
        >
          Войти в команду
        </ActionButton>
      </main>
    );
  }

  const ready = state as HomeReady;
  const setReady = (next: HomeReady) => setState(next);
  if (view === "admin" && ready.canAdmin) {
    return <AdminApp onClock={() => setView("clock")} onSystem={ready.canDevelop ? () => setView("system") : undefined} />;
  }
  if (view === "system" && ready.canDevelop) return <SystemApp onBack={() => setView(ready.canAdmin ? "admin" : "clock")} />;
  return (
    <EmployeeApp
      home={ready}
      onHome={setReady}
      onAdmin={ready.canAdmin ? () => setView("admin") : undefined}
      onSystem={ready.canDevelop ? () => setView("system") : undefined}
    />
  );
}
