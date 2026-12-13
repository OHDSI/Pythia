#!/usr/bin/env bash
# Run the pythia eve evals against the live docker-compose stack.
#
# Two model paths, configured separately:
#   - agent under eval: BAO_AGENT_MODEL (compose -> TREX_AGENTS_DEFAULT_MODEL);
#     set BAO_AGENT_MODEL=us.anthropic.claude-sonnet-4-6 in .env before
#     `docker compose up` for a Sonnet 4.6 eval run.
#   - judge (this process): AWS_BEARER_TOKEN_BEDROCK + AWS_REGION, loaded from
#     the repo-root .env below.
set -euo pipefail
cd "$(dirname "$0")/../plugin"

# eve's eval CLI verifies that the target agent's /eve/v1/info name matches the
# name of the directory it's invoked from (its package.json `name`, scope-
# stripped, else the dir basename — see eve/dist/src/evals/{target,cli/eval}.js).
# Our published plugin package is @ohdsi/pythia-agent (-> "pythia-agent") but the
# agent mounts/report its name as "pythia" (scope + trex.agents[0].name, hard-
# wired into trex's /WebAPI/trex/pythia proxy). Those two names are both fixed
# and legitimately differ, so we run eve from a tiny eval-project root named
# "pythia" (eval-root/package.json) that symlinks the shared evals/ + .eve/.
# This keeps the eval sources at plugin/evals and artifacts at plugin/.eve
# (what CI uploads) untouched.
EVAL_ROOT="eval-root"
mkdir -p .eve

# Judge credentials for the eve CLI process (agent creds are compose's job).
set -a
[ -f ../../.env ] && . ../../.env
set +a

# Route. The agent is reachable only through WebAPI (/WebAPI/trex/pythia), and
# WebAPI wants a signed-in user, which eve cannot supply: it sends no
# Authorization header. So the default is a local sidecar that logs in to
# WebAPI once and adds the bearer to every request eve makes. The agent then
# runs as that WebAPI user, the same way it does for someone in the browser.
#
# Set PYTHIA_EVAL_URL to point eve straight at a URL that needs no login.
URL="${PYTHIA_EVAL_URL:-}"

if [ -n "$URL" ]; then
  if ! curl -skf --max-time 10 "$URL/eve/v1/health" >/dev/null 2>&1; then
    echo "PYTHIA_EVAL_URL=$URL is not reachable at /eve/v1/health" >&2
    exit 1
  fi
  # Caddy's dev TLS cert is self-signed (tls internal).
  cd "$EVAL_ROOT"
  NODE_TLS_REJECT_UNAUTHORIZED=0 exec npx eve eval --strict --junit .eve/junit.xml --url "$URL" "$@"
fi

WEBAPI_URL="${PYTHIA_EVAL_WEBAPI_URL:-http://localhost:8080/WebAPI}"
# The stack seeds admin/admin.
BEARER="$(curl -sf --max-time 20 -X POST "$WEBAPI_URL/user/login/db" \
  --data-urlencode "login=${PYTHIA_EVAL_WEBAPI_USER:-admin}" --data-urlencode "password=${PYTHIA_EVAL_WEBAPI_PASSWORD:-admin}" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).jwt||"")}catch{}})' || true)"
if [ -z "$BEARER" ]; then
  echo "could not log in to WebAPI at $WEBAPI_URL" >&2
  echo "is the stack up? -> docker compose up -d (from the repo root)" >&2
  exit 1
fi

AGENT_URL="$WEBAPI_URL/trex/pythia"
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -H "Authorization: Bearer $BEARER" "$AGENT_URL/eve/v1/health" || true)"
if [ "$code" != "200" ]; then
  echo "$AGENT_URL/eve/v1/health answered $code for a signed-in user" >&2
  echo "401/403: the WebAPI login lacks the trex:pythia permission; 502: trex is not up yet (docker compose logs atlas3-webapi)" >&2
  exit 1
fi

EVAL_PROXY_PORT="${EVAL_PROXY_PORT:-8901}"
EVAL_PROXY_BEARER="$BEARER" EVAL_PROXY_UPSTREAM="$AGENT_URL" EVAL_PROXY_PORT="$EVAL_PROXY_PORT" \
  node ../scripts/eval-auth-proxy.mjs &
PID=$!
trap 'kill "$PID" 2>/dev/null || true' EXIT

PROXY_URL="http://127.0.0.1:${EVAL_PROXY_PORT}"
ready=0
for _ in $(seq 1 20); do
  if curl -sf --max-time 1 "$PROXY_URL/eve/v1/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.5
done

if [ "$ready" -ne 1 ]; then
  echo "eval-auth-proxy sidecar did not become healthy at $PROXY_URL/eve/v1/health within 10s" >&2
  exit 1
fi

set +e
( cd "$EVAL_ROOT" && npx eve eval --strict --junit .eve/junit.xml --url "$PROXY_URL" "$@" )
status=$?
set -e
exit "$status"
