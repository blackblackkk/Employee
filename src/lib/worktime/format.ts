export function plural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.floor(n));
  const n10 = abs % 10;
  const n100 = abs % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

export function formatHMS(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

export function formatSpoken(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0 && m === 0) return "меньше минуты";
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${plural(h, "час", "часа", "часов")}`);
  if (m > 0) parts.push(`${m} ${plural(m, "минуту", "минуты", "минут")}`);
  return parts.join(" ");
}

export function formatHours(totalSeconds: number): string {
  const hours = Math.max(0, totalSeconds) / 3600;
  return hours.toFixed(hours >= 10 ? 1 : 2);
}

export function formatClock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function formatDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "numeric",
    month: "long",
  }).format(new Date(iso));
}

export function formatDayTime(iso: string, timeZone: string): string {
  return `${formatDay(iso, timeZone)}, ${formatClock(iso, timeZone)}`;
}

const part = (iso: string, timeZone: string, type: Intl.DateTimeFormatPartTypes) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(iso));
  return parts.find((item) => item.type === type)?.value ?? "";
};

export function toDateTimeLocalValue(iso: string, timeZone: string): string {
  return `${part(iso, timeZone, "year")}-${part(iso, timeZone, "month")}-${part(iso, timeZone, "day")}T${part(iso, timeZone, "hour")}:${part(iso, timeZone, "minute")}`;
}

function tzOffsetMs(timeZone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - utcMs;
}

export function fromDateTimeLocalValue(value: string, timeZone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("Некорректные дата и время");
  const [, y, m, d, hh, mm] = match;
  const utcGuess = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), 0);
  let actual = utcGuess - tzOffsetMs(timeZone, utcGuess);
  actual = utcGuess - tzOffsetMs(timeZone, actual);
  return new Date(actual).toISOString();
}

export function roleLabel(role: string, isAdmin: boolean): string {
  if (role === "developer" && isAdmin) return "Разработчик · админ";
  if (role === "developer") return "Разработчик";
  if (role === "admin" || isAdmin) return "Администратор";
  return "Сотрудник";
}

export function elapsedSeconds(startedAt: string, serverNowMs: number, offsetMs: number): number {
  return Math.max(0, Math.floor((serverNowMs - offsetMs - Date.parse(startedAt)) / 1000));
}
