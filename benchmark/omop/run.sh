#!/usr/bin/env bash
# Run from repository root with the disposable benchmark stack up and Java 21.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ -z ${CIRCE_LIBS:-} ]]; then
  CIRCE_LIBS=$tmp
  docker compose exec -T atlas3-webapi unzip -Z1 WebAPI.jar |
    grep -E '^BOOT-INF/lib/(circe-|SqlRender-|jackson-(databind|annotations|core)-|slf4j-api-|commons-(io|lang3|text|collections4)-|standardized-analysis-|semver4j-).*\.jar$' > "$tmp/list"
  while read -r lib; do
    docker compose exec -T atlas3-webapi unzip -p WebAPI.jar "$lib" </dev/null >"$tmp/${lib##*/}"
  done < "$tmp/list"
fi
node benchmark/omop/scenarios.mjs | java -cp "$CIRCE_LIBS/*" benchmark/omop/Compile.java > "$tmp/sql"
{
  cat benchmark/omop/fixture.sql "$tmp/sql"
  echo 'SELECT * FROM pg_temp.cohort ORDER BY 1,2,3,4; ROLLBACK;'
} | docker compose exec -T atlas3-postgres psql -XqtA -U postgres -d postgres -v ON_ERROR_STOP=1 > "$tmp/results"
node benchmark/omop/scenarios.mjs --check < "$tmp/results"
