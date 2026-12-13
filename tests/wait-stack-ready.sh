#!/usr/bin/env bash
# Gate recordings on the stack actually being ready. A fixed sleep after a
# WebAPI restart is not enough: the container reports healthy before the agent
# runtime will answer, and the recording then dies on "Failed to fetch" at the
# first agent call, wasting a five-minute take.
#
# trex runs inside WebAPI on its localhost only, so its readiness is asked from
# inside the WebAPI container.
set -u
PROJECT="${PYTHIA_E2E_COMPOSE_PROJECT:-atlas3-trex}"
WEBAPI="${PROJECT}-atlas3-webapi-1"
for i in $(seq 1 60); do
  health=$(docker inspect "$WEBAPI" --format '{{.State.Health.Status}}' 2>/dev/null)
  webapi=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:8080/WebAPI/info 2>/dev/null)
  agent=$(docker exec "$WEBAPI" curl -s -o /dev/null -w '%{http_code}' http://localhost:8001/trex/api/ready 2>/dev/null)
  if [ "$health" = "healthy" ] && [ "$webapi" = "200" ] && [ "$agent" = "200" ]; then
    echo "ready (health=$health webapi=$webapi agent=$agent) after ${i}0s"
    sleep 5   # small settle margin
    exit 0
  fi
  sleep 10
done
echo "NOT READY (health=${health:-?} webapi=${webapi:-?} agent=${agent:-?})" >&2
exit 1
