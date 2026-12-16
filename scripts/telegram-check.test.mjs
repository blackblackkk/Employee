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
test("reconnects only the requested bot, preserves updates and verifies endpoint", async () => {
  let webhook = "";
  let writes = 0;
  const request = async (url, opts) => {
    assert.match(url, /bot123:synthetic/);
    const method = url.split("/").at(-1);
    let result;
    if (method === "getMe") result = { is_bot: true, username: "Worktime001bot" };
    if (method === "getWebhookInfo") result = { url: webhook };
    if (method === "getChatMenuButton") result = { type: "default" };
    if (method === "setWebhook") {
      writes++;
      const body = JSON.parse(opts.body);
      assert.equal(body.secret_token, "synthetic-webhook-secret");
      assert.equal(body.drop_pending_updates, false);
      webhook = body.url;
      result = true;
    }
    return Response.json({ ok: true, result });
  };
  const opts = { username: "DifferentBot", secret: "synthetic-webhook-secret" };
  assert.equal((await inspectTelegram("  123:synthetic  ", origin, request, opts)).repair,
    "different_bot_not_changed");
  assert.equal(writes, 0);
  opts.username = "worktime001bot";
  webhook = "https://unrelated.example";
  assert.equal((await inspectTelegram("123:synthetic", origin, request, opts)).repair,
    "webhook_not_changed");
  assert.equal(writes, 0);
  webhook = "";
  const result = await inspectTelegram("123:synthetic", origin, request, opts);
  assert.equal(result.repair, "connected");
  assert.equal(webhook, origin + "/api/telegram/webhook");
  assert.equal(writes, 1);
  assert(!JSON.stringify(result).includes("synthetic"));
});
