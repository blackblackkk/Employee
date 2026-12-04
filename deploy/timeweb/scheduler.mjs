// The endpoint checks Moscow weekdays, delivery windows and deduplication in Postgres.
async function tick() {
  try {
    const r = await fetch("http://app:3000/api/cron/open-shifts", {
      method: "POST",
      headers: { "x-cron-secret": process.env.CRON_SECRET },
      signal: AbortSignal.timeout(90000),
    });
    if (!r.ok || !(await r.json()).ok) throw new Error();
  } catch {
    console.error(new Date().toISOString(), "WorkTime scheduler request failed");
  } finally {
    setTimeout(tick, 61000 - Date.now() % 60000);
  }
}
tick();
