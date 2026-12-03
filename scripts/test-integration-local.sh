#!/usr/bin/env bash
# Runs the integration suite against a throwaway Supabase on this machine
# (Docker), so no hosted test project or keys are needed. The local stack
# uses Supabase's built-in demo keys, which only work against it.
#
#   npm run test:integration:local          start (if needed), migrate, test
#   npm run test:integration:local -- stop  shut it down and drop its data
#
# It runs from its own folder with its own ports (5532x), so it never
# collides with another local Supabase project on the default 5432x ports,
# and it never reads supabase/config.toml's linked production project.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${TMPDIR:-/tmp}/ascendos-integration-db"
SB="npx --yes supabase"

if [[ "${1:-}" == "stop" ]]; then
  [[ -d "$WORK" ]] && $SB stop --workdir "$WORK" --no-backup >/dev/null || true
  rm -rf "$WORK"
  echo "Local test database stopped and removed."
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker isn't running. Open Docker Desktop and try again." >&2
  exit 1
fi

mkdir -p "$WORK/supabase"
cat > "$WORK/supabase/config.toml" <<'EOF'
project_id = "ascendos-it"
[api]
port = 55321
[db]
port = 55322
shadow_port = 55320
major_version = 17
[studio]
enabled = false
port = 55323
[local_smtp]
enabled = false
port = 55324
[analytics]
enabled = false
port = 55327
[realtime]
enabled = false
[edge_runtime]
enabled = false
[db.pooler]
enabled = false
port = 55329
[auth]
site_url = "http://localhost:3000"
[auth.email]
enable_confirmations = false
EOF

# Always test against exactly this checkout's migrations.
rm -rf "$WORK/supabase/migrations"
cp -R "$ROOT/supabase/migrations" "$WORK/supabase/migrations"

EXCLUDE="studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,realtime"
if $SB status --workdir "$WORK" >/dev/null 2>&1; then
  # Already running: start over from a clean, fully-migrated database.
  $SB db reset --workdir "$WORK" --local >/dev/null
else
  $SB start --workdir "$WORK" -x "$EXCLUDE" >/dev/null
fi

eval "$($SB status --workdir "$WORK" -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL)=')"
export TEST_SUPABASE_URL="$API_URL"
export TEST_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY"
export TEST_SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export TEST_SUPABASE_DB_URL="$DB_URL"

cd "$ROOT"
npx vitest run --config vitest.integration.config.ts "$@"
