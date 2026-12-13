# syntax=docker/dockerfile:1.7

# Upstream OHDSI WebAPI that also runs trex, through its trexsql plugin.
#
# The base is the published ohdsi/webapi:3.0.2 release image; WebAPI itself is
# the upstream build. Two things are added on top:
#
# 1. The released trexsql plugin jar TREXSQL_VERSION, replacing the older one
#    the image bakes into /opt/webapi/plugins/trexsql.jar. trex can run inside
#    WebAPI from 0.4.0 on (OHDSI/trex#407).
#
# 2. The parts of trex the plugin starts when SWARM_CONFIG is set: the pool, db,
#    trexas and migration extensions, and the server code trexas runs
#    (/usr/src/core with its dependencies), from the trexsql image TREX_IMAGE.
#    Its extensions must be built for the same libtrexsql as the jar's engine.
#
# To move to a newer trex, change TREXSQL_VERSION, TREXSQL_SHA256 and
# TREX_IMAGE together.

ARG WEBAPI_DIGEST=sha256:2725c110150d85c7946a31cd1a7fd889cdea315aac93610b8afbd2160026903a
ARG TREX_IMAGE=ghcr.io/ohdsi/trexsql@sha256:33410d2a02affa32f53253d4734ca0b0d5417681735d98588b5bbe16c9f00884

FROM ${TREX_IMAGE} AS trex

FROM docker.io/ohdsi/webapi:3.0.2@${WEBAPI_DIGEST}
ARG TREXSQL_VERSION=0.4.0
ARG TREXSQL_SHA256=8b971da2b9504ab19dd479662d0239c703189ff01d8baef14e6007fc070a7a5d

USER root
ADD --chmod=644 --checksum=sha256:${TREXSQL_SHA256} \
    https://github.com/OHDSI/trex/releases/download/v${TREXSQL_VERSION}/trexsql-${TREXSQL_VERSION}.jar \
    /opt/webapi/plugins/trexsql.jar
RUN set -eux; \
    unzip -p /opt/webapi/plugins/trexsql.jar META-INF/MANIFEST.MF > /tmp/trexsql.manifest; \
    grep -E '^Main-Class:[[:space:]]*trexsql\.core[[:space:]]*$' /tmp/trexsql.manifest > /dev/null; \
    rm /tmp/trexsql.manifest; \
    # The base image also unpacks its own jar's native engine next to the jar,
    # and that directory is on the classpath ahead of the jar. Left alone, the
    # new jar runs on the old engine, which then refuses the jar's extensions
    # ("built for DuckDB C API ..."). Replace it with the engine from this jar.
    rm -rf /opt/webapi/plugins/linux-x86-64; \
    unzip -q -o /opt/webapi/plugins/trexsql.jar 'linux-x86-64/*' -d /opt/webapi/plugins; \
    chmod -R a+rX /opt/webapi/plugins/linux-x86-64; \
    mkdir -p /data && chown 101:0 /data

# --- trex, started by the plugin inside the WebAPI process ---
# Every extension, one <name>.trex each; EXTENSION_DIR points here.
COPY --from=trex /usr/lib/trexsql/extensions/ /opt/trex/extensions/
# trex's server code and what it imports.
COPY --from=trex /usr/src/core/ /usr/src/core/
COPY --from=trex /usr/src/node_modules/ /usr/src/node_modules/
COPY --from=trex /usr/src/functions/ /usr/src/functions/
COPY --from=trex /usr/src/plugins/ /usr/src/plugins/
COPY --from=trex /usr/src/vendor/ /usr/src/vendor/
COPY --from=trex /usr/src/package.json /usr/src/deno.json /usr/src/
COPY --chmod=755 trex-env.sh /usr/local/bin/trex-env
RUN set -eux; \
    # The plugin loads <name>/<name>.trex from TREX_EXTENSIONS_PATH, only the
    # ones trex needs to start, and writes into that folder.
    for n in pool db trexas migration; do \
      mkdir -p /opt/trex/ext-tree/$n; \
      ln -s /opt/trex/extensions/$n.trex /opt/trex/ext-tree/$n/$n.trex; \
    done; \
    chown -R 101:0 /opt/trex/ext-tree; \
    # trex needs git at run time.
    apt-get update; \
    apt-get install -y --no-install-recommends git; \
    rm -rf /var/lib/apt/lists/*; \
    # Where the Pythia agent is mounted.
    mkdir -p /usr/src/plugins-dev && chown 101:0 /usr/src/plugins-dev; \
    # trex looks for its server code under <working directory>/core.
    ln -s /usr/src/core /var/lib/ohdsi/webapi/core

# Starts as root only to read trex's keys; trex-env then drops to the base
# image's uid 101 and runs the base image's own entrypoint (Temurin's CA
# certificate import). Setting ENTRYPOINT drops the inherited CMD: repeat it.
ENTRYPOINT ["/usr/local/bin/trex-env"]
CMD ["sh", "-c", "exec java ${DEFAULT_JAVA_OPTS} ${JAVA_OPTS} -Dloader.path=/opt/webapi/plugins --add-opens java.naming/com.sun.jndi.ldap=ALL-UNNAMED -jar WebAPI.jar"]
