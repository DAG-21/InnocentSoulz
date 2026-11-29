#!/usr/bin/env bash
# Runs the same steps, in the same order, as .github/workflows/ci.yml. Git Bash on Windows, Linux or macOS.
# Needs: Node 22, pnpm 12.x, Docker running, internet (Turnstile test siteverify, Chromium download).
#
#   bash scripts/ci-local.sh
#
# Only local demo keys and Cloudflare's published Turnstile TEST keys are used. Stops the Supabase stack on exit.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
SUPA="npx --yes supabase"

# Local Supabase demo anon key (public, identical on every local stack).
LOCAL_ANON_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
WEB_VARS=(NEXT_PUBLIC_FUNCTIONS_URL NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_TURNSTILE_SITEKEY)
WEB_VALUES=("http://127.0.0.1:55321/functions/v1" "http://127.0.0.1:55321" "$LOCAL_ANON_KEY" "1x00000000000000000000AA")

SUMMARY=()
START_ALL=$SECONDS
CREATED=() # files this script created and must remove

cleanup() {
  local code=$?
  set +e
  if [ ${#CREATED[@]} -gt 0 ]; then rm -f "${CREATED[@]}"; fi
  $SUPA stop >/dev/null 2>&1
  echo
  echo "================ ci-local summary ================"
  printf '%s\n' "${SUMMARY[@]}"
  echo "total: $((SECONDS - START_ALL))s, exit code $code"
  exit $code
}
trap cleanup EXIT

step() {
  local name="$1"
  shift
  local t=$SECONDS
  echo
  echo "=== [$name] $*"
  if "$@"; then
    SUMMARY+=("PASS  $((SECONDS - t))s  $name")
  else
    SUMMARY+=("FAIL  $((SECONDS - t))s  $name")
    return 1
  fi
}

# Resets the local DB to migrations only (node suites leave rows behind that break pgTAP counts).
db_reset() { $SUPA db reset; }
with_reset() {
  db_reset
  "$@"
}

typecheck() {
  pnpm --filter shared exec tsc --noEmit
  pnpm --filter functions exec tsc --noEmit
  pnpm --filter web exec tsc --noEmit
  pnpm --filter mobile typecheck
}

functions_smoke() {
  db_reset
  local log
  log="$(mktemp)"
  pnpm functions:serve >"$log" 2>&1 &
  local pid=$!
  local ok=0
  for _ in $(seq 1 90); do
    if grep -q "Using supabase-edge-runtime" "$log"; then ok=1; break; fi
    sleep 2
  done
  if [ $ok -ne 1 ]; then
    echo "functions serve did not start"
    cat "$log"
    kill $pid 2>/dev/null || true
    return 1
  fi
  local rc=0
  pnpm --filter functions smoke || rc=$?
  # `pnpm functions:serve` spawns npx -> supabase CLI -> docker container; stop them all.
  kill $pid 2>/dev/null || true
  if command -v taskkill >/dev/null 2>&1; then taskkill //PID $pid //T //F >/dev/null 2>&1 || true; fi
  docker ps -q --filter "name=supabase_edge_runtime_innocentSoulz" | xargs -r docker stop >/dev/null 2>&1 || true
  rm -f "$log"
  return $rc
}

web_build_env() {
  local i
  for i in "${!WEB_VARS[@]}"; do export "${WEB_VARS[$i]}=${WEB_VALUES[$i]}"; done
  rm -rf apps/web/.next
  pnpm --filter web build
  for i in "${!WEB_VARS[@]}"; do unset "${WEB_VARS[$i]}"; done
}

web_build_dotenv() {
  # The 4 vars come ONLY from apps/web/.env.local (none in the process environment).
  if [ -e apps/web/.env.local ]; then
    echo "apps/web/.env.local already exists; refusing to overwrite"
    return 1
  fi
  local i
  for i in "${!WEB_VARS[@]}"; do echo "${WEB_VARS[$i]}=${WEB_VALUES[$i]}"; done >apps/web/.env.local
  CREATED+=("$ROOT/apps/web/.env.local")
  rm -rf apps/web/.next
  env -u NEXT_PUBLIC_FUNCTIONS_URL -u NEXT_PUBLIC_SUPABASE_URL -u NEXT_PUBLIC_SUPABASE_ANON_KEY -u NEXT_PUBLIC_TURNSTILE_SITEKEY \
    pnpm --filter web build
  rm -f apps/web/.env.local
  rm -rf apps/web/.next
}

web_e2e() {
  db_reset
  if [ ! -e supabase/functions/.env.local ]; then
    cp supabase/functions/.env.example supabase/functions/.env.local
    CREATED+=("$ROOT/supabase/functions/.env.local")
  fi
  pnpm --filter web exec playwright install chromium
  # Playwright starts functions:serve and `next dev` on port 3417 itself.
  pnpm --filter web e2e
}

mobile_export() {
  if [ ! -e apps/mobile/.env ]; then
    cp apps/mobile/.env.example apps/mobile/.env
    CREATED+=("$ROOT/apps/mobile/.env")
  fi
  rm -rf apps/mobile/dist
  pnpm --filter mobile exec expo export --platform android
  rm -rf apps/mobile/dist
}

step "install (frozen lockfile)" pnpm install --frozen-lockfile
step "functions:vendor" pnpm functions:vendor
step "functions:vendor:check" pnpm functions:vendor:check
step "typecheck all packages" typecheck
step "shared unit tests" pnpm --filter shared test
step "web unit tests" pnpm --filter web test
step "mobile jest" pnpm --filter mobile test
step "supabase start" $SUPA start
step "pgTAP (db reset + test db)" with_reset $SUPA test db
step "functions suite + claim-attended" with_reset pnpm --filter functions test
step "notify-helpers smoke (real Deno)" functions_smoke
step "mobile DB-backed integration" with_reset pnpm --filter mobile test:integration
step "web next build (vars in env)" web_build_env
step "web next build (vars in .env.local only)" web_build_dotenv
step "web e2e (Playwright, real stack)" web_e2e
step "mobile expo export android" mobile_export
step "supabase stop" $SUPA stop
echo
echo "ALL STEPS PASSED"
