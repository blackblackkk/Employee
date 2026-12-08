import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { buildCsv, buildXls } from "./export";
import { formatClock, formatDay, formatHMS, formatHours } from "./format";
import { worktimeMiddleware } from "./middleware";
import type {
  AuditEntry,
  HomeState,
  Invite,
  Overview,
  PeriodPreset,
  Person,
  Profile,
  Report,
  Role,
  Shift,
  SystemState,
} from "./types";

type Db = import("@/lib/db").Sql;
type UserRow = {
  id: string;
  telegram_id: string | null;
  full_name: string;
  role: string;
  is_admin: boolean;
  is_active: boolean;
};
type ShiftRow = {
  id: string;
  user_id: string;
  full_name: string;
  started_at: unknown;
  finished_at: unknown;
  duration_seconds: number | null;
  status: "active" | "finished";
  report_written: boolean | null;
  cried: boolean | null;
};

const SHIFT_SELECT = `
  select s.id, s.user_id, u.full_name, s.started_at, s.finished_at, s.duration_seconds, s.status,
         c.report_written, c.cried
  from wt_shifts s
  join wt_users u on u.id = s.user_id
  left join wt_checklist c on c.shift_id = s.id
`;

async function loadDb() {
  const { getSql } = await import("@/lib/db");
  return getSql();
}

function uid() {
  return crypto.randomUUID();
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new Error("Некорректное время");
  return date.toISOString();
}

function parse<T>(schema: z.ZodType<T>) {
  return (input: unknown): T => {
    const result = schema.safeParse(input);
    if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Некорректные данные");
    return result.data;
  };
}

function profileOf(row: UserRow): Profile {
  const role = (row.role === "admin" || row.role === "developer" ? row.role : "employee") as Role;
  return {
    id: row.id,
    fullName: row.full_name,
    telegramId: row.telegram_id,
    role,
    isAdmin: Boolean(row.is_admin) || role === "admin",
    isActive: Boolean(row.is_active),
  };
}

function shiftOf(row: ShiftRow): Shift {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.full_name,
    startedAt: iso(row.started_at),
    finishedAt: row.finished_at ? iso(row.finished_at) : null,
    durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
    status: row.status,
    reportWritten: row.report_written == null ? null : Boolean(row.report_written),
    cried: row.cried == null ? null : Boolean(row.cried),
  };
}

const DEFAULTS: Record<string, string> = {
  timezone: "Europe/Moscow",
  webapp_url: "",
  notify_employee_start: "1",
  notify_employee_end: "1",
  notify_admin_start: "1",
  notify_admin_end: "1",
  notify_admin_open: "1",
};

async function settingsOf(db: Db): Promise<Record<string, string>> {
  const rows = await db<{ key: string; value: string }>`select key, value from wt_settings`;
  const map: Record<string, string> = { ...DEFAULTS };
  for (const row of rows) map[row.key] = row.value;
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (!rows.some((item) => item.key === key)) {
      await db`insert into wt_settings (key, value) values (${key}, ${value}) on conflict (key) do nothing`;
    }
  }
  return map;
}

async function serverNow(db: Db): Promise<string> {
  const rows = await db<{ now: unknown }>`select now() as now`;
  return iso(rows[0]?.now ?? new Date());
}

async function logLine(db: Db, level: string, message: string) {
  await db`insert into wt_logs (id, level, message) values (${uid()}, ${level}, ${message})`;
}

async function audit(
  db: Db,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  oldValue: unknown,
  newValue: unknown,
  reason?: string | null,
) {
  await db`
    insert into wt_audit (id, actor_id, action, entity_type, entity_id, old_value, new_value, reason)
    values (
      ${uid()},
      ${actorId},
      ${action},
      ${entityType},
      ${entityId},
      ${oldValue == null ? null : JSON.stringify(oldValue)}::jsonb,
      ${newValue == null ? null : JSON.stringify(newValue)}::jsonb,
      ${reason ?? null}
    )
  `;
}

