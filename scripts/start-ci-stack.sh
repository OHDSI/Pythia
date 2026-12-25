#!/bin/sh
set -eu

# On a fresh runner Docker creates ./secrets as root. Prepare only the
# directory so trex-init can write its private files as the image's node user.
docker compose run --rm --no-deps --user root --entrypoint /bin/sh trex-init \
  -ec 'chmod 700 /shared && chown node /shared'
docker compose up -d --wait --wait-timeout 600
