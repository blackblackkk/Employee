// Read-only unless a specific bot is explicitly selected for webhook repair. Never log secrets.
export async function inspectTelegram(token, origin, request = fetch, repair) {
  token = token?.trim(); // Match WorkTIME’s runtime environment reader.
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? "")) return { bot: "token_missing_or_invalid" };
  async function call(method, body) {
    try {
      const response = await request(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(4500),
      });
      const result = await response.json();
      return response.ok && result.ok ? result.result : null;
    } catch {
      return null;
    }
  }
  const me = await call("getMe");
  if (!me?.is_bot || !/^[a-z0-9_]{5,32}$/i.test(me.username ?? ""))
    return { bot: "identity_unavailable" };
  const [webhook, menu] = await Promise.all([call("getWebhookInfo"), call("getChatMenuButton")]);
  const checkUrl = (actual, expected) => !actual ? "unset" : actual === expected ? "match" : "different";
  const webhookUrl = origin + "/api/telegram/webhook";
  const result = {
    bot: "@" + me.username,
    webhook: webhook ? checkUrl(webhook.url, webhookUrl) : "unavailable",
    menu: menu ? checkUrl(menu.web_app?.url?.replace(/\/$/, ""), origin) : "unavailable",
  };
  if (!repair?.username) return result;
  if (me.username.toLowerCase() !== repair.username.toLowerCase())
    return { ...result, repair: "different_bot_not_changed" };
  if (!webhook || result.webhook === "different")
    return { ...result, repair: "webhook_not_changed" };
  const secret = repair.secret?.trim();
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret ?? ""))
    return { ...result, repair: "invalid_webhook_secret" };
  const set = await call("setWebhook", {
    url: webhookUrl,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });
  const verified = set === true && (await call("getWebhookInfo"))?.url === webhookUrl;
  return { ...result, repair: verified ? "connected" : "not_verified" };
}
if (process.env.RENDER_SERVICE_NAME === "employee-worktime") {
  const result = await inspectTelegram(
    process.env.TELEGRAM_BOT_TOKEN, "https://employee-worktime.onrender.com", fetch,
    { username: process.env.WORKTIME_RECONNECT_BOT, secret: process.env.TELEGRAM_WEBHOOK_SECRET },
  );
  console.info("[WorkTIME Telegram check]", JSON.stringify(result));
}