async function requireRow(db: Db, userId: string, lock = false): Promise<UserRow> {
  const rows = await db.query<UserRow>(
    `select id, telegram_id, full_name, role, is_admin, is_active
     from wt_users where id = $1${lock ? " for update" : ""}`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new Error("Профиль не найден");
  if (!row.is_active) throw new Error("Учётная запись отключена");
  return row;
}

function assertAdmin(row: UserRow) {
  if (!row.is_admin && row.role !== "admin") throw new Error("Недостаточно прав");
}

function assertManager(row: UserRow) {
  if (row.role !== "developer" && !row.is_admin && row.role !== "admin") {
    throw new Error("Недостаточно прав");
  }
}

function assertDeveloper(row: UserRow) {
  if (row.role !== "developer") throw new Error("Недостаточно прав");
}

async function activeShift(db: Db, userId: string): Promise<Shift | null> {
  const found = await db.query<ShiftRow>(
    `${SHIFT_SELECT} where s.user_id = $1 and s.status = 'active' limit 1`,
    [userId],
  );
  return found[0] ? shiftOf(found[0]) : null;
}

type Identity = { userId: string; telegramId: string; fullName: string };

async function ensureUser(db: Db, identity: Identity): Promise<HomeState> {
  const { userId, telegramId, fullName } = identity;
  const existing = await db<UserRow>`
    select id, telegram_id, full_name, role, is_admin, is_active
    from wt_users where id = ${userId} limit 1
  `;
  if (!existing[0]) {
    const { env } = await import("@/lib/env.server");
    if (telegramId !== env("TELEGRAM_BOOTSTRAP_ID")) return { kind: "needs_invite" };
    const inserted = await db<{ id: string }>`
      insert into wt_users (id, telegram_id, full_name, role, is_admin, is_active)
      select ${userId}, ${telegramId}, ${fullName}, 'developer', true, true
      where not exists (select 1 from wt_users)
      on conflict do nothing returning id
    `;
    if (inserted[0]) {
      await audit(db, userId, "bootstrap", "user", userId, null, { role: "developer", isAdmin: true }, null);
    } else {
      const [member] = await db<{ id: string }>`select id from wt_users where id = ${userId}`;
      if (!member) return { kind: "needs_invite" };
    }
  }
  const row = (
    await db<UserRow>`
      select id, telegram_id, full_name, role, is_admin, is_active from wt_users where id = ${userId} limit 1
    `
  )[0];
  if (!row) throw new Error("Не удалось создать профиль");
  if (!row.is_active) return { kind: "disabled", name: row.full_name };
  const cfg = await settingsOf(db);
  const user = profileOf(row);
  return {
    kind: "ready",
    user,
    shift: await activeShift(db, userId),
    serverNow: await serverNow(db),
    timezone: cfg.timezone || "Europe/Moscow",
    canAdmin: user.isAdmin,
    canDevelop: user.role === "developer",
  };
}

async function notify(db: Db, kind: "start" | "end", user: UserRow, whenIso: string, extra?: string) {
  const cfg = await settingsOf(db);
  const employeeFlag = kind === "start" ? cfg.notify_employee_start : cfg.notify_employee_end;
  const adminFlag = kind === "start" ? cfg.notify_admin_start : cfg.notify_admin_end;
  const { sendTelegramMessage } = await import("./telegram.server");
  const when = formatClock(whenIso, cfg.timezone || "Europe/Moscow");
  if (employeeFlag === "1" && user.telegram_id) {
    const text =
      kind === "start"
        ? `WorkTime\nСмена начата в ${when}.`
        : `WorkTime\nСмена завершена в ${when}.${extra ? `\n${extra}` : ""}`;
    const error = await sendTelegramMessage(user.telegram_id, { text });
    if (error) await logLine(db, "warn", `Сотрудник ${user.full_name}: ${error}`);
  }
  if (adminFlag !== "1") return;
  const admins = await db<{ telegram_id: string }>`
    select telegram_id from wt_users
    where is_active and telegram_id is not null and id <> ${user.id}
      and (is_admin or role = 'admin')
  `;
  const text =
    kind === "start"
      ? `WorkTime\n${user.full_name} начал смену в ${when}.`
      : `WorkTime\n${user.full_name} завершил смену в ${when}.${extra ? `\n${extra}` : ""}`;
  for (const admin of admins) {
    const error = await sendTelegramMessage(admin.telegram_id, { text });
    if (error) await logLine(db, "warn", `Администратор: ${error}`);
  }
}

const presetSchema = z.enum(["today", "yesterday", "week", "month", "custom"]);
const rangeSchema = z.object({
  preset: presetSchema,
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД").optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД").optional(),
  userId: z.string().min(1).optional(),
});

async function rangeOf(
  db: Db,
  preset: PeriodPreset,
  from: string | undefined,
  to: string | undefined,
  tz: string,
): Promise<{ start: string; end: string }> {
  if (preset === "custom") {
    if (!from || !to) throw new Error("Укажите период");
    if (from > to) throw new Error("Начало периода позже окончания");
    const rows = await db<{ start_at: unknown; end_at: unknown }>`
      select (${from}::timestamp at time zone ${tz}) as start_at,
             ((${to}::date + interval '1 day') at time zone ${tz}) as end_at
    `;
    return { start: iso(rows[0]?.start_at), end: iso(rows[0]?.end_at) };
  }
  const rows = await db<{ start_at: unknown; end_at: unknown }>`
    select
      case
        when ${preset} = 'yesterday'
          then ((date_trunc('day', now() at time zone ${tz}) - interval '1 day') at time zone ${tz})
        when ${preset} = 'week'
          then ((date_trunc('day', now() at time zone ${tz}) - interval '6 day') at time zone ${tz})
        when ${preset} = 'month'
          then (date_trunc('month', now() at time zone ${tz}) at time zone ${tz})
        else (date_trunc('day', now() at time zone ${tz}) at time zone ${tz})
      end as start_at,
      case
        when ${preset} = 'yesterday'
          then (date_trunc('day', now() at time zone ${tz}) at time zone ${tz})
        else ((date_trunc('day', now() at time zone ${tz}) + interval '1 day') at time zone ${tz})
      end as end_at
  `;
  return { start: iso(rows[0]?.start_at), end: iso(rows[0]?.end_at) };
}

export const syncClock = createServerFn({ method: "GET" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }): Promise<{ shift: Shift | null; serverNow: string }> => {
    const db = await loadDb();
    const userId = (context as { userId: string }).userId;
    await requireRow(db, userId);
    return { shift: await activeShift(db, userId), serverNow: await serverNow(db) };
  });

export const getHome = createServerFn({ method: "GET" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }): Promise<HomeState> => {
    const db = await loadDb();
    await settingsOf(db);
    return ensureUser(db, context);
  });

const inviteSchema = z.object({
  code: z.string().trim().min(4, "Введите код приглашения").max(32),
});

export const redeemInvite = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(inviteSchema))
  .handler(async ({ data, context }): Promise<HomeState> => {
    const db = await loadDb();
    const userId = (context as { userId: string }).userId;
    const existing = await db<{ id: string }>`select id from wt_users where id = ${userId} limit 1`;
    if (existing[0]) return ensureUser(db, context);
    const code = data.code.trim().toUpperCase();
    const invites = await db<{
      code: string;
      role: string;
      is_admin: boolean;
      full_name: string | null;
      used_by: string | null;
    }>`select code, role, is_admin, full_name, used_by from wt_invites where code = ${code} limit 1`;
    const invite = invites[0];
    if (!invite || invite.used_by) throw new Error("Приглашение недействительно");
    const name = invite.full_name?.trim() || context.fullName;
    const isAdmin = invite.role === "admin" ? true : invite.role === "developer" ? invite.is_admin : false;
    const claimed = await db<{ id: string }>`
      with claimed as (
        update wt_invites set used_by = ${userId}, used_at = now()
        where code = ${code} and used_by is null returning code
      )
      insert into wt_users (id, telegram_id, full_name, role, is_admin, is_active)
      select ${userId}, ${context.telegramId}, ${name}, ${invite.role}, ${isAdmin}, true from claimed
      returning id
    `;
    if (!claimed[0]) throw new Error("Приглашение уже использовано");
    await audit(db, userId, "join", "user", userId, null, { role: invite.role, isAdmin }, code);
    return ensureUser(db, context);
  });

