type WebApp = {
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  HapticFeedback?: {
    impactOccurred?: (style: "light" | "medium" | "heavy") => void;
    notificationOccurred?: (type: "error" | "success" | "warning") => void;
  };
  initData?: string;
};

function webApp(): WebApp | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
}

export function telegramReady() {
  const tg = webApp();
  if (!tg) return;
  try {
    tg.ready?.();
    tg.expand?.();
    tg.setHeaderColor?.("#f3f3f1");
    tg.setBackgroundColor?.("#f3f3f1");
  } catch {
    /* older Telegram clients */
  }
}

export function haptic(kind: "light" | "success" | "error" | "warning") {
  const h = webApp()?.HapticFeedback;
  if (!h) return;
  try {
    if (kind === "light") h.impactOccurred?.("light");
    else h.notificationOccurred?.(kind);
  } catch {
    /* haptic is optional */
  }
}

export function telegramInitData() {
  return webApp()?.initData ?? "";
}
