import { createMiddleware } from "@tanstack/react-start";

export const worktimeMiddleware = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    const { getBearerToken } = await import("@/lib/auth/client");
    let initData: string | undefined;
    if (typeof window !== "undefined") {
      const tg = (window as Window & { Telegram?: { WebApp?: { initData?: string } } }).Telegram
        ?.WebApp;
      if (tg?.initData) initData = tg.initData;
    }
    return next({
      sendContext: {
        bearerToken: getBearerToken() ?? undefined,
        initData,
      },
    });
  })
  .server(async ({ next, context }) => {
    const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
    const { resolveWorktimeUserId } = await import("./identity.server");
    assertSameSiteRequest();
    const userId = await resolveWorktimeUserId({
      bearerToken: context.bearerToken as string | undefined,
      initData: context.initData as string | undefined,
    });
    return next({ context: { userId } });
  });