export async function startShiftForUser(userId: string): Promise<{ shift: Shift; serverNow: string; created: boolean }> {
    const db = await loadDb();
    const { user, shift, created, serverNow: now } = await db.transaction(async (tx) => {
      // Deactivation takes the same user-row lock before closing any open shift.
      const user = await requireRow(tx, userId, true);
      const current = await activeShift(tx, userId);
      if (current) return { user, shift: current, serverNow: await serverNow(tx), created: false };
      const id = uid();
      await tx`
        insert into wt_shifts (id, user_id, started_at, status)
        values (${id}, ${userId}, now(), 'active')
      `;
      const shift = await activeShift(tx, userId);
      if (!shift) throw new Error("Не удалось начать смену. Повторите.");
      await audit(tx, userId, "shift.start", "shift", shift.id, null, { startedAt: shift.startedAt }, null);
      return { user, shift, serverNow: await serverNow(tx), created: true };
    });
    if (created) await notify(db, "start", user, shift.startedAt);
    return { shift, serverNow: now, created };
}
export const startShift = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }) => startShiftForUser(context.userId));

const finishSchema = z.object({
  shiftId: z.string().min(1),
  reportWritten: z.boolean(),
  cried: z.boolean(),
});

export async function finishShiftForUser(userId: string, data: z.infer<typeof finishSchema>): Promise<{ shift: Shift; serverNow: string }> {
    if (!data.reportWritten) throw new Error("Сначала отметьте, что написали отчёт.");
    const db = await loadDb();
    const user = await requireRow(db, userId);
    const closed = await db.query<ShiftRow>(
      `with closed as (
         update wt_shifts
         set finished_at = now(),
             status = 'finished',
             duration_seconds = greatest(0, floor(extract(epoch from (now() - started_at)))::int),
             updated_at = now()
         where id = $1 and user_id = $2 and status = 'active'
         returning id, user_id, started_at, finished_at, duration_seconds, status
       ),
       listed as (
         insert into wt_checklist (id, shift_id, report_written, cried)
         select $3, id, true, $4 from closed
         returning shift_id
       )
       select c.id, c.user_id, u.full_name, c.started_at, c.finished_at, c.duration_seconds, c.status,
              true as report_written, $4::boolean as cried
       from closed c
       join wt_users u on u.id = c.user_id`,
      [data.shiftId, userId, uid(), data.cried],
    );
    const row = closed[0];
    if (!row) throw new Error("Смена уже закрыта или не найдена");
    const shift = shiftOf(row);
    const extra = `Отчёт: выполнен. Поплакал: ${data.cried ? "да" : "нет"}. ${formatHMS(shift.durationSeconds ?? 0)}`;
    await audit(
      db,
      userId,
      "shift.finish",
      "shift",
      shift.id,
      null,
      {
        finishedAt: shift.finishedAt,
        reportWritten: true,
        cried: data.cried,
        durationSeconds: shift.durationSeconds,
      },
      null,
    );
    await notify(db, "end", user, shift.finishedAt ?? shift.startedAt, extra);
    return { shift, serverNow: await serverNow(db) };
}
export const finishShift = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(finishSchema))
  .handler(async ({ data, context }) => finishShiftForUser(context.userId, data));

export const getOverview = createServerFn({ method: "GET" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }): Promise<Overview> => {
    const db = await loadDb();
    assertAdmin(await requireRow(db, (context as { userId: string }).userId));
    const cfg = await settingsOf(db);
    const tz = cfg.timezone || "Europe/Moscow";
    const { start, end } = await rangeOf(db, "today", undefined, undefined, tz);
    const counts = await db<{ working: number; finished: number; seconds: number }>`
      select
        (select count(*)::int from wt_shifts where status = 'active') as working,
        (select count(*)::int from wt_shifts
          where status = 'finished' and finished_at >= ${start}::timestamptz and finished_at < ${end}::timestamptz) as finished,
        (
          coalesce((select sum(duration_seconds)::int from wt_shifts
            where status = 'finished' and finished_at >= ${start}::timestamptz and finished_at < ${end}::timestamptz), 0)
          + coalesce((select sum(greatest(0, floor(extract(epoch from (now() - started_at)))::int))::int
            from wt_shifts where status = 'active'), 0)
        ) as seconds
    `;
    const active = await db.query<ShiftRow>(
      `${SHIFT_SELECT} where s.status = 'active' order by s.started_at asc`,
    );
    return {
      timezone: tz,
      serverNow: await serverNow(db),
      workingNow: Number(counts[0]?.working ?? 0),
      finishedToday: Number(counts[0]?.finished ?? 0),
      secondsToday: Number(counts[0]?.seconds ?? 0),
      active: active.map(shiftOf),
    };
  });

const peopleSchema = z.object({
  query: z.string().max(80).optional(),
  filter: z.enum(["all", "working", "idle", "inactive"]),
});

