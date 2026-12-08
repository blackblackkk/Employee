import { useEffect, useState } from "react";
import {
  addPerson,
  listAccessRequests,
  decideAccess,
  correctShift,
  exportReport,
  getOverview,
  getAttendanceDeadline,
  getReport,
  getShiftAudits,
  listPeople,
  listShifts,
  updatePerson,
} from "@/lib/worktime/api";
import {
  formatClock,
  formatDay,
  formatHMS,
  formatHours,
  formatSpoken,
  fromDateTimeLocalValue,
  roleLabel,
  toDateTimeLocalValue,
} from "@/lib/worktime/format";
import { haptic } from "@/lib/worktime/haptic";
import type { Overview, PeriodPreset, Person, Report, Shift } from "@/lib/worktime/types";
import { ActionButton, Banner, Field, errText } from "./ui";

type Tab = "overview" | "people" | "shifts" | "reports";

const PRESETS: { id: PeriodPreset; label: string }[] = [
  { id: "today", label: "Сегодня" },
  { id: "yesterday", label: "Вчера" },
  { id: "week", label: "7 дней" },
  { id: "month", label: "Месяц" },
  { id: "custom", label: "Период" },
];

export function AdminApp({ onClock, onSystem }: { onClock: () => void; onSystem?: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col">
      <div className="safe-top flex-1 px-5 pb-44">
        {tab === "overview" ? <OverviewTab /> : null}
        {tab === "people" ? <PeopleTab /> : null}
        {tab === "shifts" ? <ShiftsTab /> : null}
        {tab === "reports" ? <ReportsTab /> : null}
      </div>
      <nav className="dock fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface shadow-[0_-8px_24px_rgba(0,0,0,0.08)]">
        <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1 px-2 pt-2">
          <TabButton active={tab === "overview"} onClick={() => setTab("overview")}>Обзор</TabButton>
          <TabButton active={tab === "people"} onClick={() => setTab("people")}>Сотрудники</TabButton>
          <TabButton active={tab === "shifts"} onClick={() => setTab("shifts")}>Смены</TabButton>
          <TabButton active={tab === "reports"} onClick={() => setTab("reports")}>Отчёты</TabButton>
        </div>
        <div className="mx-auto flex max-w-3xl justify-center gap-2 px-3 pt-2 pb-1 text-sm">
          <button type="button" className="press min-h-11 flex-1 rounded-xl border border-line bg-soft px-3 font-semibold" onClick={onClock}>Моя смена</button>
          {onSystem ? <button type="button" className="press min-h-11 flex-1 rounded-xl border border-line bg-soft px-3 font-semibold" onClick={onSystem}>Система</button> : null}
        </div>
      </nav>
    </div>
  );
}

function TabButton({ active, children, onClick }: { active: boolean; children: string; onClick: () => void }) {
  const paths: Record<string, string> = {
    "Обзор": "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    "Сотрудники": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8",
    "Смены": "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2",
    "Отчёты": "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  };
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={`press flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[11px] font-semibold sm:text-sm ${active ? "bg-accent text-accent-ink" : "bg-soft text-fg"}`}>
      <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[children] ?? paths["Обзор"]} /></svg>
      <span>{children}</span>
    </button>
  );
}

