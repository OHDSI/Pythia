# syntax=docker/dockerfile:1.7

# Upstream OHDSI WebAPI with the trexsql plugin jar built from a pinned trex
# commit.
#
# The ghcr.io/ohdsi/webapi:dev image bakes a trexsql jar into
# /opt/webapi/plugins/trexsql.jar. This replaces it, and changes nothing else:
# WebAPI itself is the upstream build.
#
# The jar is built here rather than downloaded because trex publishes it only
# on a release tag, and the WebAPI auth for trex this stack needs is newer than
# the last one. It is built the way trex's release workflow builds it, except
# that the native engine and circe.trex come out of the trexsql image instead
# of being compiled: that image is built from the same commit, so the three
# match each other and the jar.
#
# To move to a newer trex, change TREX_REF and TREX_IMAGE together.

ARG WEBAPI_DIGEST=sha256:086c6681aad6ebd63fb08387a2cc471bcfb54eef144e1d026bf3da8240423ebe
ARG TREX_IMAGE=ghcr.io/ohdsi/trexsql@sha256:ee21ba8c8dc4bd4ce9250f377eaabbcc73f77bc756a49afa7c1577f9b870b7b0

FROM ${TREX_IMAGE} AS trex

FROM clojure:temurin-21-lein-bookworm AS jar
ARG TREX_REF=69c697234fb0f7fe089edd9eeb3ddba4c15bba29
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
# One commit, and only the jar's directory out of it.
RUN git init -q . \
 && git remote add origin https://github.com/OHDSI/trex.git \
 && git sparse-checkout set plugins/bao/java \
 && git fetch -q --depth 1 origin "${TREX_REF}" \
 && git checkout -q FETCH_HEAD
WORKDIR /src/plugins/bao/java
COPY --from=trex /usr/lib/libtrexsql.so /usr/lib/libtrexsql_engine.so resources/linux-x86-64/
COPY --from=trex /usr/lib/trexsql/extensions/circe.trex resources/extensions/circe.trex
RUN lein uberjar && cp "$(ls target/trexsql-*-standalone.jar | head -1)" /trexsql.jar

FROM ghcr.io/ohdsi/webapi:dev@${WEBAPI_DIGEST}

USER root
COPY --from=jar --chmod=644 /trexsql.jar /opt/webapi/plugins/trexsql.jar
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
USER 101