export const listPeople = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(peopleSchema))
  .handler(async ({ data, context }): Promise<{ people: Person[]; invites: Invite[] }> => {
    const db = await loadDb();
    assertManager(await requireRow(db, (context as { userId: string }).userId));
    const q = data.query?.trim() ?? "";
    const like = `%${q}%`;
    const rows = await db<UserRow & { active_since: unknown; active_seconds: number | null }>`
      select u.id, u.telegram_id, u.full_name, u.role, u.is_admin, u.is_active,
             s.started_at as active_since,
             case when s.id is null then null
                  else greatest(0, floor(extract(epoch from (now() - s.started_at)))::int)
             end as active_seconds
      from wt_users u
      left join wt_shifts s on s.user_id = u.id and s.status = 'active'
      where (${q} = '' or u.full_name ilike ${like} or coalesce(u.telegram_id, '') ilike ${like})
        and (
          ${data.filter} = 'all'
          or (${data.filter} = 'working' and s.id is not null)
          or (${data.filter} = 'idle' and s.id is null and u.is_active)
          or (${data.filter} = 'inactive' and not u.is_active)
        )
      order by u.is_active desc, u.full_name asc
      limit 300
    `;
    const invites = await db<{
      code: string;
      role: string;
      is_admin: boolean;
      full_name: string | null;
      created_at: unknown;
    }>`
      select code, role, is_admin, full_name, created_at
      from wt_invites where used_by is null
      order by created_at desc
      limit 50
    `;
    return {
      people: rows.map((row) => ({
        ...profileOf(row),
        activeSince: row.active_since ? iso(row.active_since) : null,
        activeSeconds: row.active_seconds == null ? null : Number(row.active_seconds),
      })),
      invites: invites.map((row) => ({
        code: row.code,
        role: (row.role as Role) ?? "employee",
        isAdmin: Boolean(row.is_admin),
        fullName: row.full_name,
        createdAt: iso(row.created_at),
      })),
    };
  });

const addSchema = z.object({
  fullName: z.string().trim().min(2, "Укажите имя").max(80),
  telegramId: z.string().trim().max(20).optional(),
  role: z.enum(["employee", "admin", "developer"]),
  grantAdmin: z.boolean().optional(),
});

export const addPerson = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(addSchema))
  .handler(async ({ data, context }): Promise<{ inviteCode: string | null }> => {
    const db = await loadDb();
    const actor = await requireRow(db, (context as { userId: string }).userId);
    assertManager(actor);
    if (actor.role !== "developer" && data.role !== "employee") {
      throw new Error("Администратор может добавлять только сотрудников");
    }
    if ((data.role !== "employee" || data.grantAdmin) && actor.role !== "developer") {
      throw new Error("Назначать роли может только разработчик");
    }
    const telegramId = data.telegramId?.replace(/\s+/g, "") || "";
    if (telegramId && !/^\d{5,20}$/.test(telegramId)) throw new Error("Telegram ID должен быть числом");
    const isAdmin = data.role === "admin" ? true : data.role === "developer" ? Boolean(data.grantAdmin) : false;
    if (telegramId) {
      const id = `tg:${telegramId}`;
      try {
        await db`
          insert into wt_users (id, telegram_id, full_name, role, is_admin, is_active)
          values (${id}, ${telegramId}, ${data.fullName}, ${data.role}, ${isAdmin}, true)
        `;
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (/unique|duplicate|telegram/i.test(message)) throw new Error("Такой Telegram ID уже добавлен");
        throw error;
      }
      await audit(
        db,
        actor.id,
        "user.add",
        "user",
        id,
        null,
        { fullName: data.fullName, role: data.role, isAdmin, telegramId },
        null,
      );
      return { inviteCode: null };
    }
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    let code = "";
    for (const byte of bytes) code += alphabet[byte % alphabet.length];
    await db`
      insert into wt_invites (code, role, is_admin, full_name, created_by)
      values (${code}, ${data.role}, ${isAdmin}, ${data.fullName}, ${actor.id})
    `;
    await audit(db, actor.id, "invite.create", "invite", code, null, { role: data.role, fullName: data.fullName }, null);
    return { inviteCode: code };
  });

const updateSchema = z.object({
  userId: z.string().min(1),
  fullName: z.string().trim().min(2, "Укажите имя").max(80).optional(),
  role: z.enum(["employee", "admin", "developer"]).optional(),
  grantAdmin: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const updatePerson = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(updateSchema))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const db = await loadDb();
    return db.transaction(async (tx) => {
      const actor = await requireRow(tx, (context as { userId: string }).userId);
      assertManager(actor);
      const targets = await tx<UserRow>`
        select id, telegram_id, full_name, role, is_admin, is_active from wt_users where id = ${data.userId} for update
      `;
      const target = targets[0];
      if (!target) throw new Error("Сотрудник не найден");
      const self = actor.id === target.id;
      if (self && (data.role || data.isActive !== undefined || data.grantAdmin !== undefined)) {
        throw new Error("Нельзя изменить собственные права");
      }
      if (!self && actor.role !== "developer" && (target.role === "developer" || (data.role && data.role !== "employee"))) {
        throw new Error("Назначать роли может только разработчик");
      }
      const nextRole = data.role ?? target.role;
      const nextAdmin =
        nextRole === "admin" ? true : nextRole === "employee" ? false : (data.grantAdmin ?? Boolean(target.is_admin));
      const nextActive = data.isActive ?? Boolean(target.is_active);
      const nextName = data.fullName?.trim() || target.full_name;
      if (target.role === "developer" && (nextRole !== "developer" || !nextActive)) {
        const left = await tx<{ n: number }>`
          select count(*)::int as n from wt_users
          where role = 'developer' and is_active and id <> ${target.id}
        `;
        if (Number(left[0]?.n ?? 0) === 0) throw new Error("Нельзя убрать последнего разработчика");
      }
      if (!nextActive) {
        const closed = await tx<{ id: string; started_at: unknown; finished_at: unknown; duration_seconds: number }>`
          update wt_shifts
          set status = 'finished',
              finished_at = greatest(started_at, statement_timestamp()),
              duration_seconds = greatest(0, floor(extract(epoch from (statement_timestamp() - started_at)))::int),
              updated_at = statement_timestamp()
          where user_id = ${target.id} and status = 'active'
          returning id, started_at, finished_at, duration_seconds
        `;
        for (const shift of closed) {
          await audit(
            tx, actor.id, "shift.correct", "shift", shift.id,
            { status: "active", startedAt: iso(shift.started_at), finishedAt: null, durationSeconds: null },
            { status: "finished", startedAt: iso(shift.started_at), finishedAt: iso(shift.finished_at), durationSeconds: shift.duration_seconds },
            "Смена завершена при деактивации сотрудника",
          );
        }
      }
      await tx`
        update wt_users
        set full_name = ${nextName}, role = ${nextRole}, is_admin = ${nextAdmin}, is_active = ${nextActive}, updated_at = now()
        where id = ${target.id}
      `;
      await audit(
        tx,
        actor.id,
        "user.update",
        "user",
        target.id,
        { fullName: target.full_name, role: target.role, isAdmin: target.is_admin, isActive: target.is_active },
        { fullName: nextName, role: nextRole, isAdmin: nextAdmin, isActive: nextActive },
        null,
      );
      return { ok: true };
    });
  });

