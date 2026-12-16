import test from "node:test";
import assert from "node:assert/strict";
import { inspectTelegram } from "./telegram-check.mjs";

const origin = "https://example.test";
test("Telegram diagnostic uses read-only methods and strips secrets", async () => {
  const called = [];
  const endpoints = {
    getMe: { is_bot: true, username: "Worktime001bot" },
    getWebhookInfo: { url: "https://other.example/private" },
    getChatMenuButton: { web_app: { url: origin + "/" } },
  };
  const result = await inspectTelegram("123:synthetic", origin, async (url) => {
    const method = url.split("/").at(-1);
    called.push(method);
    return Response.json({ ok: true, result: endpoints[method] });
  });
  assert.deepEqual(called, ["getMe", "getWebhookInfo", "getChatMenuButton"]);
  assert.deepEqual(result, { bot: "@Worktime001bot", webhook: "different", menu: "match" });
  assert(!JSON.stringify(result).includes("synthetic"));
});
test("Telegram response failures never log raw errors", async () => {
  const result = await inspectTelegram("123:synthetic", origin, async () => {
    throw new Error("sensitive underlying URL");
  });
  assert.deepEqual(result, { bot: "identity_unavailable" });
  assert.deepEqual(await inspectTelegram("", origin), { bot: "token_missing_or_invalid" });
});