function OverviewTab() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  async function load() {
    try {
      const next = await getOverview();
      setData(next);
      setNow(Date.parse(next.serverNow) + (Date.now() - Date.parse(next.serverNow)));
      setError(null);
    } catch (reason) {
      setError(errText(reason));
    }
  }

  useEffect(() => {
    void load();
    const poll = window.setInterval(() => void load(), 30000);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, []);

  if (!data && !error) return <p className="pulse mt-8 text-muted">Загрузка…</p>;
  return (
    <section>
      <h1 className="text-3xl font-semibold">Панель управления</h1>
      <p className="mt-1 text-muted">Сегодня, {data ? formatDay(data.serverNow, data.timezone) : ""}</p>
      {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
      {data ? (
        <>
          <div className="mt-6 grid grid-cols-3 gap-3">
            <Stat label="Сейчас" value={String(data.workingNow)} />
            <Stat label="Закрыли" value={String(data.finishedToday)} />
            <Stat label="Часы" value={formatHours(data.secondsToday)} />
          </div>
          <AttendanceDeadline />
          <h2 className="mt-8 text-lg font-semibold">Активные смены</h2>
          {data.active.length === 0 ? <p className="mt-3 text-sm text-muted">Никто не работает.</p> : null}
          <ul className="mt-3 space-y-3">
            {data.active.map((shift) => {
              const seconds = Math.max(0, Math.floor((now - Date.parse(shift.startedAt)) / 1000));
              return (
                <li key={shift.id} className="rounded-2xl border border-line bg-surface p-4">
                  <p className="font-semibold">{shift.userName}</p>
                  <p className="mt-1 flex items-center gap-2 text-sm text-accent">
                    <span className="h-2 w-2 rounded-full bg-accent" /> Работает
                  </p>
                  <p className="mt-2 text-sm text-muted">Начало: {formatClock(shift.startedAt, data.timezone)}</p>
                  <p className="timer mt-1 text-2xl">{formatHMS(seconds)}</p>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-3 py-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="timer mt-1 text-2xl">{value}</p>
    </div>
  );
}

function PeopleTab() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "working" | "idle" | "inactive">("all");
  const [people, setPeople] = useState<Person[]>([]);
  const [invites, setInvites] = useState<{ code: string; fullName: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [telegramId, setTelegramId] = useState("");
  const [role, setRole] = useState<"employee" | "admin" | "developer">("employee");
  const [grantAdmin, setGrantAdmin] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [selected, setSelected] = useState<Person | null>(null);

  async function load(nextQuery = query, nextFilter = filter) {
    try {
      const res = await listPeople({ data: { query: nextQuery, filter: nextFilter } });
      setPeople(res.people);
      setInvites(res.invites);
      setError(null);
    } catch (reason) {
      setError(errText(reason));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function add() {
    setError(null);
    setCode(null);
    try {
      const res = await addPerson({
        data: { fullName: name, telegramId: telegramId || undefined, role, grantAdmin },
      });
      setCode(res.inviteCode);
      setName("");
      setTelegramId("");
      haptic("success");
      await load();
    } catch (reason) {
      setError(errText(reason));
      haptic("error");
    }
  }

  return (
    <section>
      <h1 className="text-3xl font-semibold">Сотрудники</h1>
      <AccessRequests onChanged={() => void load()} />
      <Field className="mt-4" placeholder="Поиск по имени" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void load(); }} />
      <div className="mt-3 flex gap-2 overflow-x-auto">
        {(
          [
            ["all", "Все"],
            ["working", "Работают"],
            ["idle", "Не работают"],
            ["inactive", "Неактивные"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={`press h-9 shrink-0 rounded-full px-3 text-sm ${filter === id ? "bg-fg text-surface" : "border border-line bg-surface"}`} onClick={() => { setFilter(id); void load(query, id); }}>
            {label}
          </button>
        ))}
      </div>
      <button type="button" className="press mt-4 text-sm font-semibold text-accent" onClick={() => setOpen((v) => !v)}>
        {open ? "Скрыть форму" : "Добавить сотрудника"}
      </button>
      {open ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-line bg-surface p-4">
          <Field placeholder="Имя" value={name} onChange={(e) => setName(e.target.value)} />
          <Field placeholder="Telegram ID, если уже известен" value={telegramId} onChange={(e) => setTelegramId(e.target.value)} inputMode="numeric" />
          <select className="h-12 w-full rounded-2xl border border-line bg-surface px-4" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            <option value="employee">Сотрудник</option>
            <option value="admin">Администратор</option>
            <option value="developer">Разработчик</option>
          </select>
          {role === "developer" ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={grantAdmin} onChange={(e) => setGrantAdmin(e.target.checked)} />
              Также доступ к отчётам
            </label>
          ) : null}
          <ActionButton tone="dark" onClick={() => void add()}>Добавить</ActionButton>
          {code ? <p className="text-sm">Код приглашения: <span className="font-semibold">{code}</span></p> : null}
          {!telegramId && !code ? <p className="text-sm text-muted">Без Telegram ID создаётся приглашение. С ID сотрудник сразу попадает в команду.</p> : null}
        </div>
      ) : null}
      {invites.length ? (
        <ul className="mt-4 space-y-2 text-sm text-muted">
          {invites.map((invite) => (
            <li key={invite.code}>Приглашение {invite.fullName ?? ""} · {invite.code}</li>
          ))}
        </ul>
      ) : null}
      {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
      <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface">
        {people.map((person) => (
          <li key={person.id}>
            <button type="button" className="press flex w-full items-center justify-between px-4 py-3 text-left" onClick={() => setSelected(person)}>
              <span>
                <span className="block font-medium">{person.fullName}</span>
                <span className="text-sm text-muted">
                  {person.activeSeconds != null ? `Работает · ${formatHMS(person.activeSeconds)}` : person.isActive ? "Не работает" : "Неактивен"}
                  {" · "}
                  {roleLabel(person.role, person.isAdmin)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {selected ? (
        <PersonEditor
          person={selected}
          onClose={() => setSelected(null)}
          onSaved={() => {
            setSelected(null);
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

function PersonEditor({ person, onClose, onSaved }: { person: Person; onClose: () => void; onSaved: () => void }) {
  const [fullName, setFullName] = useState(person.fullName);
  const [role, setRole] = useState(person.role);
  const [grantAdmin, setGrantAdmin] = useState(person.isAdmin);
  const [error, setError] = useState<string | null>(null);

  async function save(isActive?: boolean) {
    setError(null);
    try {
      await updatePerson({ data: isActive === undefined
        ? { userId: person.id, fullName, role, grantAdmin }
        : { userId: person.id, isActive },
      });
      haptic("success");
      onSaved();
    } catch (reason) {
      setError(errText(reason));
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-line bg-surface p-4">
      <p className="text-sm text-muted">{person.telegramId ? `Telegram ${person.telegramId}` : "Telegram не привязан"}</p>
      <Field value={fullName} onChange={(e) => setFullName(e.target.value)} />
      <select className="h-12 w-full rounded-2xl border border-line bg-surface px-4" value={role} onChange={(e) => setRole(e.target.value as Person["role"])}>
        <option value="employee">Сотрудник</option>
        <option value="admin">Администратор</option>
        <option value="developer">Разработчик</option>
      </select>
      {role === "developer" ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={grantAdmin} onChange={(e) => setGrantAdmin(e.target.checked)} />
          Доступ к отчётам
        </label>
      ) : null}
      {error ? <Banner>{error}</Banner> : null}
      <ActionButton tone="dark" onClick={() => void save()}>Сохранить</ActionButton>
      {person.isActive && person.activeSeconds != null ? (
        <p className="text-sm text-muted">При деактивации открытая смена завершится и останется в истории.</p>
      ) : null}
      <button type="button" className="press h-12 w-full text-sm text-danger" onClick={() => void save(!person.isActive)}>
        {person.isActive ? "Деактивировать" : "Активировать"}
      </button>
      <button type="button" className="press h-12 w-full text-sm text-muted" onClick={onClose}>Закрыть</button>
    </div>
  );
}

function ShiftsTab() {
  const [preset, setPreset] = useState<PeriodPreset>("today");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [zone, setZone] = useState("Europe/Moscow");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Shift | null>(null);

  async function load(next = preset) {
    try {
      const res = await listShifts({ data: { preset: next, from: from || undefined, to: to || undefined } });
      setShifts(res.shifts);
      setZone(res.timezone);
      setError(null);
    } catch (reason) {
      setError(errText(reason));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <section>
      <h1 className="text-3xl font-semibold">Смены</h1>
      <div className="mt-4 flex gap-2 overflow-x-auto">
        {PRESETS.map((item) => (
          <button key={item.id} type="button" className={`press h-9 shrink-0 rounded-full px-3 text-sm ${preset === item.id ? "bg-fg text-surface" : "border border-line bg-surface"}`} onClick={() => { setPreset(item.id); if (item.id !== "custom") void load(item.id); }}>
            {item.label}
          </button>
        ))}
      </div>
      {preset === "custom" ? (
        <div className="mt-3 flex gap-2">
          <Field type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Field type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <button type="button" className="press h-12 rounded-2xl bg-fg px-4 text-sm text-surface" onClick={() => void load("custom")}>Ок</button>
        </div>
      ) : null}
      {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
      <ul className="mt-4 space-y-3">
        {shifts.map((shift) => (
          <li key={shift.id}>
            <button type="button" className="press w-full rounded-2xl border border-line bg-surface p-4 text-left" onClick={() => setOpen(shift)}>
              <p className="font-medium">{shift.userName}</p>
              <p className="mt-1 text-sm text-muted">{formatDay(shift.startedAt, zone)} · {formatClock(shift.startedAt, zone)} — {shift.finishedAt ? formatClock(shift.finishedAt, zone) : "идёт"}</p>
              <p className="mt-1 text-sm">{shift.status === "active" ? "Активна" : formatHMS(shift.durationSeconds ?? 0)} · отчёт {shift.reportWritten ? "да" : shift.reportWritten == null ? "—" : "нет"} · поплакал {shift.cried ? "да" : "нет"}</p>
            </button>
          </li>
        ))}
      </ul>
      {shifts.length === 0 ? <p className="mt-4 text-sm text-muted">Смен за период нет.</p> : null}
      {open ? <ShiftEditor shift={open} zone={zone} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} /> : null}
    </section>
  );
}

function ShiftEditor({ shift, zone, onClose, onSaved }: { shift: Shift; zone: string; onClose: () => void; onSaved: () => void }) {
  const [started, setStarted] = useState(toDateTimeLocalValue(shift.startedAt, zone));
  const [finished, setFinished] = useState(shift.finishedAt ? toDateTimeLocalValue(shift.finishedAt, zone) : "");
  const [reason, setReason] = useState("");
  const [audits, setAudits] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getShiftAudits({ data: { shiftId: shift.id } })
      .then((res) => setAudits(res.audits.filter((item) => item.action === "shift.correct").map((item) => `${item.actorName}: ${item.reason ?? "без причины"}`)))
      .catch((reasonError: unknown) => setError(errText(reasonError)));
  }, [shift.id]);

  async function save() {
    try {
      await correctShift({
        data: {
          shiftId: shift.id,
          startedAt: fromDateTimeLocalValue(started, zone),
          finishedAt: finished ? fromDateTimeLocalValue(finished, zone) : null,
          reason,
        },
      });
      haptic("success");
      onSaved();
    } catch (reasonError) {
      setError(errText(reasonError));
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-line bg-surface p-4">
      <p className="font-semibold">{shift.userName}</p>
      <label className="block text-sm text-muted">Начало<input className="mt-1" value={started} onChange={(e) => setStarted(e.target.value)} type="datetime-local" /></label>
      <Field type="datetime-local" value={finished} onChange={(e) => setFinished(e.target.value)} />
      <p className="text-xs text-muted">Пустое завершение оставляет смену активной. Время в зоне компании.</p>
      <textarea className="min-h-24 w-full rounded-2xl border border-line p-4 text-base outline-none" placeholder="Причина корректировки" value={reason} onChange={(e) => setReason(e.target.value)} />
      {audits.length ? <ul className="space-y-1 text-sm text-muted">{audits.map((line) => <li key={line}>{line}</li>)}</ul> : <p className="text-sm text-muted">Корректировок ещё не было.</p>}
      {error ? <Banner>{error}</Banner> : null}
      <ActionButton tone="dark" onClick={() => void save()}>Сохранить правку</ActionButton>
      <button type="button" className="press h-12 w-full text-sm text-muted" onClick={onClose}>Закрыть</button>
    </div>
  );
}

function ReportsTab() {
  const [preset, setPreset] = useState<PeriodPreset>("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(next = preset) {
    try {
      setReport(await getReport({ data: { preset: next, from: from || undefined, to: to || undefined } }));
      setError(null);
    } catch (reason) {
      setError(errText(reason));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function download(format: "csv" | "xls") {
    try {
      const file = await exportReport({ data: { preset, from: from || undefined, to: to || undefined, format } });
      const blob = new Blob([file.body], { type: file.mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(errText(reason));
    }
  }

  return (
    <section>
      <h1 className="text-3xl font-semibold">Отчёты</h1>
      <div className="mt-4 flex gap-2 overflow-x-auto">
        {PRESETS.map((item) => (
          <button key={item.id} type="button" className={`press h-9 shrink-0 rounded-full px-3 text-sm ${preset === item.id ? "bg-fg text-surface" : "border border-line bg-surface"}`} onClick={() => { setPreset(item.id); if (item.id !== "custom") void load(item.id); }}>
            {item.label}
          </button>
        ))}
      </div>
      {preset === "custom" ? (
        <div className="mt-3 flex gap-2">
          <Field type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Field type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <button type="button" className="press h-12 rounded-2xl bg-fg px-4 text-sm text-surface" onClick={() => void load("custom")}>Ок</button>
        </div>
      ) : null}
      {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
      {report ? (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Stat label="Часы" value={formatHours(report.seconds)} />
            <Stat label="Смены" value={String(report.shiftCount)} />
            <Stat label="Средняя" value={formatSpoken(report.averageSeconds)} />
            <Stat label="Сейчас" value={String(report.activeNow)} />
          </div>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Сотрудник</th>
                  <th className="px-4 py-3 font-medium">Смены</th>
                  <th className="px-4 py-3 font-medium">Часы</th>
                  <th className="px-4 py-3 font-medium">Средняя</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.userId} className="border-t border-line">
                    <td className="px-4 py-3">{row.fullName}</td>
                    <td className="px-4 py-3">{row.shifts}</td>
                    <td className="px-4 py-3">{formatHours(row.seconds)}</td>
                    <td className="px-4 py-3">{row.shifts ? formatHours(row.seconds / row.shifts) : "0"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <ActionButton tone="ghost" onClick={() => void download("csv")}>CSV</ActionButton>
            <ActionButton tone="dark" onClick={() => void download("xls")}>Excel</ActionButton>
          </div>
        </>
      ) : null}
    </section>
  );
}

function AccessRequests({onChanged}:{onChanged:()=>void}) {
  const [rows,setRows] = useState<{telegram_id:string;full_name:string}[]>([]);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function load() {
    try { setRows(await listAccessRequests()); setError(""); } catch(e) {setError(errText(e));}
  }
  useEffect(() => {void load(); const timer = window.setInterval(() => void load(),15000); return () => window.clearInterval(timer);},[]);
  async function decide(telegramId:string,decision:"employee"|"admin"|"reject") {
    if(busy) return;
    setBusy(true);
    try {await decideAccess({data:{telegramId,decision}}); await load(); onChanged();} catch(e) {setError(errText(e));} finally {setBusy(false);}
  }
  return <section className="mt-4 space-y-3">
    <h2 className="font-semibold">Заявки на доступ · {rows.length}</h2>
    {error && <Banner>{error}</Banner>}
    {rows.length === 0 && <p className="text-sm text-muted">Новых заявок нет.</p>}
    {rows.map(row => <div key={row.telegram_id} className="space-y-2 rounded-2xl border border-line bg-surface p-3">
      <p className="font-medium">{row.full_name}</p><p className="text-sm text-muted">Telegram ID: {row.telegram_id}</p>
      <ActionButton tone="go" disabled={busy} onClick={() => void decide(row.telegram_id,"employee")}>Принять как сотрудника</ActionButton>
      <ActionButton tone="dark" disabled={busy} onClick={() => void decide(row.telegram_id,"admin")}>Принять как администратора</ActionButton>
      <ActionButton tone="ghost" disabled={busy} onClick={() => void decide(row.telegram_id,"reject")}>Отклонить</ActionButton>
    </div>)}
  </section>;
}

function AttendanceDeadline() {
  const [data,setData]=useState<Awaited<ReturnType<typeof getAttendanceDeadline>>|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    let stopped=false;
    const load=()=>void getAttendanceDeadline().then(r=>{if(!stopped){setData(r);setError("");}}).catch(e=>{if(!stopped)setError(errText(e));});
    load();const timer=window.setInterval(load,30000);
    return ()=>{stopped=true;window.clearInterval(timer);};
  },[]);
  if(error)return <div className="mt-4"><Banner>{error}</Banner></div>;
  if(!data)return null;
  const late=data.rows.filter(r=>!r.started);
  return <section className="mt-6 rounded-2xl border border-line bg-surface p-4">
    <h2 className="text-lg font-semibold">Посещаемость · 13:00 МСК</h2>
    {!data.weekday?<p className="mt-2 text-muted">Выходной день</p>:!data.due?<p className="mt-2 text-muted">Контроль начала смены в 13:00</p>:<>
      <p className="mt-3 font-semibold text-accent">Начали вовремя: {data.rows.length-late.length}</p>
      <p className="mt-2 font-semibold text-danger">Не начали к 13:00: {late.length}</p>
      {late.length===0?<p className="mt-2 text-sm text-muted">Все сотрудники начали смену вовремя.</p>:<ul className="mt-2 space-y-2">{late.map(r=><li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3"><span>{r.full_name}</span><span className="text-sm text-danger">{r.started_late?"Начал с опозданием":"Не начал"}</span></li>)}</ul>}
    </>}
  </section>;
}
