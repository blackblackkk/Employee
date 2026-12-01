import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { getSql } from "@/lib/db";
import { verifyBrowserLogin, verifyInitData } from "./telegram.server";

export async function resolveWorktimeIdentity() {
  const initData = getRequestHeader("x-worktime-telegram");
  const tg = initData
    ? verifyInitData(initData)
    : verifyBrowserLogin(getCookie("__Host-worktime") ?? "");
  if (!tg) throw new Error("Сеанс Telegram недействителен. Откройте приложение заново.");
  const telegramId = String(tg.id);
  const sql = await getSql();
  const [row] = await sql<{ id: string; is_active: boolean }>`
    select id, is_active from wt_users where telegram_id = ${telegramId} limit 1
  `;
  if (row && !row.is_active) throw new Error("Учётная запись отключена");
  const fullName = [tg.first_name, tg.last_name].filter(Boolean).join(" ").trim().slice(0, 80);
  return { userId: row?.id ?? `tg:${telegramId}`, telegramId, fullName: fullName || "Сотрудник" };
}
