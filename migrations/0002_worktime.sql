create table if not exists wt_users (
  id text primary key,
  telegram_id text unique,
  full_name text not null,
  role text not null check (role in ('employee', 'admin', 'developer')),
  is_admin boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists wt_shifts (
  id text primary key,
  user_id text not null references wt_users (id),
  started_at timestamptz not null,
  finished_at timestamptz,
  duration_seconds integer,
  status text not null check (status in ('active', 'finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists wt_shifts_one_active
  on wt_shifts (user_id)
  where status = 'active';

create index if not exists wt_shifts_user_started_idx
  on wt_shifts (user_id, started_at desc);

create index if not exists wt_shifts_status_idx
  on wt_shifts (status, started_at desc);

create table if not exists wt_checklist (
  id text primary key,
  shift_id text not null unique references wt_shifts (id),
  report_written boolean not null,
  cried boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists wt_audit (
  id text primary key,
  actor_id text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  old_value jsonb,
  new_value jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists wt_audit_entity_idx
  on wt_audit (entity_type, entity_id, created_at desc);

create table if not exists wt_settings (
  key text primary key,
  value text not null
);

create table if not exists wt_invites (
  code text primary key,
  role text not null check (role in ('employee', 'admin', 'developer')),
  is_admin boolean not null default false,
  full_name text,
  created_by text not null,
  used_by text,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create table if not exists wt_logs (
  id text primary key,
  level text not null,
  message text not null,
  meta jsonb,
  created_at timestamptz not null default now()
);

create index if not exists wt_logs_created_idx on wt_logs (created_at desc);
