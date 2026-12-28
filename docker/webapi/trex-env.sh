#!/bin/sh
# Compose reads env_file before trex-init writes the keys. Load them here as root, then
# drop to uid 101 before starting WebAPI.
set -e
set -a
for f in /shared/root.env /shared/derived.env; do
  if [ -f "$f" ]; then . "$f"; fi
done
set +a
if [ "$(id -u)" = 0 ]; then
  exec setpriv --reuid=101 --regid=0 --clear-groups /__cacert_entrypoint.sh "$@"
fi
exec /__cacert_entrypoint.sh "$@"
