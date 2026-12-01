import { useEffect, useState } from "react";
import { connectBot, getSystem, saveSystem, scanOpenShifts } from "@/lib/worktime/api";
import { formatDayTime } from "@/lib/worktime/format";
import type { SystemState } from "@/lib/worktime/types";
import { ActionButton, Banner, Field, errText } from "./ui";

const ZONES = [
  "Europe/Kaliningrad",
  "Europe/Moscow",
  "Europe/Samara",
  "Asia/Yekaterinburg",
  "Asia/Omsk",
  "Asia/Novosibirsk",
  "Asia/Irkutsk",
  "Asia/Yakutsk",
  "Asia/Vladivostok",
  "Asia/Kamchatka",
  "Europe/Kyiv",
  "Asia/Almaty",
  "UTC",
];

export function SystemApp({ onBack }: { onBack: () => void }) {
  const [state, setState] = useState<SystemState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    void getSystem()
      .then(setState)
      .catch((reason: unknown) => setError(errText(reason)));
  }, []);

  if (!state) {
    return (
      <main className="safe-top mx-auto min-h-dvh max-w-md px-6">
        {error ? <Banner>{error}</Banner> : <p className="text-muted">Загрузка…</p>}
      </main>
    );
  }

  const notes = state.notifications;

  async function save() {
    setError(null);
    setNote(null);
    try {
      setState(await saveSystem({ data: { timezone: state!.timezone, webappUrl: state!.webappUrl, ...notes } }));
      setNote("Сохранено");
    } catch (reason) {
      setError(errText(reason));
    }
  }

  function toggle(key: keyof SystemState["notifications"]) {
    setState({ ...state!, notifications: { ...notes, [key]: !notes[key] } });
  }

  return (
    <main className="safe-top mx-auto flex min-h-dvh w-full max-w-md flex-col px-6 pb-10">
      <button type="button" className="press text-left text-sm text-muted" onClick={onBack}>Назад</button>
      <h1 className="mt-4 text-3xl font-semibold">Система</h1>
      <p className="mt-2 text-sm text-muted">Токен бота хранится только в секрете сервера и сюда не попадает.</p>
      <dl className="mt-6 space-y-2 text-sm">
        <Status ok={state.telegramToken} label="TELEGRAM_BOT_TOKEN" />
        <Status ok={state.webhookSecret} label="TELEGRAM_WEBHOOK_SECRET" />
        <Status ok={state.cronSecret} label="CRON_SECRET" />
      </dl>
      <label className="mt-6 block text-sm text-muted">
        Временная зона
        <select className="mt-1 h-12 w-full rounded-2xl border border-line bg-surface px-4 text-base text-fg" value={state.timezone} onChange={(e) => setState({ ...state, timezone: e.target.value })}>
          {ZONES.map((zone) => <option key={zone}>{zone}</option>)}
        </select>
      </label>
      <label className="mt-4 block text-sm text-muted">
        Адрес Mini App
        <Field className="mt-1" placeholder="https://example.com" value={state.webappUrl} onChange={(e) => setState({ ...state, webappUrl: e.target.value })} />
      </label>
      <div className="mt-6 space-y-3">
        <Toggle label="Сотруднику: старт смены" checked={notes.employeeStart} onClick={() => toggle("employeeStart")} />
        <Toggle label="Сотруднику: конец смены" checked={notes.employeeEnd} onClick={() => toggle("employeeEnd")} />
        <Toggle label="Админам: старт смены" checked={notes.adminStart} onClick={() => toggle("adminStart")} />
        <Toggle label="Админам: конец смены" checked={notes.adminEnd} onClick={() => toggle("adminEnd")} />
        <Toggle label="Админам: незакрытые смены" checked={notes.adminOpen} onClick={() => toggle("adminOpen")} />
      </div>
      {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
      {note ? <p className="mt-4 text-sm text-accent">{note}</p> : null}
      <div className="mt-6 space-y-3">
        <ActionButton tone="dark" onClick={() => void save()}>Сохранить</ActionButton>
        <ActionButton tone="ghost" onClick={() => void connectBot().then(() => setNote("Webhook подключён")).catch((reason: unknown) => setError(errText(reason)))}>
          Подключить бота
        </ActionButton>
        <ActionButton tone="ghost" onClick={() => void scanOpenShifts().then((res) => setNote(`Незакрытых: ${res.found}, новых уведомлений: ${res.notified}`)).catch((reason: unknown) => setError(errText(reason)))}>
          Проверить незакрытые смены
        </ActionButton>
      </div>
      <h2 className="mt-8 text-lg font-semibold">Журнал</h2>
      <ul className="mt-3 space-y-2">
        {state.logs.length === 0 ? <li className="text-sm text-muted">Записей пока нет.</li> : null}
        {state.logs.map((log) => (
          <li key={log.id} className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
            <span className="text-muted">{formatDayTime(log.createdAt, state.timezone)} · {log.level}</span>
            <p>{log.message}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3">
      <dt>{label}</dt>
      <dd className={ok ? "text-accent" : "text-muted"}>{ok ? "задан" : "нет"}</dd>
    </div>
  );
}

function Toggle({ label, checked, onClick }: { label: string; checked: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="press flex h-14 w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 text-left">
      <span>{label}</span>
      <span className={`h-7 w-12 rounded-full p-1 ${checked ? "bg-accent" : "bg-soft"}`}>
        <span className={`block h-5 w-5 rounded-full bg-surface ${checked ? "ml-5" : ""}`} />
      </span>
    </button>
  );
}