export const listShifts = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(rangeSchema))
  .handler(async ({ data, context }): Promise<{ shifts: Shift[]; timezone: string; serverNow: string }> => {
    const db = await loadDb();
    assertAdmin(await requireRow(db, (context as { userId: string }).userId));
    const cfg = await settingsOf(db);
    const tz = cfg.timezone || "Europe/Moscow";
    const { start, end } = await rangeOf(db, data.preset, data.from, data.to, tz);
    const rows = await db.query<ShiftRow>(
      `${SHIFT_SELECT}
       where s.started_at >= $1::timestamptz and s.started_at < $2::timestamptz
         and ($3::text is null or s.user_id = $3)
       order by s.started_at desc
       limit 300`,
      [start, end, data.userId ?? null],
    );
    return { shifts: rows.map(shiftOf), timezone: tz, serverNow: await serverNow(db) };
  });

export const getShiftAudits = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(z.object({ shiftId: z.string().min(1) })))
  .handler(async ({ data, context }): Promise<{ shift: Shift; audits: AuditEntry[]; timezone: string }> => {
    const db = await loadDb();
    assertAdmin(await requireRow(db, (context as { userId: string }).userId));
    const rows = await db.query<ShiftRow>(`${SHIFT_SELECT} where s.id = $1 limit 1`, [data.shiftId]);
    const row = rows[0];
    if (!row) throw new Error("Смена не найдена");
    const audits = await db<{
      id: string;
      actor_id: string;
      actor_name: string | null;
      action: string;
      old_value: unknown;
      new_value: unknown;
      reason: string | null;
      created_at: unknown;
    }>`
      select a.id, a.actor_id, u.full_name as actor_name, a.action, a.old_value, a.new_value, a.reason, a.created_at
      from wt_audit a
      left join wt_users u on u.id = a.actor_id
      where a.entity_type = 'shift' and a.entity_id = ${data.shiftId}
      order by a.created_at desc
      limit 50
    `;
    const cfg = await settingsOf(db);
    return {
      shift: shiftOf(row),
      timezone: cfg.timezone || "Europe/Moscow",
      audits: audits.map((item) => ({
        id: item.id,
        actorId: item.actor_id,
        actorName: item.actor_name ?? "Система",
        action: item.action,
        oldValue: item.old_value == null ? null : JSON.stringify(item.old_value),
        newValue: item.new_value == null ? null : JSON.stringify(item.new_value),
        reason: item.reason,
        createdAt: iso(item.created_at),
      })),
    };
  });

const correctSchema = z.object({
  shiftId: z.string().min(1),
  startedAt: z.string().min(10),
  finishedAt: z.string().min(10).nullable(),
  reason: z.string().trim().min(3, "Укажите причину корректировки").max(400),
});

export const correctShift = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(correctSchema))
  .handler(async ({ data, context }): Promise<{ shift: Shift }> => {
    const db = await loadDb();
    const actor = await requireRow(db, (context as { userId: string }).userId);
    assertAdmin(actor);
    const rows = await db.query<ShiftRow>(`${SHIFT_SELECT} where s.id = $1 limit 1`, [data.shiftId]);
    const current = rows[0];
    if (!current) throw new Error("Смена не найдена");
    const started = new Date(data.startedAt);
    const finished = data.finishedAt ? new Date(data.finishedAt) : null;
    if (Number.isNaN(started.getTime())) throw new Error("Некорректное время начала");
    if (finished && Number.isNaN(finished.getTime())) throw new Error("Некорректное время завершения");
    if (finished && finished.getTime() < started.getTime()) throw new Error("Завершение не может быть раньше начала");
    const skew = Date.now() + 5 * 60 * 1000;
    if (started.getTime() > skew || (finished && finished.getTime() > skew)) {
      throw new Error("Время не может быть в будущем");
    }
    if (current.status === "finished" && !finished) throw new Error("Укажите время завершения");
    const status = finished ? "finished" : "active";
    if (status === "active") {
      const other = await db<{ id: string }>`
        select id from wt_shifts
        where user_id = ${current.user_id} and status = 'active' and id <> ${current.id}
        limit 1
      `;
      if (other[0]) throw new Error("У сотрудника уже есть другая активная смена");
    }
    const duration = finished ? Math.max(0, Math.floor((finished.getTime() - started.getTime()) / 1000)) : null;
    const oldValue = {
      startedAt: iso(current.started_at),
      finishedAt: current.finished_at ? iso(current.finished_at) : null,
      durationSeconds: current.duration_seconds,
      status: current.status,
    };
    const corrected = await db<{ id: string }>`
      update wt_shifts
      set started_at = ${started.toISOString()}::timestamptz,
          finished_at = ${finished ? finished.toISOString() : null}::timestamptz,
          duration_seconds = ${duration},
          status = ${status},
          updated_at = now()
      where id = ${current.id} and status = ${current.status}
      returning id
    `;
    if (!corrected[0]) throw new Error("Статус смены изменился. Обновите список смен и повторите.");
    const fresh = await db.query<ShiftRow>(`${SHIFT_SELECT} where s.id = $1 limit 1`, [current.id]);
    const shift = shiftOf(fresh[0]!);
    await audit(
      db,
      actor.id,
      "shift.correct",
      "shift",
      shift.id,
      oldValue,
      {
        startedAt: shift.startedAt,
        finishedAt: shift.finishedAt,
        durationSeconds: shift.durationSeconds,
        status: shift.status,
      },
      data.reason.trim(),
    );
    return { shift };
  });

