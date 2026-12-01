import { createFileRoute } from "@tanstack/react-router";
import { GROK_PROVIDERS, authEnabled, signIn } from "@/lib/auth/client";

export const Route = createFileRoute("/login")({ component: Login });

function Login() {
  return (
    <main className="safe-top mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6">
      <p className="text-xs font-semibold tracking-widest text-muted">WORKTIME</p>
      <h1 className="mt-4 text-3xl font-semibold">Вход</h1>
      <p className="mt-2 text-muted">Так команда отличает сотрудников. Посторонние сами попасть не могут.</p>
      <div className="mt-8 space-y-3">
        {authEnabled ? (
          GROK_PROVIDERS.map((provider) => (
            <button
              key={provider.providerId}
              type="button"
              className="press h-14 w-full rounded-2xl bg-fg text-base font-semibold text-surface"
              onClick={() => signIn(provider.providerId, { callbackURL: "/" })}
            >
              Войти через {provider.label}
            </button>
          ))
        ) : (
          <p className="text-sm text-muted">В этом просмотре вход уже открыт.</p>
        )}
      </div>
    </main>
  );
}
