import { createServerFn } from "@tanstack/react-start";

export const browserLoginState = createServerFn({ method: "POST" }).handler(async () => {
  const { getCookie } = await import("@tanstack/react-start/server");
  const { verifyBrowserLogin } = await import("./telegram.server");
  const { env } = await import("@/lib/env.server");
  return {
    signedIn: Boolean(verifyBrowserLogin(getCookie("__Host-worktime") ?? "")),
    bot: env("TELEGRAM_BOT_USERNAME")?.replace(/^@/, "") ?? "",
  };
});

export const finishBrowserLogin = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    if (typeof input !== "string" || input.length > 3500) throw new Error("Некорректный ответ Telegram");
    return input;
  })
  .handler(async ({ data }) => {
    const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
    const { verifyBrowserLogin } = await import("./telegram.server");
    const { setCookie } = await import("@tanstack/react-start/server");
    assertSameSiteRequest();
    if (!verifyBrowserLogin(data)) throw new Error("Telegram не подтвердил вход. Попробуйте ещё раз.");
    setCookie("__Host-worktime", data, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 86400,
    });
  });
