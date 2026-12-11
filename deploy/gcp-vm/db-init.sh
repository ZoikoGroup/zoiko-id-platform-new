#!/usr/bin/env bash
# Create the databases, roles and privileges, the way the production guide does (deploy/gcp/README.md step 3). Idempotent.
#
# ONE VM (.env has COMPOSE_FILE=...docker-compose.single-vm.yml): runs psql inside the postgres container and reads every password from .env.
#   docker compose up -d postgres && ./db-init.sh pre      ... then `docker compose run --rm migrate` and:  ./db-init.sh post
#
# SEPARATE database VM: run from any machine with the `psql` client that can reach it (the app VM works):
#   ZID_DB_HOST=10.0.0.3 PG_ADMIN_PASSWORD=... ZID_OWNER_PASSWORD=... ZID_RUNTIME_PASSWORD=... ZID_WORKER_PASSWORD=... \
#   ZID_RELAY_PASSWORD=... ZID_OPENBAO_DB_PASSWORD=... ZID_SPICEDB_DB_PASSWORD=... ./db-init.sh pre
#   ... then run the migration (`docker compose run --rm migrate`) and:  ... ./db-init.sh post
# The passwords are the ones in .env's connection URLs; generate each with `openssl rand -hex 24`. They are passed to psql as variables,
# never written to a file.
set -euo pipefail
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1
GCP="../gcp/db"
SCHEMAS="../../backend/database/schemas"

env_value() { sed -n "s/^$1=//p" .env 2>/dev/null | tail -1 | sed -e 's/[[:space:]]\+#.*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"; }
url_password() { env_value "$1" | sed -n 's#^[^:]*://[^:]*:\([^@]*\)@.*#\1#p'; }

if grep -qs '^COMPOSE_FILE=.*docker-compose.single-vm.yml' .env; then
  # One VM: the database is the `postgres` container; inside it the socket is trusted, so no admin password is sent anywhere.
  : "${ZID_OWNER_PASSWORD:=$(url_password ZID_OWNER_CELL_DATABASE_URL)}" "${ZID_RUNTIME_PASSWORD:=$(url_password ZID_RUNTIME_CELL_DATABASE_URL)}"
  : "${ZID_WORKER_PASSWORD:=$(url_password ZID_WORKER_DATABASE_URL)}" "${ZID_RELAY_PASSWORD:=$(url_password ZID_RELAY_DATABASE_URL)}"
  : "${ZID_OPENBAO_DB_PASSWORD:=$(env_value ZID_OPENBAO_DB_PASSWORD)}" "${ZID_SPICEDB_DB_PASSWORD:=$(env_value ZID_SPICEDB_DB_PASSWORD)}"
  admin() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres "$@"; }
  as_role() { local role="$1"; shift 2; docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$role" "$@"; }
else
  : "${ZID_DB_HOST:?}" "${PG_ADMIN_PASSWORD:?}"
  export PGSSLMODE=require
  admin() { PGPASSWORD="$PG_ADMIN_PASSWORD" psql -v ON_ERROR_STOP=1 -h "$ZID_DB_HOST" -U postgres "$@"; }
  as_role() { local role="$1" pw="$2"; shift 2; PGPASSWORD="$pw" psql -v ON_ERROR_STOP=1 -h "$ZID_DB_HOST" -U "$role" "$@"; }
fi

pre() {
  : "${ZID_OWNER_PASSWORD:?}" "${ZID_RUNTIME_PASSWORD:?}" "${ZID_WORKER_PASSWORD:?}" "${ZID_OPENBAO_DB_PASSWORD:?}" "${ZID_SPICEDB_DB_PASSWORD:?}"
  echo "== databases"
  admin -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='zid_cell'" | grep -q 1 || admin -d postgres -c "CREATE DATABASE zid_cell"
  echo "== roles: owner (migrations), runtime (row-level security applies), worker (bypasses it)"
  admin -d zid_cell -v owner_pw="$ZID_OWNER_PASSWORD" -v runtime_pw="$ZID_RUNTIME_PASSWORD" -v worker_pw="$ZID_WORKER_PASSWORD" -f - < "$GCP/01_roles.sql" >/dev/null
  echo "== namespaces, as the owner"
  as_role zid_owner "$ZID_OWNER_PASSWORD" -d zid_cell -f - < "$SCHEMAS/001_cell_schemas.sql" >/dev/null
  as_role zid_owner "$ZID_OWNER_PASSWORD" -d zid_cell -f - < "$SCHEMAS/001_global_schemas.sql" >/dev/null
  echo "== OpenBao's and SpiceDB's databases"
  admin -d postgres -v openbao_pw="$ZID_OPENBAO_DB_PASSWORD" -v spicedb_pw="$ZID_SPICEDB_DB_PASSWORD" -f - < db/05_service_databases.sql >/dev/null
  as_role openbao "$ZID_OPENBAO_DB_PASSWORD" -d openbao >/dev/null <<'SQL'
CREATE TABLE IF NOT EXISTS openbao_kv_store (
  parent_path TEXT COLLATE "C" NOT NULL, path TEXT COLLATE "C", key TEXT COLLATE "C", value BYTEA,
  CONSTRAINT pkey PRIMARY KEY (path, key));
CREATE INDEX IF NOT EXISTS parent_path_idx ON openbao_kv_store (parent_path);
SQL
  echo "done. Next: docker compose run --rm migrate   then   ./db-init.sh post"
}

post() {
  : "${ZID_RELAY_PASSWORD:?}"
  echo "== privileges for the runtime and worker roles (re-run after any migration that adds a schema)"
  admin -d zid_cell -f - < "$GCP/02_grants.sql" >/dev/null
  echo "== the event relay's own role"
  admin -d zid_cell -v relay_pw="$ZID_RELAY_PASSWORD" -f - < "$GCP/04_relay_role.sql" >/dev/null
  echo "done."
}

case "${1:-}" in
  pre) pre ;;
  post) post ;;
  *) sed -n 2,12p "$0"; exit 2 ;;
esac
