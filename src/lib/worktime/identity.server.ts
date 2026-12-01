import { getSql } from "@/lib/db";
import { requireUserId } from "@/lib/auth/verify.server";
import { verifyInitData } from "./telegram.server";

export async function resolveWorktimeUserId(opts: {
  bearerToken?: string;
  initData?: string;
}): Promise<string> {
  const initData = opts.initData?.trim();
  if (initData) {
    const tg = verifyInitData(initData);
    if (!tg) throw new Error("Недействительные данные Telegram. Откройте приложение из бота ещё раз.");
    const sql = await getSql();
    const rows = await sql<{ id: string; is_active: boolean }>`
      select id, is_active from wt_users where telegram_id = ${String(tg.id)} limit 1
    `;
    const row = rows[0];
    if (!row) throw new Error("Вас ещё не добавили в WorkTime. Передайте администратору свой Telegram ID.");
    if (!row.is_active) throw new Error("Учётная запись отключена");
    return row.id;
  }
  return requireUserId(opts.bearerToken);
}
