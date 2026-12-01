create table if not exists wt_access_requests (
 telegram_id text primary key,
 full_name text not null,
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 created_at timestamptz not null default now(),
 decided_at timestamptz,
 decided_by text
);
