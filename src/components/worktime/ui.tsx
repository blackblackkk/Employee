import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function errText(error: unknown): string {
  const raw = error instanceof Error ? error.message : "Не удалось выполнить действие";
  if (/failed to fetch|networkerror|load failed|network/i.test(raw)) {
    return "Нет соединения. Проверьте интернет и повторите.";
  }
  return raw.replace(/^Server function error:\s*/i, "");
}

export function BootSkeleton() {
  return (
    <main className="safe-top mx-auto flex min-h-dvh w-full max-w-md flex-col px-6 pb-8">
      <p className="text-xs font-semibold tracking-widest text-muted">WORKTIME</p>
      <div className="pulse mt-8 h-10 w-56 rounded-2xl bg-soft" />
      <p className="mt-4 text-base text-muted">Загрузка смены…</p>
      <div className="flex flex-1 items-center">
        <div className="pulse h-14 w-full rounded-2xl bg-soft" />
      </div>
    </main>
  );
}

export function Banner({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-danger" role="alert">
      {children}
    </p>
  );
}

export function ActionButton({
  tone,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone: "go" | "stop" | "dark" | "ghost" }) {
  const toneClass =
    tone === "go"
      ? "bg-accent text-accent-ink"
      : tone === "stop"
        ? "bg-danger text-danger-ink"
        : tone === "dark"
          ? "bg-fg text-surface"
          : "border border-line bg-surface text-fg";
  return (
    <button
      type="button"
      {...props}
      className={`press h-14 w-full rounded-2xl text-base font-semibold tracking-wide disabled:opacity-60 ${toneClass} ${className}`}
    >
      {children}
    </button>
  );
}

export function Field({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`h-12 w-full rounded-2xl border border-line bg-surface px-4 text-base text-fg outline-none focus:border-fg ${className}`}
    />
  );
}
