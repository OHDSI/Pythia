#!/bin/sh
# Load trex's keys, then start WebAPI (and the trex inside it) as uid 101.
#
# Compose reads env_file when it loads the project, before trex-init has
# written ./secrets, so on a fresh checkout those entries are empty and trex
# refuses to start without TREX_ROOT_KEY. Read the files trex-init just wrote,
# mounted at /shared, at container start instead.
#
# trex-init writes them mode 0600 as the trex image's user, which WebAPI's
# uid 101 cannot read. So the container starts as root, reads them here, and
# only then drops to 101 for the base image's own entrypoint and WebAPI.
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
