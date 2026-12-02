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
        allowed_updates: ["message", "callback_query"],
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
  callback_query?: { id: string; from: TelegramUser; data?: string; message?: { message_id: number; chat: { id: number; type?: string } } };
  message?: {
    text?: string;
    caption?: string;
    animation?: {file_id:string};
    video?: {file_id:string};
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
  const cb = update.callback_query;
  const message = update.message;
  const from = cb?.from ?? message?.from;
  const chat = cb?.message?.chat ?? message?.chat;
  if (!from || !chat || chat.type !== "private" || chat.id !== from.id) return Response.json({ok:true});
  if (!cb && message?.caption === "/late_gif" && (message.animation || message.video)) {
    const {getSql} = await import("@/lib/db");
    const sql = await getSql();
    const [owner] = await sql`select id from wt_users where telegram_id=${String(from.id)} and role=\'developer\' and is_active`;
    if (owner) {
      const file = message.animation ?? message.video;
      await sql`insert into wt_settings (key,value) values (\'late_media\',${JSON.stringify({id:file?.file_id,kind:message.animation?"animation":"video"})}) on conflict (key) do update set value=excluded.value`;
      await sendTelegramMessage(String(chat.id),{text:"Видео для опозданий сохранено."});
    }
    return Response.json({ok:true});
  }
  if (!cb && !/^\/start(?:@\w+)?(?:\s|$)/.test(message?.text?.trim() ?? "")) return Response.json({ok:true});
  const token = botToken();
  if (!token) return Response.json({ok:false},{status:503});
  async function telegram(method:string, body:Record<string,unknown>) {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    const result = await res.json() as {ok?:boolean;description?:string};
    if (!result.ok && !result.description?.includes("message is not modified")) throw new Error(result.description ?? "Telegram error");
  }
  const {getSql} = await import("@/lib/db");
  const sql = await getSql();
  const [user] = await sql<{id:string;full_name:string;is_active:boolean}>`select id,full_name,is_active from wt_users where telegram_id=${String(from.id)} limit 1`;
  const [setting] = await sql<{value:string}>`select value from wt_settings where key='webapp_url'`;
  const url = setting?.value?.trim() || "https://employee-worktime.onrender.com";
  const active = async () => user?.is_active ? (await sql<{id:string;seconds:number}>`select id,greatest(0,floor(extract(epoch from (now()-started_at))))::int as seconds from wt_shifts where user_id=${user.id} and status='active' limit 1`)[0] : undefined;
  let accessStatus = "";
  let notice = "";
  let closing = false;
  let flags = 0;
  try {
    if (!user && !cb) {
      const {submitAccessRequest} = await import("./api");
      accessStatus = await submitAccessRequest(String(from.id), [from.first_name,from.last_name].filter(Boolean).join(" ").trim().slice(0,80) || "Сотрудник");
    }
    if (cb) {
      await telegram("answerCallbackQuery",{callback_query_id:cb.id}).catch(() => undefined);
      if (user?.is_active) {
        const action = cb.data ?? "";
        const shift = await active();

        if (action === "wt:start") {
          const {startShiftForUser} = await import("./api");
          await startShiftForUser(user.id);
        } else if (action === "wt:close" && shift) {
          closing = true;
        } else if (action.startsWith("wt:check:") || action.startsWith("wt:done:")) {
          const [, kind, id, raw] = action.split(":");
          if (!shift || shift.id !== id || !/^[0-3]$/.test(raw)) notice = "Смена уже закрыта или изменилась.";
          else {
            flags = Number(raw);
            closing = true;
            if (kind === "done") {
              if (!(flags & 1)) notice = "Сначала отметьте, что написали отчёт.";
              else {
                const {finishShiftForUser} = await import("./api");
                const result = await finishShiftForUser(user.id,{shiftId:id,reportWritten:true,cried:Boolean(flags & 2)});
                closing = false;
                notice = "Смена завершена. Рабочее время: " + formatDuration(result.shift.durationSeconds ?? 0);
              }
            }
          }
        }
      }
    }
    if (!cb) {
      const error = await registerWebhook(url);
      if (error) await sql`insert into wt_logs (id,level,message) values (${crypto.randomUUID()},'warn',${"Webhook: "+error})`;
    }
    const shift = await active();
    const text = !user ? (accessStatus === "rejected" ? "WORKTIME\n\nЗаявка отклонена. Обратитесь к администратору." : "WORKTIME\n\nЗаявка на вступление отправлена администратору. Ожидайте назначения роли.") : !user.is_active ? "WORKTIME\n\nДоступ отключён." : `WORKTIME\n\n${user.full_name}\n\n${shift ? "🟢 Смена активна" : "⚪ Сейчас не работаете"}\n\nВремя на смене: ${formatDuration(shift?.seconds ?? 0)}${notice ? "\n\n"+notice : ""}${closing && shift ? "\n\nПодтвердите, что написали отчёт, и отметьте пункт «Поплакал»." : ""}`;
    const keyboard: Record<string,unknown>[][] = [];
    if (user?.is_active) {
      if (closing && shift) {
        keyboard.push(
          [{text:(flags & 1 ? "☑️" : "⬜") + " Написал отчёт (обязательно)",callback_data:`wt:check:${shift.id}:${flags ^ 1}`}],
          [{text:(flags & 2 ? "☑️" : "⬜") + " Поплакал",callback_data:`wt:check:${shift.id}:${flags ^ 2}`}],
          [{text:flags & 1 ? "⏹ Закрыть смену" : "🔒 Закрыть смену",callback_data:`wt:done:${shift.id}:${flags}`}],
          [{text:"Отмена",callback_data:"wt:refresh"}]
        );
      } else {
        keyboard.push([{text:shift?"⏹ Завершить смену":"▶️ Начать смену",callback_data:shift?"wt:close":"wt:start"}],[{text:"🔄 Обновить статус",callback_data:"wt:refresh"}]);
      }
    }
    keyboard.push([{text:"Открыть WORKTIME",web_app:{url}}]);
    await telegram(cb?"editMessageText":"sendMessage",{chat_id:chat.id,...(cb?{message_id:cb.message?.message_id}:{}),text,reply_markup:{inline_keyboard:keyboard}});
  } catch(e) {
    await sql`insert into wt_logs (id,level,message) values (${crypto.randomUUID()},'error',${"Telegram: "+(e instanceof Error?e.message:"unknown")})`;
    await sendTelegramMessage(String(chat.id),{text:"Не удалось выполнить действие. Отправьте /start для проверки статуса."});
  }
  return Response.json({ok:true});
}
function formatDuration(seconds:number) {
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
}

export async function sendLateMedia(chatId:string, media:{id:string;kind:string}) {
  const token=botToken();
  if (!token) return "Токен не задан";
  const kind=media.kind==="animation"?"animation":"video";
  try {
    const res=await fetch(`https://api.telegram.org/bot${token}/${kind==="animation"?"sendAnimation":"sendVideo"}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,[kind]:media.id,caption:"Смена ещё не начата. Пожалуйста, начните смену."})});
    const result=await res.json() as {ok?:boolean;description?:string};
    return result.ok?null:result.description??"Ошибка Telegram";
  } catch {return "Ошибка соединения с Telegram";}
}