async function reportOf(db: Db, actorId: string, input: z.infer<typeof rangeSchema>) {
  assertAdmin(await requireRow(db, actorId));
  const cfg = await settingsOf(db);
  const tz = cfg.timezone || "Europe/Moscow";
  const { start, end } = await rangeOf(db, input.preset, input.from, input.to, tz);
  const userFilter = input.userId ?? null;
  const rows = await db.query<{ user_id: string; full_name: string; shifts: number; seconds: number }>(
    `select u.id as user_id, u.full_name,
            count(s.id)::int as shifts,
            coalesce(sum(s.duration_seconds), 0)::int as seconds
     from wt_users u
     left join wt_shifts s
       on s.user_id = u.id and s.status = 'finished'
      and s.started_at >= $1::timestamptz and s.started_at < $2::timestamptz
     where ($3::text is null or u.id = $3)
       and (u.is_active or s.id is not null)
     group by u.id, u.full_name
     order by seconds desc, u.full_name asc`,
    [start, end, userFilter],
  );
  const shifts = await db.query<ShiftRow>(
    `${SHIFT_SELECT}
     where s.status = 'finished'
       and s.started_at >= $1::timestamptz and s.started_at < $2::timestamptz
       and ($3::text is null or s.user_id = $3)
     order by s.started_at desc
     limit 1000`,
    [start, end, userFilter],
  );
  const active = await db<{ n: number }>`select count(*)::int as n from wt_shifts where status = 'active'`;
  const mapped = rows.map((row) => ({
    userId: row.user_id,
    fullName: row.full_name,
    shifts: Number(row.shifts),
    seconds: Number(row.seconds),
  }));
  const seconds = mapped.reduce((sum, row) => sum + row.seconds, 0);
  const shiftCount = mapped.reduce((sum, row) => sum + row.shifts, 0);
  const report: Report = {
    timezone: tz,
    from: start,
    to: end,
    shiftCount,
    seconds,
    activeNow: Number(active[0]?.n ?? 0),
    averageSeconds: shiftCount ? Math.round(seconds / shiftCount) : 0,
    rows: mapped,
  };
  return { report, shifts: shifts.map(shiftOf) };
}

export const getReport = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(rangeSchema))
  .handler(async ({ data, context }): Promise<Report> => {
    const db = await loadDb();
    const { report } = await reportOf(db, (context as { userId: string }).userId, data);
    return report;
  });

const exportSchema = rangeSchema.extend({ format: z.enum(["csv", "xls"]) });

export const exportReport = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(exportSchema))
  .handler(async ({ data, context }): Promise<{ filename: string; mime: string; body: string }> => {
    const db = await loadDb();
    const { report, shifts } = await reportOf(db, (context as { userId: string }).userId, data);
    const tz = report.timezone;
    const header = ["Раздел", "Сотрудник", "Смены / дата", "Часы / начало", "Средняя / завершение", "Длительность", "Отчёт", "Поплакал"];
    const rows: string[][] = [
      ["Итого", "Все", String(report.shiftCount), formatHours(report.seconds), formatHours(report.averageSeconds), "", "", ""],
      ...report.rows.map((row) => [
        "Сотрудник",
        row.fullName,
        String(row.shifts),
        formatHours(row.seconds),
        row.shifts ? formatHours(row.seconds / row.shifts) : "0",
        "",
        "",
        "",
      ]),
      ...shifts.map((shift) => [
        "Смена",
        shift.userName,
        formatDay(shift.startedAt, tz),
        formatClock(shift.startedAt, tz),
        shift.finishedAt ? formatClock(shift.finishedAt, tz) : "",
        formatHMS(shift.durationSeconds ?? 0),
        shift.reportWritten ? "Да" : "Нет",
        shift.cried ? "Да" : "Нет",
      ]),
    ];
    const stamp = new Date().toISOString().slice(0, 10);
    if (data.format === "csv") {
      return { filename: `worktime-${stamp}.csv`, mime: "text/csv;charset=utf-8", body: buildCsv(header, rows) };
    }
    return {
      filename: `worktime-${stamp}.xls`,
      mime: "application/vnd.ms-excel",
      body: buildXls("Отчёт", header, rows),
    };
  });

const settingsSchema = z.object({
  timezone: z.string().min(1).max(80),
  webappUrl: z.string().max(300),
  employeeStart: z.boolean(),
  employeeEnd: z.boolean(),
  adminStart: z.boolean(),
  adminEnd: z.boolean(),
  adminOpen: z.boolean(),
});

async function systemOf(db: Db): Promise<SystemState> {
  const cfg = await settingsOf(db);
  const { botToken, webhookSecret, cronSecret } = await import("./telegram.server");
  const logs = await db<{ id: string; level: string; message: string; created_at: unknown }>`
    select id, level, message, created_at from wt_logs order by created_at desc limit 40
  `;
  return {
    timezone: cfg.timezone,
    webappUrl: cfg.webapp_url,
    telegramToken: Boolean(botToken()),
    webhookSecret: Boolean(webhookSecret()),
    cronSecret: Boolean(cronSecret()),
    notifications: {
      employeeStart: cfg.notify_employee_start === "1",
      employeeEnd: cfg.notify_employee_end === "1",
      adminStart: cfg.notify_admin_start === "1",
      adminEnd: cfg.notify_admin_end === "1",
      adminOpen: cfg.notify_admin_open === "1",
    },
    logs: logs.map((row) => ({
      id: row.id,
      level: row.level,
      message: row.message,
      createdAt: iso(row.created_at),
    })),
  };
}

export const getSystem = createServerFn({ method: "GET" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }): Promise<SystemState> => {
    const db = await loadDb();
    assertDeveloper(await requireRow(db, (context as { userId: string }).userId));
    return systemOf(db);
  });

