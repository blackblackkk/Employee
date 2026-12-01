import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env.server";

export type TelegramUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
};

const MAX_AUTH_AGE_SEC = 60 * 60 * 24;

export function botToken(): string | undefined {
  return env("TELEGRAM_BOT_TOKEN");
}

export function webhookSecret(): string | undefined {
  return env("TELEGRAM_WEBHOOK_SECRET");
}

export function cronSecret(): string | undefined {
  return env("CRON_SECRET");
}

export function verifyInitData(initData: string, token = botToken()): TelegramUser | null {
  if (!token || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dataCheck = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const digest = createHmac("sha256", secret).update(dataCheck).digest("hex");
  const left = Buffer.from(digest);
  const right = Buffer.from(hash);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  const authDate = Number(params.get("auth_date") ?? "0");
  if (!Number.isFinite(authDate) || Math.abs(Date.now() / 1000 - authDate) > MAX_AUTH_AGE_SEC) {
    return null;
  }
  const raw = params.get("user");
  if (!raw) return null;
  try {
    const user = JSON.parse(raw) as TelegramUser;
    if (!user || typeof user.id !== "number") return null;
    return user;
  } catch {
    return null;
  }
}

export function verifyBrowserLogin(data: string, token = botToken()): TelegramUser | null {
  if (!token || !data || data.length > 3500) return null;
  const fields = new URLSearchParams(data);
  const hash = fields.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  if (new Set(fields.keys()).size !== fields.size) return null;
  fields.delete("hash");
  fields.sort();
  const entries = [...fields];
  if (entries.some(([k, v]) => !/^[a-z_]+$/.test(k) || /[\r\n]/.test(v))) return null;
  const check = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHash("sha256").update(token).digest();
  const digest = createHmac("sha256", secret).update(check).digest();
  if (!timingSafeEqual(digest, Buffer.from(hash, "hex"))) return null;
  const age = Date.now() / 1000 - Number(fields.get("auth_date"));
  const id = Number(fields.get("id"));
  if (!Number.isFinite(age) || age < -60 || age > MAX_AUTH_AGE_SEC ||
      !Number.isSafeInteger(id) || id <= 0) return null;
  return { id, first_name: fields.get("first_name") ?? "", last_name: fields.get("last_name") ?? "" };
}

type SendOpts = {
  text: string;
  button?: { text: string; url: string };
};

export async function sendTelegramMessage(chatId: string, opts: SendOpts): Promise<string | null> {
  const token = botToken();
  if (!token) return "Токен бота не задан";
  const body: Record<string, unknown> = {
    chat_id: chatId,
    text: opts.text,
  };
  if (opts.button) {
    body.reply_markup = {
      inline_keyboard: [[{ text: opts.button.text, web_app: { url: opts.button.url } }]],
    };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { ok?: boolean; description?: string };
    if (!json.ok) return json.description ?? "Telegram отклонил сообщение";
    return null;
  } catch {
    return "Не удалось связаться с Telegram";
  }
}

export async function registerWebhook(webappUrl: string): Promise<string | null> {
  const token = botToken();
  const secret = webhookSecret();
  if (!token) return "Задайте секрет TELEGRAM_BOT_TOKEN на сервере";
  if (!secret) return "Задайте секрет TELEGRAM_WEBHOOK_SECRET на сервере";
  let origin: string;
  try {
    const url = new URL(webappUrl);
    if (url.protocol !== "https:") return "Адрес Mini App должен начинаться с https://";
    origin = url.origin;
  } catch {
    return "Некорректный адрес Mini App";
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: `${origin}/api/telegram/webhook`,
        secret_token: secret,
        allowed_updates: ["message"],
      }),
    });
    const json = (await res.json()) as { ok?: boolean; description?: string };
    if (!json.ok) return json.description ?? "Telegram не принял webhook";
    return null;
  } catch {
    return "Не удалось связаться с Telegram";
  }
}

type Update = {
  message?: {
    text?: string;
    from?: TelegramUser;
    chat?: { id: number; type?: string };
  };
};

export async function handleTelegramUpdate(request: Request): Promise<Response> {
  const secret = webhookSecret();
  if (!secret) {
    return Response.json({ ok: false, error: "webhook secret is not configured" }, { status: 503 });
  }
  const header = request.headers.get("x-telegram-bot-api-secret-token");
  if (header !== secret) {
    return Response.json({ ok: false }, { status: 401 });
  }
  let update: Update;
  try {
    update = (await request.json()) as Update;
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  const message = update.message;
  const text = message?.text?.trim() ?? "";
  const from = message?.from;
  const chatId = message?.chat?.id;
  if (!from || !chatId || !/^\/start(?:@\w+)?(?:\s|$)/.test(text) || message?.chat?.type !== "private") {
    return Response.json({ ok: true });
  }
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    full_name: string;
    role: string;
    is_admin: boolean;
    is_active: boolean;
  }>`
    select id, full_name, role, is_admin, is_active
    from wt_users
    where telegram_id = ${String(from.id)}
    limit 1
  `;
  const settings = await sql<{ value: string }>`
    select value from wt_settings where key = 'webapp_url' limit 1
  `;
  const webappUrl = settings[0]?.value?.trim() || "https://employee-worktime.onrender.com";
  const user = rows[0];
  if (user && !user.is_active) {
    await sendTelegramMessage(String(chatId), {
      text: `WorkTime\n\nДоступ отключён.\nВаш Telegram ID: ${from.id}\nПередайте его администратору.`,
    });
    return Response.json({ ok: true });
  }
  const shifts = user ? await sql<{ started_at: string; seconds: number }>`
    select started_at, greatest(0, floor(extract(epoch from (now() - started_at))))::int as seconds
    from wt_shifts where user_id = ${user.id} and status = 'active' limit 1
  ` : [];
  const shift = shifts[0];
  const seconds = Number(shift?.seconds ?? 0);
  const duration = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
  const greeting = user
    ? `WORKTIME\n\n${user.full_name}\n\n${shift ? "🟢 Смена активна" : "⚪ Сейчас не работаете"}\n\nВремя на смене: ${duration}\n\n${shift ? "Откройте смену для завершения и отметки отчёта." : "Ваша смена ещё не началась."}\nСтатус на момент отправки. Для обновления — /start.`
    : "WORKTIME\n\nДобро пожаловать! Откройте приложение для входа в команду.";
  const error = await sendTelegramMessage(String(chatId), {
    text: greeting,
    button: { text: !user ? "ВОЙТИ В WORKTIME" : shift ? "ЗАВЕРШИТЬ СМЕНУ" : "НАЧАТЬ СМЕНУ", url: webappUrl },
  });
  if (error) {
    await sql`
      insert into wt_logs (id, level, message)
      values (${crypto.randomUUID()}, 'error', ${`/start: ${error}`})
    `;
  }
  return Response.json({ ok: true });
}
