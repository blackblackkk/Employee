import { createMiddleware } from "@tanstack/react-start";
import { telegramInitData } from "./haptic";

export const worktimeMiddleware = createMiddleware({ type: "function" })
  .client(({ next }) => {
    const initData = telegramInitData();
    return next({ headers: initData ? { "x-worktime-telegram": initData } : {} });
  })
  .server(async ({ next }) => {
    const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
    const { resolveWorktimeIdentity } = await import("./identity.server");
    assertSameSiteRequest();
    return next({ context: await resolveWorktimeIdentity() });
  });
