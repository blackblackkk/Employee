// Read-only Render deployment check. Never print the token, URLs, or raw API responses.
export async function inspectTelegram(token, origin, request = fetch) {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? "")) return { bot: "token_missing_or_invalid" };
  async function get(method) {
    try {
      const response = await request(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        signal: AbortSignal.timeout(4500),
      });
      const result = await response.json();
      return response.ok && result.ok ? result.result : null;
    } catch {
      return null;
    }
  }
  const me = await get("getMe");
  if (!me?.is_bot || !/^[a-z0-9_]{5,32}$/i.test(me.username ?? ""))
    return { bot: "identity_unavailable" };
  const [webhook, menu] = await Promise.all([get("getWebhookInfo"), get("getChatMenuButton")]);
  const checkUrl = (actual, expected) => !actual ? "unset" : actual === expected ? "match" : "different";
  return {
    bot: "@" + me.username,
    webhook: webhook ? checkUrl(webhook.url, origin + "/api/telegram/webhook") : "unavailable",
    menu: menu ? checkUrl(menu.web_app?.url?.replace(/\/$/, ""), origin) : "unavailable",
  };
}
if (process.env.RENDER_SERVICE_NAME === "employee-worktime") {
  const result = await inspectTelegram(process.env.TELEGRAM_BOT_TOKEN, "https://employee-worktime.onrender.com");
  console.info("[WorkTIME Telegram check]", JSON.stringify(result));
}
