import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { telegramInitData, telegramReady } from "@/lib/worktime/haptic";
import { browserLoginState, finishBrowserLogin } from "@/lib/worktime/login";
import { getHome, requestAccess } from "@/lib/worktime/api";
import type { HomeReady, HomeState } from "@/lib/worktime/types";
import { AdminApp } from "@/components/worktime/admin";
import { EmployeeApp } from "@/components/worktime/employee";
import { SystemApp } from "@/components/worktime/system";
import { ActionButton, Banner, BootSkeleton, errText } from "@/components/worktime/ui";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const [ready, setReady] = useState(false);
  const [bot, setBot] = useState<string | null>(null);
  const [error, setError] = useState("");
  const widget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (telegramInitData()) {
      telegramReady();
      setReady(true);
      return;
    }
    void browserLoginState().then(({ signedIn, bot }) => {
      setReady(signedIn);
      setBot(bot);
    }).catch((e: unknown) => setError(errText(e)));
  }, []);

  useEffect(() => {
    if (!widget.current || !bot || ready) return;
    const host = widget.current;
    const client = window as Window & { worktimeTelegramLogin?: (user: Record<string, string>) => void };
    client.worktimeTelegramLogin = (user) => {
      void finishBrowserLogin({ data: new URLSearchParams(user).toString() })
        .then(() => setReady(true)).catch((e: unknown) => setError(errText(e)));
    };
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.dataset.telegramLogin = bot;
    script.dataset.size = "large";
    script.dataset.lang = "ru";
    script.dataset.onauth = "worktimeTelegramLogin(user)";
    script.onerror = () => setError("Не удалось загрузить кнопку Telegram. Обновите страницу.");
    host.appendChild(script);
    return () => { delete client.worktimeTelegramLogin; host.replaceChildren(); };
  }, [bot, ready]);

  if (ready) return <Workspace />;
  if (bot === null && !error) return <BootSkeleton />;
  return (
    <main className="safe-top mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-6">
      <h1 className="text-3xl font-semibold">Вход в WorkTime</h1>
      <p className="text-muted">{bot ? "Войдите с аккаунтом Telegram, который используете для работы." : "Откройте WorkTime из Telegram-бота вашей команды."}</p>
      <div ref={widget} />
      {error && <Banner>{error}</Banner>}
    </main>
  );
}

function Workspace() {
  const [state, setState] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"clock" | "admin" | "system">("clock");
  const [requestStatus, setRequestStatus] = useState("");
  const [mode, setMode] = useState<"developer" | "admin" | "employee">("developer");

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

  const needsAccess = state?.kind === "needs_invite";
  useEffect(() => {
    if (!needsAccess) return;
    let cancelled = false;
    async function check() {
      try {
        const status = await requestAccess();
        if (!cancelled) { setRequestStatus(status); if (status === "approved") await load(); }
      } catch (reason) { if (!cancelled) setError(errText(reason)); }
    }
    void check();
    const timer = window.setInterval(() => void check(), 10000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [needsAccess, load]);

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
        <h1 className="mt-4 text-3xl font-semibold">Доступ к WORKTIME</h1>
        <p className="mt-2 text-muted">{requestStatus === "pending" ? "Заявка отправлена. Ожидайте подтверждения администратора." : requestStatus === "rejected" ? "Заявка отклонена. Обратитесь к администратору." : "Отправляем заявку администратору…"}</p>
        {error && <Banner>{error}</Banner>}
        <ActionButton tone="go" className="mt-4" onClick={() => void requestAccess().then((status) => { setRequestStatus(status); return load(); }).catch((reason: unknown) => setError(errText(reason)))}>
          {requestStatus ? "Проверить статус" : "Запросить доступ"}
        </ActionButton>
      </main>
    );
  }

  const ready = state as HomeReady;
  const setReady = (next: HomeReady) => setState(next);
  const canSwitch = ready.canDevelop;
  const effectiveMode = canSwitch ? mode : "developer";
  const canAdmin = ready.canAdmin && effectiveMode !== "employee";
  const canDevelop = ready.canDevelop && effectiveMode === "developer";
  const content = view === "admin" && canAdmin ? (
    <AdminApp onClock={() => setView("clock")} onSystem={canDevelop ? () => setView("system") : undefined} />
  ) : view === "system" && canDevelop ? (
    <SystemApp onBack={() => setView(canAdmin ? "admin" : "clock")} />
  ) : (
    <EmployeeApp
      home={ready}
      onHome={setReady}
      onAdmin={canAdmin ? () => setView("admin") : undefined}
      onSystem={canDevelop ? () => setView("system") : undefined}
    />
  );
  return (
    <div className="flex min-h-0 flex-col" style={{ minHeight: "var(--tg-viewport-stable-height, 100dvh)" }}>
      {canSwitch && (
        <div className="safe-top mx-auto w-full max-w-md shrink-0 px-4 pb-2">
          <p className="mb-2 text-xs font-semibold text-muted">Режим разработчика · интерфейс</p>
          <div className="grid grid-cols-3 gap-1">
            {(["developer", "admin", "employee"] as const).map((item) => (
              <button
                key={item}
                type="button"
                disabled={item === "admin" && !ready.canAdmin}
                aria-pressed={mode === item}
                className={`rounded-xl border px-1 py-2 text-xs ${mode === item ? "border-accent bg-accent text-accent-ink" : "border-line text-muted"} disabled:opacity-40`}
                onClick={() => {
                  setMode(item);
                  setView(item === "admin" ? "admin" : item === "developer" ? "system" : "clock");
                }}
              >
                {item === "developer" ? "Разработчик" : item === "admin" ? "Администратор" : "Сотрудник"}
              </button>
            ))}
          </div>
          {!ready.canAdmin && <p className="mt-2 text-xs text-muted">Для режима администратора требуется отдельный доступ.</p>}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col [&>main]:min-h-0 [&>main]:flex-1">{content}</div>
    </div>
  );
}