export const saveSystem = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .validator(parse(settingsSchema))
  .handler(async ({ data, context }): Promise<SystemState> => {
    const db = await loadDb();
    const actor = await requireRow(db, (context as { userId: string }).userId);
    assertDeveloper(actor);
    try {
      Intl.DateTimeFormat("ru-RU", { timeZone: data.timezone });
    } catch {
      throw new Error("Неизвестная временная зона");
    }
    const url = data.webappUrl.trim();
    if (url) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new Error("Некорректный адрес Mini App");
      }
      if (parsed.protocol !== "https:") throw new Error("Адрес Mini App должен начинаться с https://");
    }
    const pairs: [string, string][] = [
      ["timezone", data.timezone],
      ["webapp_url", url],
      ["notify_employee_start", data.employeeStart ? "1" : "0"],
      ["notify_employee_end", data.employeeEnd ? "1" : "0"],
      ["notify_admin_start", data.adminStart ? "1" : "0"],
      ["notify_admin_end", data.adminEnd ? "1" : "0"],
      ["notify_admin_open", data.adminOpen ? "1" : "0"],
    ];
    for (const [key, value] of pairs) {
      await db`
        insert into wt_settings (key, value) values (${key}, ${value})
        on conflict (key) do update set value = ${value}
      `;
    }
    await audit(db, actor.id, "settings.update", "settings", "app", null, Object.fromEntries(pairs), null);
    return systemOf(db);
  });

export const connectBot = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const db = await loadDb();
    const actor = await requireRow(db, (context as { userId: string }).userId);
    assertDeveloper(actor);
    const cfg = await settingsOf(db);
    if (!cfg.webapp_url) throw new Error("Сначала сохраните https-адрес Mini App");
    const { registerWebhook } = await import("./telegram.server");
    const error = await registerWebhook(cfg.webapp_url);
    if (error) {
      await logLine(db, "error", error);
      throw new Error(error);
    }
    await logLine(db, "info", "Webhook Telegram подключён");
    return { ok: true };
  });

export const scanOpenShifts = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .handler(async ({ context }): Promise<{ found: number; notified: number }> => {
    const db = await loadDb();
    assertDeveloper(await requireRow(db, (context as { userId: string }).userId));
    return scan(db);
  });

export async function runOpenShiftScan(): Promise<{ found: number; notified: number }> {
  const db = await loadDb();
  return scan(db);
}

export async function scan(db: Db): Promise<{ found: number; notified: number }> {
  const cfg = await settingsOf(db);
  const rows = await db<{ id: string; full_name: string; started_at: unknown }>`
    select s.id, u.full_name, s.started_at
    from wt_shifts s
    join wt_users u on u.id = s.user_id
    where s.status = 'active' and s.started_at < now() - interval '16 hours'
  `;
  if (cfg.notify_admin_open !== "1") return { found: rows.length, notified: 0 };
  const { sendTelegramMessage } = await import("./telegram.server");
  const admins = await db<{ telegram_id: string }>`
    select telegram_id from wt_users
    where is_active and telegram_id is not null and (is_admin or role = 'admin')
  `;
  let notified = 0;
  for (const row of rows) {
    const key = `open_notified:${row.id}`;
    const seen = await db<{ value: string }>`select value from wt_settings where key = ${key} limit 1`;
    if (seen[0]) continue;
    const text = `WorkTime\nСмена не закрыта больше 16 часов: ${row.full_name}, с ${formatClock(iso(row.started_at), cfg.timezone)}.`;
    let failed = false;
    for (const admin of admins) {
      const error = await sendTelegramMessage(admin.telegram_id, { text });
      if (error) {
        failed = true;
        await logLine(db, "warn", error);
      }
    }
    if (!failed) {
      await db`insert into wt_settings (key, value) values (${key}, '1') on conflict (key) do nothing`;
      notified += 1;
    }
  }
  if (rows.length) await logLine(db, "info", `Проверка незакрытых смен: ${rows.length}, уведомлений ${notified}`);
  return { found: rows.length, notified };
}

export async function submitAccessRequest(telegramId: string, fullName: string) {
    const db = await loadDb();
    const existing = await db`select id from wt_users where telegram_id = ${telegramId}`;
    if (existing.length) return "approved";
    const inserted = await db`insert into wt_access_requests (telegram_id, full_name) values (${telegramId}, ${fullName}) on conflict do nothing returning telegram_id`;
    if (inserted.length) {
      const admins = await db<{telegram_id:string}>`select telegram_id from wt_users where is_active and (is_admin or role = 'admin') and telegram_id is not null`;
      const {sendTelegramMessage} = await import("./telegram.server");
      for (const admin of admins) {
        const error = await sendTelegramMessage(admin.telegram_id, {text: `Новая заявка WORKTIME: ${fullName} (Telegram ID: ${telegramId}). Выберите роль в разделе «Сотрудники».`});
        if (error) await logLine(db,"warn","Уведомление о заявке: "+error);
      }
    }
    const [row] = await db<{status:string}>`select status from wt_access_requests where telegram_id = ${telegramId}`;
    return row?.status ?? "pending";
}
export const requestAccess = createServerFn({ method: "POST" })
  .middleware([worktimeMiddleware])
  .handler(async ({context}) => submitAccessRequest(context.telegramId, context.fullName));

export const listAccessRequests = createServerFn({method:"GET"})
  .middleware([worktimeMiddleware])
  .handler(async ({context}) => {
    const db = await loadDb();
    assertAdmin(await requireRow(db, context.userId));
    return db<{telegram_id:string;full_name:string}>`select telegram_id,full_name from wt_access_requests where status='pending' order by created_at`;
  });

