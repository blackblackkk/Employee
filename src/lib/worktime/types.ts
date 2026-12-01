export type Role = "employee" | "admin" | "developer";

export type Profile = {
  id: string;
  fullName: string;
  telegramId: string | null;
  role: Role;
  isAdmin: boolean;
  isActive: boolean;
};

export type Shift = {
  id: string;
  userId: string;
  userName: string;
  startedAt: string;
  finishedAt: string | null;
  durationSeconds: number | null;
  status: "active" | "finished";
  reportWritten: boolean | null;
  cried: boolean | null;
};

export type HomeReady = {
  kind: "ready";
  user: Profile;
  shift: Shift | null;
  serverNow: string;
  timezone: string;
  canAdmin: boolean;
  canDevelop: boolean;
};

export type HomeState =
  | HomeReady
  | { kind: "needs_invite" }
  | { kind: "disabled"; name: string };

export type Overview = {
  timezone: string;
  serverNow: string;
  workingNow: number;
  finishedToday: number;
  secondsToday: number;
  active: Shift[];
};

export type Person = Profile & {
  activeSeconds: number | null;
  activeSince: string | null;
};

export type Invite = {
  code: string;
  role: Role;
  isAdmin: boolean;
  fullName: string | null;
  createdAt: string;
};

export type ReportRow = {
  userId: string;
  fullName: string;
  shifts: number;
  seconds: number;
};

export type Report = {
  timezone: string;
  from: string;
  to: string;
  shiftCount: number;
  seconds: number;
  activeNow: number;
  averageSeconds: number;
  rows: ReportRow[];
};

export type AuditEntry = {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  oldValue: string | null;
  newValue: string | null;
  reason: string | null;
  createdAt: string;
};

export type LogEntry = {
  id: string;
  level: string;
  message: string;
  createdAt: string;
};

export type SystemState = {
  timezone: string;
  webappUrl: string;
  telegramToken: boolean;
  webhookSecret: boolean;
  cronSecret: boolean;
  notifications: {
    employeeStart: boolean;
    employeeEnd: boolean;
    adminStart: boolean;
    adminEnd: boolean;
    adminOpen: boolean;
  };
  logs: LogEntry[];
};

export type PeriodPreset = "today" | "yesterday" | "week" | "month" | "custom";
