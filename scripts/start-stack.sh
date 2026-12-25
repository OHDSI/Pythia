#!/bin/sh
set -eu

# A Linux checkout may belong to a different UID than the image's node
# user. Prepare the directory only on first boot. Never rewrite existing keys.
docker compose run --rm --no-deps --user root --entrypoint /bin/sh trex-init \
  -ec 'if [ ! -e /shared/root.env ] && [ ! -e /shared/derived.env ]; then
    chmod 700 /shared && chown node /shared
  fi'
docker compose up -d --wait --wait-timeout 600
