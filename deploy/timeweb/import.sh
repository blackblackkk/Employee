#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
docker compose up -d --wait db
db() { docker compose exec -T db "$@"; }
local_sql() { db psql -XAt -v ON_ERROR_STOP=1 -U worktime -d worktime -c "$1"; }
[[ $(local_sql "select count(*) from pg_tables where schemaname='public'") == 0 ]] || {
  echo 'Target already has tables. Import cancelled.' >&2; exit 1;
}
read -rsp 'Render External Database URL: ' url
echo
[[ $url == postgres://* || $url == postgresql://* ]] || exit 1
# Pass the URL through stdin, keeping it out of command arguments and shell history.
remote() {
  printf '%s\n' "$url" | python3 -c '
import sys, urllib.parse as u
v=u.urlsplit(sys.stdin.readline().strip())
for item in (v.hostname,str(v.port or 5432),v.path.lstrip("/"),v.username,v.password):
    value=u.unquote(item or "")
    if not value or any(c in value for c in "\r\n\0"): sys.exit(1)
    print(value)
' | db sh -ec '
  for key in PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD; do
    IFS= read -r value || exit 1
    export "$key=$value"
  done
  export PGSSLMODE=verify-full PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt
  exec "$@"
' sh "$@"
}
dir=$(mktemp -d /var/backups/worktime.XXXXXXXX)
echo "Backup: $dir"
counts="select format('select %L, count(*) from public.%I',tablename,tablename) from pg_tables where schemaname='public' and left(tablename,3)='wt_' order by tablename"
queries=$(remote psql -XAt -v ON_ERROR_STOP=1 -c "$counts" | sed 's/$/;/')
[[ $queries == *wt_users* && $queries == *wt_shifts* ]] || exit 1
remote psql -XAt -v ON_ERROR_STOP=1 -c "$queries" > "$dir/source"
remote pg_dump -Fc --no-owner --no-acl --schema=public > "$dir/worktime.dump"
db pg_restore --single-transaction --exit-on-error --no-owner --no-acl -U worktime -d worktime < "$dir/worktime.dump"
local_sql "$queries" > "$dir/target"
diff -u "$dir/source" "$dir/target"
remote psql -XAt -v ON_ERROR_STOP=1 -c "$queries" > "$dir/after"
diff -u "$dir/source" "$dir/after"
cat "$dir/target"
echo 'Counts match. Keep the old service read-only.'
