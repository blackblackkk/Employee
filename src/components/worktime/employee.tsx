import { useEffect, useRef, useState } from "react";
import { finishShift, startShift, syncClock } from "@/lib/worktime/api";
import { formatClock, formatDay, formatHMS, formatSpoken } from "@/lib/worktime/format";
import { haptic, telegramReady } from "@/lib/worktime/haptic";
import type { HomeReady, Shift } from "@/lib/worktime/types";
import { ActionButton, Banner, errText } from "./ui";

function useNow(serverNow: string) {
  const base = Date.parse(serverNow);
  const [skew, setSkew] = useState(() => Date.now() - base);
  const [, setTick] = useState(0);
  useEffect(() => {
    setSkew(Date.now() - base);
  }, [base]);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  return Date.now() - skew;
}

export function EmployeeApp({
  home,
  onHome,
  onAdmin,
  onSystem,
}: {
  home: HomeReady;
  onHome: (next: HomeReady) => void;
  onAdmin?: () => void;
  onSystem?: () => void;
}) {
  const [phase, setPhase] = useState<"main" | "close" | "done">("main");
  const [done, setDone] = useState<Shift | null>(null);
  const [report, setReport] = useState(false);
  const [cried, setCried] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const now = useNow(home.serverNow);
  const shift = home.shift;
  const elapsed = shift ? Math.max(0, Math.floor((now - Date.parse(shift.startedAt)) / 1000)) : 0;

  useEffect(() => {
    telegramReady();
  }, []);

  const homeRef = useRef(home);
  const onHomeRef = useRef(onHome);
  homeRef.current = home;
  onHomeRef.current = onHome;

  useEffect(() => {
    if (!shift) return;
    let stop = false;
    const pull = () => {
      void syncClock()
        .then((res) => {
          if (!stop) onHomeRef.current({ ...homeRef.current, shift: res.shift, serverNow: res.serverNow });
        })
        .catch(() => undefined);
    };
    const id = window.setInterval(pull, 30000);
    const onVis = () => {
      if (document.visibilityState === "visible") pull();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [shift?.id]);

  async function begin() {
    if (pending) return;
    setPending(true);
    setError(null);
    haptic("light");
    try {
      const res = await startShift();
      onHome({ ...home, shift: res.shift, serverNow: res.serverNow });
      haptic("success");
    } catch (reason) {
      setError(errText(reason));
      haptic("error");
    } finally {
      setPending(false);
    }
  }

  async function closeShift() {
    if (!shift) return;
    if (!report) {
      setHint("Сначала отметьте, что написали отчёт.");
      haptic("warning");
      return;
    }
    if (pending) return;
    setPending(true);
    setError(null);
    haptic("light");
    try {
      const res = await finishShift({ data: { shiftId: shift.id, reportWritten: true, cried } });
      setDone(res.shift);
      setPhase("done");
      onHome({ ...home, shift: null, serverNow: res.serverNow });
      haptic("success");
    } catch (reason) {
      setError(errText(reason));
      haptic("error");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-6 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <p className="text-xs font-semibold tracking-widest text-muted">WORKTIME</p>
      {phase === "done" && done ? (
        <section className="rise flex flex-1 flex-col">
          <div className="mt-6 flex flex-1 flex-col items-center text-center">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-accent text-2xl font-semibold text-accent-ink">
              ✓
            </span>
            <h1 className="mt-6 text-3xl font-semibold">Смена завершена</h1>
            <p className="timer mt-6 text-5xl text-fg">{formatHMS(done.durationSeconds ?? 0)}</p>
            <p className="mt-2 text-sm text-muted">Общее время работы</p>
            <dl className="mt-8 w-full space-y-3 text-left text-base">
              <Row label="Начало" value={formatClock(done.startedAt, home.timezone)} />
              <Row label="Завершение" value={done.finishedAt ? formatClock(done.finishedAt, home.timezone) : "—"} />
              <Row label="Отчёт" value="Выполнен" />
              <Row label="Поплакал" value={done.cried ? "Да" : "Нет"} />
            </dl>
          </div>
          <ActionButton
            tone="dark"
            className="mt-8"
            onClick={() => {
              setPhase("main");
              setDone(null);
              setReport(false);
              setCried(false);
              setHint(null);
            }}
          >
            ГОТОВО
          </ActionButton>
        </section>
      ) : phase === "close" && shift ? (
        <section className="rise flex flex-1 flex-col">
          <h1 className="mt-8 text-3xl font-semibold">Завершение смены</h1>
          <p className="mt-2 text-base text-muted">Перед завершением отметьте выполненные пункты.</p>
          <div className="mt-8 space-y-3">
            <CheckRow label="Написал отчёт" checked={report} onClick={() => { setReport((v) => !v); setHint(null); haptic("light"); }} />
            <CheckRow label="Поплакал" checked={cried} onClick={() => { setCried((v) => !v); haptic("light"); }} />
          </div>
          {hint ? <p className="mt-4 text-sm text-danger">{hint}</p> : null}
          {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
          <div className="mt-auto space-y-3 pt-8">
            <ActionButton tone={report ? "stop" : "ghost"} className={report ? "" : "opacity-50"} onClick={() => void closeShift()}>
              {pending ? "Закрываем…" : "ЗАКРЫТЬ СМЕНУ"}
            </ActionButton>
            <button type="button" className="press h-12 w-full text-sm text-muted" onClick={() => setPhase("main")}>
              Вернуться к таймеру
            </button>
          </div>
        </section>
      ) : shift ? (
        <section className="rise flex flex-1 flex-col">
          <h1 className="mt-6 text-3xl font-semibold">{home.user.fullName}</h1>
          <p className="mt-3 flex items-center gap-2 text-sm font-medium text-accent">
            <span className="h-2.5 w-2.5 rounded-full bg-accent" />
            Смена активна
          </p>
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="timer text-6xl">{formatHMS(elapsed)}</p>
            <p className="mt-3 text-base text-muted">Время на смене</p>
            <p className="mt-6 text-base">Начало: {formatClock(shift.startedAt, home.timezone)}</p>
            <p className="text-base text-muted">Дата: {formatDay(shift.startedAt, home.timezone)}</p>
          </div>
          {error ? <Banner>{error}</Banner> : null}
          <ActionButton tone="stop" className="mt-6" onClick={() => { setPhase("close"); setHint(null); haptic("light"); }}>
            ЗАВЕРШИТЬ СМЕНУ
          </ActionButton>
          <p className="mt-4 text-center text-sm text-muted">Вы работаете уже {formatSpoken(elapsed)}.</p>
        </section>
      ) : (
        <section className="rise flex flex-1 flex-col">
          <h1 className="mt-3 text-2xl font-semibold leading-tight">
            Добро пожаловать,
            <br />
            {home.user.fullName}
          </h1>
          <p className="mt-2 text-base text-muted">{formatDay(home.serverNow, home.timezone)}</p>
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="text-xl">Ваша смена ещё не началась</p>
            {error ? <div className="mt-4 w-full"><Banner>{error}</Banner></div> : null}
            <ActionButton tone="go" className="mt-6 w-full" disabled={pending} onClick={() => void begin()}>
              {pending ? "Начинаем…" : "НАЧАТЬ СМЕНУ"}
            </ActionButton>
            <p className="mt-4 text-center text-sm text-muted">После нажатия начнётся учёт рабочего времени.</p>
          </div>
          <p className="mt-3 flex items-center justify-center gap-2 text-sm text-muted">
            <span className="h-2.5 w-2.5 rounded-full bg-line" />
            Сейчас не работаете
          </p>
        </section>
      )}
      {phase === "main" && (onAdmin || onSystem) ? (
        <div className="mt-4 grid gap-2 border-t border-line pt-3">
          {onAdmin ? (
            <button type="button" className="press flex min-h-14 w-full items-center gap-3 rounded-2xl bg-fg px-4 text-left text-sm font-semibold text-surface" onClick={onAdmin}>
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
              <span className="flex-1">Панель управления</span><span aria-hidden="true">›</span>
            </button>
          ) : null}
          {onSystem ? (
            <button type="button" className="press flex min-h-14 w-full items-center gap-3 rounded-2xl border border-line bg-surface px-4 text-left text-sm font-semibold text-fg" onClick={onSystem}>
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3"/></svg>
              <span className="flex-1">Система</span><span aria-hidden="true">›</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-line py-3">
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function CheckRow({ label, checked, onClick }: { label: string; checked: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press flex h-16 w-full items-center gap-4 rounded-2xl border border-line bg-surface px-4 text-left text-lg"
      aria-pressed={checked}
    >
      <span className={`grid h-7 w-7 place-items-center rounded-lg border ${checked ? "border-accent bg-accent text-accent-ink" : "border-line"}`}>
        {checked ? "✓" : ""}
      </span>
      {label}
    </button>
  );
}