export const decideAccess = createServerFn({method:"POST"})
  .middleware([worktimeMiddleware])
  .validator(parse(z.object({telegramId:z.string().regex(/^\d+$/),decision:z.enum(["employee","admin","reject"])})))
  .handler(async ({context,data}) => {
    const db = await loadDb();
    const actor = await requireRow(db, context.userId);
    assertAdmin(actor);
    const approved = data.decision !== "reject";
    const role = data.decision === "admin" ? "admin" : "employee";
    const rows = await db<{telegram_id:string}>`
      with claimed as (
        update wt_access_requests set status=${approved ? "approved" : "rejected"}, decided_at=now(), decided_by=${actor.id}
        where telegram_id=${data.telegramId} and status='pending' returning telegram_id,full_name
      ), added as (
        insert into wt_users (id,telegram_id,full_name,role,is_admin,is_active)
        select 'tg:' || telegram_id,telegram_id,full_name,${role},${role === "admin"},true from claimed where ${approved}
        on conflict do nothing returning id
      ) select telegram_id from claimed
    `;
    if (!rows.length) throw new Error("Заявка уже обработана");
    await audit(db,actor.id,"access.decision","user",data.telegramId,null,{decision:data.decision},null);
    const {sendTelegramMessage} = await import("./telegram.server");
    const error = await sendTelegramMessage(data.telegramId,{text:approved ? `Доступ к WORKTIME одобрен. Ваша роль: ${role === "admin" ? "Администратор" : "Сотрудник"}. Откройте приложение.` : "Заявка на доступ к WORKTIME отклонена."});
    if (error) await logLine(db,"warn","Уведомление о решении: "+error);
    return {ok:true};
  });

export async function runShiftReminders() {
  const db=await loadDb();
  const [clock]=await db<{day:string;dow:number;minute:number}>`select to_char(now() at time zone 'Europe/Moscow','YYYY-MM-DD') as day, extract(isodow from now() at time zone 'Europe/Moscow')::int as dow, (extract(hour from now() at time zone 'Europe/Moscow')*60+extract(minute from now() at time zone 'Europe/Moscow'))::int as minute`;
  if (!clock || clock.dow>5 || !((clock.minute>=770 && clock.minute<780)||(clock.minute>=780 && clock.minute<790))) return {sent:0};
  const late=clock.minute>=780;
  const cfg=await settingsOf(db);
  const media=cfg.late_media ? JSON.parse(cfg.late_media) as {id:string;kind:string}:null;
  const {sendTelegramMessage,sendLateMedia}=await import("./telegram.server");
  const users=await db<{id:string;telegram_id:string}>`select u.id,u.telegram_id from wt_users u where u.is_active and u.role='employee' and u.telegram_id is not null and not exists(select 1 from wt_shifts s where s.user_id=u.id and (s.status='active' or (s.started_at at time zone 'Europe/Moscow')::date=(now() at time zone 'Europe/Moscow')::date))`;
  let sent=0;
  for(const user of users) {
    const key=`shift-reminder:${clock.day}:${late?"late":"early"}:${user.id}`;
    const claim=await db`insert into wt_settings(key,value) values (${key},'1') on conflict do nothing returning key`;
    if(!claim.length) continue;
    const error=late && media ? await sendLateMedia(user.telegram_id,media):await sendTelegramMessage(user.telegram_id,{text:late?"Смена ещё не начата. Пожалуйста, начните смену.":"Напоминание WORKTIME: до 13:00 необходимо начать рабочую смену."});
    if(error){await db`delete from wt_settings where key=${key}`;await logLine(db,"warn","Напоминание: "+error);}else sent++;
  }
  return {sent};
}

async function attendanceAtDeadline(db: Awaited<ReturnType<typeof loadDb>>) {
  const [clock]=await db<{day:string;due:boolean;weekday:boolean}>`select to_char(now() at time zone 'Europe/Moscow','YYYY-MM-DD') as day, (now() at time zone 'Europe/Moscow')::time >= time '13:00' as due, extract(isodow from now() at time zone 'Europe/Moscow') <= 5 as weekday`;
  const rows=await db<{id:string;full_name:string;started:boolean;started_late:boolean}>`
    with bounds as (select date_trunc('day',now() at time zone 'Europe/Moscow') at time zone 'Europe/Moscow' as day_start, (date_trunc('day',now() at time zone 'Europe/Moscow')+interval '13 hours') at time zone 'Europe/Moscow' as deadline)
    select u.id,u.full_name,
    exists(select 1 from wt_shifts s where s.user_id=u.id and s.started_at<=b.deadline and (s.started_at>=b.day_start or s.finished_at>=b.day_start or s.status='active')) as started,
    exists(select 1 from wt_shifts s where s.user_id=u.id and s.started_at>b.deadline and s.started_at<=now()) as started_late
    from wt_users u cross join bounds b where u.is_active and u.role='employee' order by u.full_name
  `;
  return { ...clock, rows };
}
export const getAttendanceDeadline=createServerFn({method:"GET"})
  .middleware([worktimeMiddleware])
  .handler(async ({context})=>{
    const db=await loadDb();
    assertAdmin(await requireRow(db,context.userId));
    return attendanceAtDeadline(db);
  });
export async function runAttendanceReport() {
  const db=await loadDb();
  const report=await attendanceAtDeadline(db);
  if(!report.weekday || !report.due) return {sent:0};
  const [clock]=await db<{minute:number}>`select (extract(hour from now() at time zone 'Europe/Moscow')*60+extract(minute from now() at time zone 'Europe/Moscow'))::int as minute`;
  if(clock.minute>=790) return {sent:0};
  const yes=report.rows.filter(r=>r.started), no=report.rows.filter(r=>!r.started);
  const message=["WORKTIME — отчёт на 13:00 МСК",report.day,"","🟢 Начали смену: "+yes.length,...yes.map(r=>"• "+r.full_name),"","🔴 Не начали смену: "+no.length,...no.map(r=>"• "+r.full_name),"","Всего сотрудников: "+report.rows.length].join("\n");
  const admins=await db<{id:string;telegram_id:string}>`select id,telegram_id from wt_users where is_active and (is_admin or role='admin') and telegram_id is not null`;
  const {sendTelegramMessage}=await import("./telegram.server");
  let sent=0;
  for(const admin of admins){
    const key=`attendance-report:${report.day}:${admin.id}`;
    const claim=await db`insert into wt_settings(key,value) values (${key},'1') on conflict do nothing returning key`;
    if(!claim.length) continue;
    const error=await sendTelegramMessage(admin.telegram_id,{text:message});
    if(error){await db`delete from wt_settings where key=${key}`;await logLine(db,"warn","Отчёт посещаемости: "+error);}else sent++;
  }
  return {sent};
}
