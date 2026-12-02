import { createFileRoute } from "@tanstack/react-router";
import { runOpenShiftScan, runShiftReminders, runAttendanceReport } from "@/lib/worktime/api";
import { cronSecret } from "@/lib/worktime/telegram.server";

export const Route = createFileRoute("/api/cron/open-shifts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = cronSecret();
        if (!secret || request.headers.get("x-cron-secret") !== secret) {
          return Response.json({ ok: false }, { status: 401 });
        }
        const attendance = await runAttendanceReport();
        const reminders = await runShiftReminders();
        const result = await runOpenShiftScan();
        return Response.json({ ok: true, ...result, reminders, attendance });
      },
    },
  },
});
