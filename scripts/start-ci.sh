#!/bin/sh
# Source from Actions so both the current step and later steps see the URL.
set -eu
export COMPOSE_FILE="${COMPOSE_FILE:-$PWD/docker-compose.yml}:$PWD/scripts/ci-ports.yml"
echo "COMPOSE_FILE=$COMPOSE_FILE" >> "$GITHUB_ENV"
if ! sh scripts/start-stack.sh; then
  echo '## Infrastructure failure during Compose startup' >> "$GITHUB_STEP_SUMMARY"
  docker compose ps -a
  exit 1
fi
address=$(docker compose port atlas3-frontend 443)
port=${address##*:}
case "$port" in ''|*[!0-9]*) exit 1 ;; esac
export PYTHIA_E2E_ATLAS_URL="https://localhost:$port"
echo "PYTHIA_E2E_ATLAS_URL=$PYTHIA_E2E_ATLAS_URL" >> "$GITHUB_ENV"
curl --retry 12 --retry-delay 5 --retry-all-errors -kfsS "$PYTHIA_E2E_ATLAS_URL/WebAPI/info" >/dev/null
